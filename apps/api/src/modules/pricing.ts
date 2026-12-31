import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import Decimal from 'decimal.js';
import { Db, insert, one, update } from '../common/db';
import { Money, Percent, Quantity, Text } from '../common/validation';

export class LineDto {
  /** Existing line to update; keeps the line ID stable for downstream references. */
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() productId: string;
  @IsOptional() @Text(500) description?: string;
  @Quantity() quantity: string;
  /** Defaults to the channel's price list. */
  @IsOptional() @Money() unitPrice?: string;
  @IsOptional() @Percent() discountPct?: string;
}

export class LinesDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto)
  lines: LineDto[];
}

export type PriceMode = 'exclusive' | 'inclusive';

const round = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export function lineAmounts(quantity: string, unitPrice: string, discountPct: string, taxRate: string, mode: PriceMode) {
  const amount = round(new Decimal(quantity).times(unitPrice).times(new Decimal(100).minus(discountPct)).div(100));
  const rate = new Decimal(taxRate).div(100);
  if (mode === 'inclusive') {
    const net = round(amount.div(rate.plus(1)));
    return { net: net.toFixed(2), tax: amount.minus(net).toFixed(2), total: amount.toFixed(2) };
  }
  const tax = round(amount.times(rate));
  return { net: amount.toFixed(2), tax: tax.toFixed(2), total: amount.plus(tax).toFixed(2) };
}

/** Largest reduction from list price on any line, counting both price overrides and line discounts. */
export function effectiveDiscount(lines: { list_price: string; unit_price: string; discount_pct: string }[]): Decimal {
  return lines.reduce((worst, line) => {
    const list = new Decimal(line.list_price);
    if (list.isZero()) return worst;
    const charged = new Decimal(line.unit_price).times(new Decimal(100).minus(line.discount_pct)).div(100);
    return Decimal.max(worst, list.minus(charged).div(list).times(100));
  }, new Decimal(0));
}

/**
 * `existing` holds the document's current lines. A revised line that keeps its ID and product keeps the list
 * price and tax rate captured earlier; remove and re-add a line to apply current master values.
 */
export async function priceLines(db: Db, channel: string, mode: PriceMode, lines: LineDto[], existing: any[] = []) {
  const priceList = (await one(db, `SELECT price_list FROM channels WHERE code = $1 AND (is_active OR $2)`, [channel, existing.length > 0]))?.price_list;
  if (!priceList) throw new BadRequestException('Unknown order channel');
  const priced = [];
  for (const [index, line] of lines.entries()) {
    const kept = existing.find((old) => old.id === line.id && old.product_id === line.productId);
    if (line.id && !existing.some((old) => old.id === line.id)) throw new BadRequestException('A line does not belong to this document');
    const product = await one(db,
      `SELECT p.*, t.gst_rate FROM products p JOIN tax_categories t ON t.id = p.tax_category_id WHERE p.id = $1 AND (p.is_active OR $2)`,
      [line.productId, !!kept]);
    if (!product) throw new BadRequestException(`Line ${index + 1}: product is not available`);
    const listPrice: string = kept?.list_price ?? product[`${priceList}_price`];
    const taxRate: string = kept?.tax_rate ?? product.gst_rate;
    const unitPrice = line.unitPrice ?? kept?.unit_price ?? listPrice;
    const discountPct = line.discountPct ?? '0';
    const amounts = lineAmounts(line.quantity, unitPrice, discountPct, taxRate, mode);
    priced.push({
      id: line.id,
      line_no: index + 1,
      product_id: product.id,
      description: line.description ?? kept?.description ?? product.name,
      quantity: line.quantity,
      list_price: listPrice,
      unit_price: unitPrice,
      discount_pct: discountPct,
      tax_category_id: kept?.tax_category_id ?? product.tax_category_id,
      tax_rate: taxRate,
      net_amount: amounts.net,
      tax_amount: amounts.tax,
      total_amount: amounts.total,
    });
  }
  return priced;
}

/** Applies priced lines to a document, keeping the IDs of lines that remain. */
export async function replaceLines(db: Db, table: string, parentColumn: string, parentId: string, lines: Record<string, any>[]) {
  const kept = lines.filter((line) => line.id).map((line) => line.id);
  if (new Set(kept).size !== kept.length) throw new BadRequestException('The same line appears twice');
  await db.query(`DELETE FROM ${table} WHERE ${parentColumn} = $1 AND NOT (id = ANY($2::uuid[]))`, [parentId, kept]);
  await db.query(`UPDATE ${table} SET line_no = -line_no WHERE ${parentColumn} = $1`, [parentId]);
  for (const line of lines) {
    const { id, ...values } = line;
    if (id) await update(db, table, id, values);
    else await insert(db, table, { ...values, [parentColumn]: parentId });
  }
}

export function totals(lines: { net_amount: string; tax_amount: string; total_amount: string }[]) {
  const sum = (key: 'net_amount' | 'tax_amount' | 'total_amount') =>
    lines.reduce((total, line) => total.plus(line[key]), new Decimal(0)).toFixed(2);
  return { subtotal: sum('net_amount'), tax_total: sum('tax_amount'), total: sum('total_amount') };
}

export async function insertLines(db: Db, table: string, parentColumn: string, parentId: string, lines: Record<string, unknown>[]) {
  for (const line of lines) await insert(db, table, { ...line, id: undefined, [parentColumn]: parentId });
}
