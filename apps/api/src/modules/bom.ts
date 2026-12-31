/**
 * Versioned bill of materials. This is the part of MD-02 that purchasing needs for shortage calculation:
 * versions, approval by a second person, components, quantities and waste allowance.
 * Process routes, estimates and production use are Phase 3.
 */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsUUID, Matches, ValidateNested } from 'class-validator';
import { Can, CurrentUser, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx } from '../common/db';
import { Percent, Text } from '../common/validation';
import { docEvent } from '../common/workflow';

class ComponentDto {
  @IsUUID() componentId: string;
  @Matches(/^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,4})?$/, { message: 'quantityPer must be greater than zero with up to 4 decimals' }) quantityPer: string;
  @IsOptional() @Percent() wastePct?: string;
}
class BomDto {
  @IsUUID() productId: string;
  @IsOptional() @Text(1000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ComponentDto) components: ComponentDto[];
}
class BomEditDto {
  @IsOptional() @Text(1000) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ComponentDto) components: ComponentDto[];
}

/** The newest approved version, or undefined when the product has none. */
export const approvedBom = (db: Db, productId: string) =>
  one(db, `SELECT * FROM boms WHERE product_id = $1 AND status = 'approved' ORDER BY version DESC LIMIT 1`, [productId]);

async function writeComponents(db: Db, bomId: string, productId: string, components: ComponentDto[]) {
  const ids = components.map((c) => c.componentId);
  if (new Set(ids).size !== ids.length) throw new BadRequestException('A component appears twice');
  if (ids.includes(productId)) throw new BadRequestException('A product cannot be a component of itself');
  const found = await rows(db, `SELECT id FROM products WHERE id = ANY($1::uuid[]) AND is_active`, [ids]);
  if (found.length !== ids.length) throw new BadRequestException('A component is not an active product');
  await db.query(`DELETE FROM bom_components WHERE bom_id = $1`, [bomId]);
  for (const [index, component] of components.entries()) {
    await insert(db, 'bom_components', {
      bom_id: bomId, line_no: index + 1, component_id: component.componentId, quantity_per: component.quantityPer, waste_pct: component.wastePct ?? '0',
    });
  }
}

const componentsOf = (db: Db, bomId: string) =>
  rows(db,
    `SELECT c.*, p.sku, p.name, p.unit_code, p.item_type FROM bom_components c JOIN products p ON p.id = c.component_id WHERE c.bom_id = $1 ORDER BY c.line_no`, [bomId]);

@Controller('bom')
export class BomController {
  @Can('boms', 'view')
  @Get()
  list(@Query('productId') productId?: string) {
    return rows(pool,
      `SELECT b.*, p.sku, p.name AS product_name, cu.full_name AS created_name, au.full_name AS approved_name,
              (SELECT count(*)::int FROM bom_components c WHERE c.bom_id = b.id) AS components
         FROM boms b JOIN products p ON p.id = b.product_id JOIN users cu ON cu.id = b.created_by LEFT JOIN users au ON au.id = b.approved_by
        WHERE ($1::uuid IS NULL OR b.product_id = $1) ORDER BY p.sku, b.version DESC`, [productId || null]);
  }

  @Can('boms', 'view')
  @Get(':id')
  async detail(@Param('id', ParseUUIDPipe) id: string, @User() user: CurrentUser) {
    const bom = await one(pool,
      `SELECT b.*, p.sku, p.name AS product_name, cu.full_name AS created_name, au.full_name AS approved_name
         FROM boms b JOIN products p ON p.id = b.product_id JOIN users cu ON cu.id = b.created_by LEFT JOIN users au ON au.id = b.approved_by WHERE b.id = $1`, [id]);
    if (!bom) throw new NotFoundException('BOM not found');
    return {
      ...bom, components: await componentsOf(pool, id),
      routes: await rows(pool, `SELECT * FROM bom_routes WHERE bom_id = $1 ORDER BY sequence_no`, [id]),
      events: await rows(pool, `SELECT e.*, u.full_name AS actor FROM document_events e LEFT JOIN users u ON u.id = e.actor_id WHERE entity_type = 'bom' AND entity_id = $1 ORDER BY e.id`, [id]),
      actions: {
        edit: { allowed: bom.status === 'draft' && !!user.permissions['boms:edit'], reason: bom.status !== 'draft' ? 'Only a draft can be edited; create a new version' : undefined },
        approve: {
          allowed: bom.status === 'draft' && !!user.permissions['boms:approve'] && bom.created_by !== user.id,
          reason: bom.created_by === user.id ? 'You cannot approve a BOM you created' : bom.status !== 'draft' ? `Not available while the BOM is ${bom.status}` : undefined,
        },
      },
    };
  }

