'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { money, useData } from '@/lib/api';

export default function PurchasingReportsPage() {
  const can = useCan();
  const stock = useData<any[]>('/inventory/stock');
  const aging = useData<any[]>('/inventory/aging');
  const alerts = useData<any[]>('/inventory/reorder-alerts');
  const pos = useData<any[]>(can('purchase_orders:view') ? '/purchase-orders' : null);

  return (
    <>
      <PageHeader title="Purchasing & inventory reports">
        {can('stock:export') && <a className="btn-secondary" href="/api/inventory/stock/export?format=xlsx">Stock Excel</a>}
        {can('stock:export') && <a className="btn-secondary" href="/api/inventory/stock/export?format=pdf">Stock PDF</a>}
        {can('stock:export') && <a className="btn-secondary" href="/api/inventory/ledger/export?format=xlsx">Ledger Excel</a>}
        {can('purchase_orders:export') && <a className="btn-secondary" href="/api/purchase-orders/export?format=xlsx">PO Excel</a>}
        {can('purchase_orders:export') && <a className="btn-secondary" href="/api/purchase-orders/export?format=pdf">PO PDF</a>}
      </PageHeader>
      <Card title="Inventory valuation by warehouse & item">
        <Loaded state={stock}>
          {(rows) => {
            const totalValue = rows.reduce((s, r) => s + Number(r.value ?? 0), 0);
            return (
              <>
                <p className="mb-3 text-sm">Total stock valuation: <strong>{money(totalValue)}</strong></p>
                <DataTable caption="Inventory valuation" rows={rows} empty="No stock on hand." columns={[
                  { label: 'SKU', value: (r) => r.sku },
                  { label: 'Warehouse', value: (r) => r.warehouse_code },
                  { label: 'On hand', value: (r) => r.on_hand, numeric: true },
                  { label: 'Free', value: (r) => r.free, numeric: true },
                  { label: 'Quarantine', value: (r) => r.quarantine, numeric: true },
                  { label: 'Avg cost', value: (r) => r.average_cost, render: (r) => money(r.average_cost), numeric: true },
                  { label: 'Value', value: (r) => r.value, render: (r) => money(r.value), numeric: true },
                ]} />
              </>
            );
          }}
        </Loaded>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Stock aging">
          <Loaded state={aging}>
            {(rows) => (
              <DataTable caption="Stock aging report" rows={rows} empty="No stock on hand." columns={[
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Age (days)', value: (r) => r.age_days ?? 0, numeric: true },
                { label: 'Bucket', value: (r) => r.bucket ?? '—' },
                { label: 'Value', value: (r) => r.value, render: (r) => money(r.value), numeric: true },
              ]} />
            )}
          </Loaded>
        </Card>
        <Card title="Reorder alerts">
          <Loaded state={alerts}>
            {(rows) => (
              <DataTable caption="Reorder report" rows={rows} empty="No active reorder alerts." columns={[
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Free', value: (r) => r.free_qty, numeric: true },
                { label: 'Min', value: (r) => r.min_qty, numeric: true },
                { label: 'Suggest', value: (r) => r.reorder_qty, numeric: true },
              ]} />
            )}
          </Loaded>
        </Card>
      </div>
      {can('purchase_orders:view') && (
        <Card title="Purchase orders summary">
          <Loaded state={pos}>
            {(rows) => (
              <DataTable caption="Purchase orders report" rows={rows} empty="No purchase orders yet." columns={[
                { label: 'PO #', value: (r) => r.number },
                { label: 'Supplier', value: (r) => r.supplier_name },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
                { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
    </>
  );
}
