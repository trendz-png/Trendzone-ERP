'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function PurchaseOrdersPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const state = useData<any[]>(`/purchase-orders${status ? `?status=${status}` : ''}`);
  const suppliers = useData<any[]>('/suppliers?status=approved');
  const lookups = useData<any>('/inventory/lookups');
  const products = useData<any[]>('/masters/products');
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [directReason, setDirectReason] = useState('');
  const [lines, setLines] = useState([{ productId: '', quantity: '1', unitPrice: '0' }]);
  const [error, setError] = useState('');

  async function createPo(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/purchase-orders', {
        method: 'POST',
        body: { supplierId, warehouseId, ...(directReason ? { directReason } : {}), lines: lines.filter((l) => l.productId) },
      });
      setLines([{ productId: '', quantity: '1', unitPrice: '0' }]);
      setDirectReason('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Purchase orders">
        <select aria-label="Filter status" className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['draft', 'submitted', 'approved', 'rejected', 'issued', 'partially_received', 'received', 'closed', 'cancelled'].map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
          ))}
        </select>
        {can('purchase_orders:export') && <a className="btn-secondary" href="/api/purchase-orders/export?format=xlsx">Export Excel</a>}
      </PageHeader>
      {can('purchase_orders:create') && (
        <Disclosure label="New direct purchase order">
          <form onSubmit={createPo}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">Approved supplier *
                <select className="input" required value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">Select…</option>
                  {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">Receiving warehouse *
                <select className="input" required value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  <option value="">Select…</option>
                  {lookups.data?.warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">Direct PO reason
                <input className="input" value={directReason} onChange={(e) => setDirectReason(e.target.value)} />
              </label>
            </div>
            <div className="mt-3 space-y-2">
              {lines.map((l, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-4">
                  <select className="input sm:col-span-2" required value={l.productId}
                    onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, productId: e.target.value } : x))}>
                    <option value="">Select item…</option>
                    {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </select>
                  <input className="input" placeholder="Qty" required value={l.quantity}
                    onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, quantity: e.target.value } : x))} />
                  <input className="input" placeholder="Unit price" required value={l.unitPrice}
                    onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, unitPrice: e.target.value } : x))} />
                </div>
              ))}
              <button type="button" className="btn-secondary" onClick={() => setLines([...lines, { productId: '', quantity: '1', unitPrice: '0' }])}>Add line</button>
            </div>
            <button className="btn mt-3">Create draft PO</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Purchase orders" rows={rows} empty="No purchase orders yet." columns={[
              { label: 'PO #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/orders/${r.id}`}>{r.number}</Link> },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Created', value: (r) => day(r.created_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