  @Can('boms', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: BomDto) {
    return tx(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`bom:${body.productId}`]);
      const product = await one(db, `SELECT id FROM products WHERE id = $1`, [body.productId]);
      if (!product) throw new BadRequestException('Product not found');
      const next = (await one(db, `SELECT coalesce(max(version),0) + 1 AS version FROM boms WHERE product_id = $1`, [body.productId])).version;
      const bom = await insert(db, 'boms', { product_id: body.productId, version: next, notes: body.notes ?? null, created_by: user.id });
      await writeComponents(db, bom.id, body.productId, body.components);
      await docEvent(db, 'bom', bom.id, user, 'Draft created');
      await audit(db, user, 'boms.create', 'boms', bom.id, 'success', null, { version: next });
      return { id: bom.id, version: next };
    });
  }

  @Can('boms', 'edit')
  @Put(':id')
  edit(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: BomEditDto) {
    return tx(async (db) => {
      const bom = await one(db, `SELECT * FROM boms WHERE id = $1 FOR UPDATE`, [id]);
      if (!bom) throw new NotFoundException('BOM not found');
      if (bom.status !== 'draft') throw new ConflictException('Only a draft can be edited; create a new version');
      await writeComponents(db, id, bom.product_id, body.components);
      await db.query(`UPDATE boms SET notes = $2 WHERE id = $1`, [id, body.notes ?? null]);
      await docEvent(db, 'bom', id, user, 'Draft edited');
      await audit(db, user, 'boms.edit', 'boms', id);
      return { ok: true };
    });
  }

  /** An approved version is never changed. A copy becomes the next draft. */
  @Can('boms', 'create')
  @Post(':id/new-version')
  newVersion(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const source = await one(db, `SELECT * FROM boms WHERE id = $1`, [id]);
      if (!source) throw new NotFoundException('BOM not found');
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`bom:${source.product_id}`]);
      if (await one(db, `SELECT 1 FROM boms WHERE product_id = $1 AND status = 'draft'`, [source.product_id])) throw new ConflictException('A draft already exists for this product');
      const next = (await one(db, `SELECT max(version) + 1 AS version FROM boms WHERE product_id = $1`, [source.product_id])).version;
      const bom = await insert(db, 'boms', { product_id: source.product_id, version: next, notes: source.notes, created_by: user.id });
      await db.query(
        `INSERT INTO bom_components (bom_id, line_no, component_id, quantity_per, waste_pct)
         SELECT $2, line_no, component_id, quantity_per, waste_pct FROM bom_components WHERE bom_id = $1`, [id, bom.id]);
      await docEvent(db, 'bom', bom.id, user, `Copied from version ${source.version}`);
      await audit(db, user, 'boms.create', 'boms', bom.id, 'success', null, { copiedFrom: id });
      return { id: bom.id, version: next };
    });
  }

  @Can('boms', 'approve')
  @Post(':id/approve')
  async approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const refusal = await tx(async (db) => {
      const bom = await one(db, `SELECT * FROM boms WHERE id = $1 FOR UPDATE`, [id]);
      if (!bom) throw new NotFoundException('BOM not found');
      if (bom.status !== 'draft') throw new ConflictException(`This BOM is already ${bom.status}`);
      if (bom.created_by === user.id) return 'You cannot approve a BOM you created';
      await db.query(`UPDATE boms SET status = 'retired' WHERE product_id = $1 AND status = 'approved'`, [bom.product_id]);
      await db.query(`UPDATE boms SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, user.id]);
      await docEvent(db, 'bom', id, user, 'Approved');
      await audit(db, user, 'boms.approve', 'boms', id, 'success', null, { version: bom.version });
      return undefined;
    });
    if (refusal) {
      await audit(pool, user, 'boms.approve', 'boms', id, 'denied', refusal);
      throw new ForbiddenException(refusal);
    }
    return { ok: true };
  }

  @Can('boms', 'edit')
  @Post(':id/routes')
  addRoute(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { stageCode: string; stageName: string; department?: string; estimatedMinutesPerUnit?: string; estimatedLabourCost?: string; estimatedOverheadCost?: string; qcRequired?: boolean }) {
    return tx(async (db) => {
      const bom = await one(db, `SELECT * FROM boms WHERE id = $1 FOR UPDATE`, [id]);
      if (!bom) throw new NotFoundException('BOM not found');
      if (bom.status !== 'draft') throw new ConflictException('Create a new BOM version to edit routes');
      const nextSeq = (await one(db, `SELECT coalesce(max(sequence_no),0) + 1 AS n FROM bom_routes WHERE bom_id = $1`, [id])).n;
      const route = await insert(db, 'bom_routes', {
        bom_id: id, sequence_no: nextSeq, stage_code: body.stageCode, stage_name: body.stageName,
        department: body.department ?? null, estimated_minutes_per_unit: body.estimatedMinutesPerUnit ?? '0',
        estimated_labour_cost: body.estimatedLabourCost ?? '0', estimated_overhead_cost: body.estimatedOverheadCost ?? '0',
        qc_required: !!body.qcRequired,
      });
      await docEvent(db, 'bom', id, user, `Added route step ${body.stageName}`);
      return route;
    });
  }
}
