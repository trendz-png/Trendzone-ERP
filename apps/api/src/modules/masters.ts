import {
  BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post,
  StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { Can, CurrentUser, SelfService, User } from '../common/access';
import { audit } from '../common/audit';
import { insert, one, pool, rows, tx, update } from '../common/db';
import { detectFileType, getFile, putFile, safeFilename } from '../common/storage';
import { Money, Percent, Text } from '../common/validation';

class ProductDto {
  @Text(60) sku: string;
  @Text() name: string;
  @IsOptional() @Text() category?: string;
  @IsOptional() @Text(60) barcode?: string;
  @IsOptional() @Text() dimensions?: string;
  @IsOptional() @Text() size?: string;
  @IsOptional() @Text() colour?: string;
  @IsOptional() @Text() fabric?: string;
  @IsOptional() @Text() design?: string;
  @IsOptional() @Text(500) mediaUrl?: string;
  @IsOptional() @IsInt() @Min(0) @Max(600) warrantyMonths?: number;
  @IsUUID() taxCategoryId: string;
  @Text(20) unitCode: string;
  @Money() retailPrice: string;
  @Money() wholesalePrice: string;
  @Money() dealerPrice: string;
  /** Products sharing a group are variants of one design. */
  @IsOptional() @Text(60) variantGroup?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @Text(60) supplierSku?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsIn(['raw_material', 'wip', 'finished_goods', 'consumable']) itemType?: string;
  @IsOptional() @IsIn(['make', 'buy']) makeOrBuy?: string;
  @IsOptional() @IsBoolean() trackBatches?: boolean;
  @IsOptional() @Matches(/^\d{1,10}(\.\d{1,4})?$/, { message: 'standardCost must be a non-negative amount with up to 4 decimals' }) standardCost?: string;
}
class TaxCategoryDto {
  @Text(30) code: string;
  @Text() name: string;
  @IsOptional() @Text(20) hsnCode?: string;
  @Percent() gstRate: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class TaxValidationDto {
  @IsBoolean() validated: boolean;
}
class BranchDto {
  @Text(20) code: string;
  @Text() name: string;
}
class BranchUpdateDto {
  @IsOptional() @Text() name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class WarehouseDto extends BranchDto {
  @IsUUID() branchId: string;
}
class UnitDto {
  @Text(20) code: string;
  @Text() name: string;
}
class UnitUpdateDto {
  @Text() name: string;
}
class ChannelDto {
  @IsOptional() @Text() name?: string;
  @IsOptional() @IsIn(['retail', 'wholesale', 'dealer']) priceList?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class SupplierDto {
  @Text(30) code: string;
  @Text() name: string;
  @IsOptional() @Matches(/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, { message: 'gstin is not in GSTIN format' }) gstin?: string;
  @IsOptional() @Text() contactPerson?: string;
  @IsOptional() @Text(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

/** Every editable column is written, so clearing a field in the form clears it in the record. */
const productRow = (body: ProductDto) => ({
  sku: body.sku, name: body.name, category: body.category ?? null, barcode: body.barcode ?? null, dimensions: body.dimensions ?? null,
  size: body.size ?? null, colour: body.colour ?? null, fabric: body.fabric ?? null, design: body.design ?? null, media_url: body.mediaUrl ?? null,
  warranty_months: body.warrantyMonths ?? null, tax_category_id: body.taxCategoryId, unit_code: body.unitCode,
  retail_price: body.retailPrice, wholesale_price: body.wholesalePrice, dealer_price: body.dealerPrice,
  variant_group: body.variantGroup ?? null, supplier_id: body.supplierId ?? null, supplier_sku: body.supplierSku ?? null,
  is_active: body.isActive, item_type: body.itemType, make_or_buy: body.makeOrBuy, track_batches: body.trackBatches, standard_cost: body.standardCost,
});

const supplierRow = (body: SupplierDto) => ({
  code: body.code, name: body.name, gstin: body.gstin ?? null, contact_person: body.contactPerson ?? null,
  phone: body.phone ?? null, email: body.email ?? null, is_active: body.isActive,
});

const create = (actor: CurrentUser, table: string, data: Record<string, unknown>) =>
  tx(async (db) => {
    const row = await insert(db, table, data);
    await audit(db, actor, `${table}.create`, table, row.id ?? row.code, 'success', null, data);
    return row;
  });

/** Updates one row by key column and records the previous values. */
const change = (actor: CurrentUser, table: string, key: string, id: string, data: Record<string, unknown>) =>
  tx(async (db) => {
    const before = await one(db, `SELECT * FROM ${table} WHERE ${key} = $1 FOR UPDATE`, [id]);
    if (!before) throw new NotFoundException('Record not found');
    const columns = Object.keys(data).filter((column) => data[column] !== undefined);
    if (columns.length) {
      await db.query(`UPDATE ${table} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE ${key} = $1`,
        [id, ...columns.map((c) => data[c])]);
    }
    await audit(db, actor, `${table}.update`, table, id, 'success', null, { before, after: data });
    return { ok: true };
  });

@Controller('masters')
export class MastersController {
  /** Lookup lists every signed-in user needs to fill forms; contains no prices or personal data. */
  @SelfService()
  @Get('lookups')
  async lookups(@User() user: CurrentUser) {
    return {
      branches: await rows(pool, `SELECT id, code, name FROM branches WHERE is_active AND ($1 OR id = ANY($2::uuid[])) ORDER BY name`,
        [['admin:view', 'masters:create'].some((p) => user.permissions[p] === 'all') || user.permissions['sales_orders:view'] === 'all', user.branchIds]),
      channels: await rows(pool, `SELECT * FROM channels WHERE is_active ORDER BY name`),
      units: await rows(pool, `SELECT * FROM units ORDER BY code`),
    };
  }

  @Can('masters', 'view')
  @Get('products')
  products() {
    return rows(pool,
      `SELECT p.*, t.code AS tax_code, t.gst_rate, t.hsn_code, t.validated AS tax_validated, s.name AS supplier_name
         FROM products p JOIN tax_categories t ON t.id = p.tax_category_id LEFT JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.sku`);
  }

  @Can('masters', 'view')
  @Get('products/:id')
  async product(@Param('id', ParseUUIDPipe) id: string) {
    const product = await one(pool, `SELECT * FROM products WHERE id = $1`, [id]);
    if (!product) throw new NotFoundException('Product not found');
    return {
      ...product,
      media: await rows(pool, `SELECT id, filename, mime_type, size_bytes, uploaded_at FROM product_media WHERE product_id = $1 AND removed_at IS NULL ORDER BY uploaded_at`, [id]),
      priceHistory: await rows(pool,
        `SELECT h.*, t.code AS tax_code FROM product_price_history h JOIN tax_categories t ON t.id = h.tax_category_id WHERE product_id = $1 ORDER BY h.id DESC`, [id]),
      variants: product.variant_group
        ? await rows(pool, `SELECT id, sku, name, size, colour FROM products WHERE variant_group = $1 AND id <> $2 ORDER BY sku`, [product.variant_group, id])
        : [],
    };
  }

  @Can('masters', 'create')
  @Post('products')
  createProduct(@User() user: CurrentUser, @Body() body: ProductDto) {
    return create(user, 'products', productRow(body));
  }

  /** Existing order lines keep the price and tax rate captured when they were saved. */
  @Can('masters', 'edit')
  @Patch('products/:id')
  updateProduct(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ProductDto) {
    return change(user, 'products', 'id', id, productRow(body));
  }

  @Can('masters', 'edit')
  @Post('products/:id/media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes, files: 1 } }))
  async uploadMedia(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!(await one(pool, `SELECT 1 FROM products WHERE id = $1`, [id]))) throw new NotFoundException('Product not found');
    if (!file) throw new BadRequestException('Choose a file');
    const mime = detectFileType(file.originalname, file.buffer);
    if (!mime) throw new BadRequestException('Only genuine PDF, PNG and JPEG files are accepted');
    const storageKey = `products/${id}/${randomUUID()}`;
    await putFile(storageKey, file.buffer, mime);
    return create(user, 'product_media', {
      product_id: id, filename: safeFilename(file.originalname), mime_type: mime, size_bytes: file.size,
      storage_key: storageKey, uploaded_by: user.id,
    }).then((row) => ({ id: row.id }));
  }

  @Can('masters', 'view')
  @Get('products/:id/media/:mediaId')
  async media(@Param('id', ParseUUIDPipe) id: string, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    const found = await one(pool, `SELECT * FROM product_media WHERE id = $1 AND product_id = $2 AND removed_at IS NULL`, [mediaId, id]);
    if (!found) throw new NotFoundException('File not found');
    return new StreamableFile(await getFile(found.storage_key), {
      type: found.mime_type, disposition: `inline; filename*=UTF-8''${encodeURIComponent(found.filename)}`,
    });
  }

  /** The stored object is kept; only the link from the product is retired. */
  @Can('masters', 'delete')
  @Delete('products/:id/media/:mediaId')
  removeMedia(@User() user: CurrentUser, @Param('mediaId', ParseUUIDPipe) mediaId: string) {
    return change(user, 'product_media', 'id', mediaId, { removed_at: new Date() });
  }

  @Can('masters', 'view')
  @Get('tax-categories')
  taxCategories() {
    return rows(pool, `SELECT * FROM tax_categories ORDER BY code`);
  }

  @Can('masters', 'create')
  @Post('tax-categories')
  createTaxCategory(@User() user: CurrentUser, @Body() body: TaxCategoryDto) {
    return create(user, 'tax_categories', { code: body.code, name: body.name, hsn_code: body.hsnCode, gst_rate: body.gstRate });
  }

  /** A changed rate or HSN code needs the accountant's confirmation again. Issued documents keep their rate. */
  @Can('masters', 'edit')
  @Patch('tax-categories/:id')
  async updateTaxCategory(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: TaxCategoryDto) {
    const current = await one(pool, `SELECT gst_rate, hsn_code FROM tax_categories WHERE id = $1`, [id]);
    const changed = current && (Number(current.gst_rate) !== Number(body.gstRate) || (current.hsn_code ?? '') !== (body.hsnCode ?? ''));
    return change(user, 'tax_categories', 'id', id, {
      code: body.code, name: body.name, hsn_code: body.hsnCode ?? null, gst_rate: body.gstRate, is_active: body.isActive,
      ...(changed ? { validated: false, validated_by: null, validated_at: null } : {}),
    });
  }

  /** Records the accountant's confirmation of a rate. */
  @Can('masters', 'edit')
  @Patch('tax-categories/:id/validation')
  validateTax(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: TaxValidationDto) {
    return tx(async (db) => {
      const row = await update(db, 'tax_categories', id, {
        validated: body.validated, validated_by: body.validated ? user.id : null, validated_at: body.validated ? new Date() : null,
      });
      if (!row) throw new NotFoundException('Tax category not found');
      await audit(db, user, 'tax_categories.validation', 'tax_categories', id, 'success', null, body);
      return row;
    });
  }

  @Can('masters', 'view')
  @Get('suppliers')
  suppliers() {
    return rows(pool, `SELECT * FROM suppliers ORDER BY code`);
  }

  @Can('masters', 'create')
  @Post('suppliers')
  createSupplier(@User() user: CurrentUser, @Body() body: SupplierDto) {
    return create(user, 'suppliers', { ...supplierRow(body), created_by: user.id });
  }

  @Can('masters', 'edit')
  @Patch('suppliers/:id')
  updateSupplier(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SupplierDto) {
    return change(user, 'suppliers', 'id', id, supplierRow(body));
  }

  @Can('masters', 'view')
  @Get('branches')
  branches() {
    return rows(pool, `SELECT * FROM branches ORDER BY code`);
  }

  @Can('masters', 'create')
  @Post('branches')
  createBranch(@User() user: CurrentUser, @Body() body: BranchDto) {
    return create(user, 'branches', { code: body.code, name: body.name });
  }

  @Can('masters', 'edit')
  @Patch('branches/:id')
  updateBranch(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: BranchUpdateDto) {
    return change(user, 'branches', 'id', id, { name: body.name, is_active: body.isActive });
  }

  @Can('masters', 'view')
  @Get('warehouses')
  warehouses() {
    return rows(pool, `SELECT w.*, b.name AS branch_name FROM warehouses w JOIN branches b ON b.id = w.branch_id ORDER BY w.code`);
  }

  @Can('masters', 'create')
  @Post('warehouses')
  createWarehouse(@User() user: CurrentUser, @Body() body: WarehouseDto) {
    return create(user, 'warehouses', { code: body.code, name: body.name, branch_id: body.branchId });
  }

  @Can('masters', 'edit')
  @Patch('warehouses/:id')
  updateWarehouse(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: WarehouseDto) {
    return change(user, 'warehouses', 'id', id, { code: body.code, name: body.name, branch_id: body.branchId });
  }

  @Can('masters', 'create')
  @Post('units')
  createUnit(@User() user: CurrentUser, @Body() body: UnitDto) {
    return create(user, 'units', { code: body.code, name: body.name });
  }

  @Can('masters', 'edit')
  @Patch('units/:code')
  updateUnit(@User() user: CurrentUser, @Param('code') code: string, @Body() body: UnitUpdateDto) {
    return change(user, 'units', 'code', code, { name: body.name });
  }

  @Can('masters', 'view')
  @Get('channels')
  channels() {
    return rows(pool, `SELECT * FROM channels ORDER BY name`);
  }

  /** The channel to price list mapping is a business rule; it affects documents priced afterwards. */
  @Can('masters', 'edit')
  @Patch('channels/:code')
  updateChannel(@User() user: CurrentUser, @Param('code') code: string, @Body() body: ChannelDto) {
    return change(user, 'channels', 'code', code, { name: body.name, price_list: body.priceList, is_active: body.isActive });
  }
}
