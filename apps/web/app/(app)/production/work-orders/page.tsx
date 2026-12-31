'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function WorkOrdersPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const state = useData<any[]>(`/work-orders${status ? `?status=${status}` : ''}`);
  const products = useData<any[]>('/masters/products');
  const lookups = useData<any>('/inventory/lookups');
  const orders = useData<any[]>('/sales-orders?status=approved');

  return (
    <>
      <PageHeader title="Work orders">
        <select aria-label="Filter status" className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['draft', 'pending_approval', 'approved', 'material_ready', 'in_progress', 'qc_pending', 'rework', 'passed', 'rejected', 'completed', 'cancelled'].map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <Link className="btn-secondary" href="/production/kanban">Kanban</Link>
        <Link className="btn-secondary" href="/production/calendar">Calendar</Link>
      </PageHeader>
      {can('work_orders:create') && (
        <Disclosure label="New work order">
          <Form submit="Create work order" fields={[
            { name: 'source', label: 'Source', type: 'select', required: true, options: [{ value: 'sales_order', label: 'Sales order' }, { value: 'replenishment', label: 'Replenishment' }] },
            { name: 'salesOrderId', label: 'Approved sales order', type: 'select', options: orders.data?.map((o) => ({ value: o.id, label: `${o.number} — ${o.customer_name}` })) },
            { name: 'productId', label: 'Product (must have approved BOM)', type: 'select', required: true, options: products.data?.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` })) },
            { name: 'warehouseId', label: 'Warehouse', type: 'select', required: true, options: lookups.data?.warehouses?.map((w: any) => ({ value: w.id, label: w.name })) },
            { name: 'targetQty', label: 'Target quantity', required: true },
            { name: 'batchNo', label: 'Batch number' },
            { name: 'priority', label: 'Priority', type: 'select', defaultValue: 'normal', options: ['low', 'normal', 'high', 'urgent'].map((v) => ({ value: v, label: v })) },
            { name: 'plannedStart', label: 'Planned start', type: 'date' },
            { name: 'plannedEnd', label: 'Planned end', type: 'date' },
            { name: 'notes', label: 'Notes', type: 'textarea' },
          ]} onSubmit={async (v) => { await api('/work-orders', { method: 'POST', body: v }); state.reload(); }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Work orders" rows={rows} empty="No work orders yet." columns={[
              { label: 'WO #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/production/work-orders/${r.id}`}>{r.number}</Link> },
              { label: 'Product', value: (r) => `${r.sku} — ${r.product_name}` },
              { label: 'Sales order', value: (r) => r.sales_order_number ?? 'Replenishment' },
              { label: 'Target', value: (r) => r.target_qty, numeric: true },
              { label: 'Accepted', value: (r) => r.accepted_qty, numeric: true },
              { label: 'Released', value: (r) => r.released_qty, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Planned', value: (r) => day(r.planned_start) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
