'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function ReorderPage() {
  const can = useCan();
  const alerts = useData<any[]>('/inventory/reorder-alerts');
  const levels = useData<any[]>('/inventory/reorder-levels');
  const lookups = useData<any>('/inventory/lookups');
  const products = useData<any[]>('/masters/products');

  return (
    <>
      <PageHeader title="Reorder alerts & levels" />
      <Card title="Items below minimum">
        <Loaded state={alerts}>
          {(rows) => (
            <DataTable caption="Reorder alerts" rows={rows} empty="All items are above minimum stock levels." columns={[
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Item', value: (r) => r.product_name },
              { label: 'Warehouse', value: (r) => r.warehouse_name },
              { label: 'Free qty', value: (r) => r.free_qty, numeric: true },
              { label: 'Min qty', value: (r) => r.min_qty, numeric: true },
              { label: 'Suggested order', value: (r) => r.reorder_qty, numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
      {can('stock:edit') && (
        <Disclosure label="Set reorder level">
          <Form submit="Save level" fields={[
            { name: 'productId', label: 'Product', type: 'select', required: true, options: products.data?.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` })) },
            { name: 'warehouseId', label: 'Warehouse', type: 'select', required: true, options: lookups.data?.warehouses?.map((w: any) => ({ value: w.id, label: w.name })) },
            { name: 'minQty', label: 'Minimum qty', required: true },
            { name: 'reorderQty', label: 'Reorder qty', required: true },
          ]} onSubmit={async (v) => {
            await api('/inventory/reorder-levels', { method: 'PUT', body: v });
            levels.reload();
            alerts.reload();
          }} />
        </Disclosure>
      )}
      <Card title="Configured reorder levels">
        <Loaded state={levels}>
          {(rows) => (
            <DataTable caption="Reorder levels" rows={rows} empty="No reorder levels configured." columns={[
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Warehouse', value: (r) => r.warehouse_name },
              { label: 'Min qty', value: (r) => r.min_qty, numeric: true },
              { label: 'Reorder qty', value: (r) => r.reorder_qty, numeric: true },
              { label: 'Action', value: () => '', render: (r) => can('stock:edit') ? (
                <button type="button" className="link text-red-700" onClick={() => api(`/inventory/reorder-levels/${r.id}`, { method: 'DELETE' }).then(() => { levels.reload(); alerts.reload(); })}>Remove</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
