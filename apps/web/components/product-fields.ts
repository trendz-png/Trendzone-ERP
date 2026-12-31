import { api } from '@/lib/api';
import { Field } from './ui';

export const productFields = (product: any, taxes: any[] = [], units: any[] = [], suppliers: any[] = []): Field[] => [
  { name: 'sku', label: 'SKU', required: true, defaultValue: product.sku },
  { name: 'name', label: 'Name', required: true, defaultValue: product.name },
  { name: 'category', label: 'Category', defaultValue: product.category },
  { name: 'variantGroup', label: 'Variant group', defaultValue: product.variant_group, help: 'Products sharing a group are variants of one design.' },
  { name: 'barcode', label: 'Barcode', defaultValue: product.barcode },
  { name: 'dimensions', label: 'Dimensions', defaultValue: product.dimensions },
  { name: 'size', label: 'Size', defaultValue: product.size },
  { name: 'colour', label: 'Colour', defaultValue: product.colour },
  { name: 'fabric', label: 'Fabric', defaultValue: product.fabric },
  { name: 'design', label: 'Design', defaultValue: product.design },
  { name: 'mediaUrl', label: 'Media link', defaultValue: product.media_url },
  { name: 'warrantyMonths', label: 'Warranty (months)', type: 'number', defaultValue: product.warranty_months },
  { name: 'unitCode', label: 'Unit', type: 'select', required: true, defaultValue: product.unit_code, options: units.map((u) => ({ value: u.code, label: u.name })) },
  { name: 'taxCategoryId', label: 'Tax category (HSN and GST)', type: 'select', required: true, defaultValue: product.tax_category_id, options: taxes.map((t) => ({ value: t.id, label: `${t.code} (${t.gst_rate}%)` })) },
  { name: 'retailPrice', label: 'Retail price', required: true, defaultValue: product.retail_price },
  { name: 'wholesalePrice', label: 'Wholesale price', required: true, defaultValue: product.wholesale_price },
  { name: 'dealerPrice', label: 'Dealer price', required: true, defaultValue: product.dealer_price },
  { name: 'supplierId', label: 'Supplier', type: 'select', defaultValue: product.supplier_id, options: suppliers.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` })) },
  { name: 'supplierSku', label: 'Supplier reference', defaultValue: product.supplier_sku },
];

export const saveProduct = (path: string, method: string, { warrantyMonths, isActive, ...values }: Record<string, string>) =>
  api(path, {
    method,
    body: { ...values, warrantyMonths: warrantyMonths ? Number(warrantyMonths) : undefined, isActive: isActive ? isActive === 'true' : undefined },
  });
