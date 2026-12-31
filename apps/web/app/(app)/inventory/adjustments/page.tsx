'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function AdjustmentsPage() {
  const can = useCan();
  const state = useData<any[]>('/inventory/adjustments');
  const lookups = useData<any>('/inventory/lookups');
  const products = useData<any[]>('/masters/products');
  const [kind, setKind] = useState('opening');
  const [warehouseId, setWarehouseId] = useState('');
  const [reason, setReason] = useState('');
  const [productId, setProductId] = useState('');
  const [delta, setDelta] = useState('');
  const [unitCost, setUnitCost] = useState('0');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/inventory/adjustments', {
        method: 'POST',
        body: { kind, warehouseId, reason, lines: [{ productId, quantity: delta, unitCost }] },
      });
      setReason('');
      setDelta('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Adjustments, wastage & counts" />
      {can('stock:create') && (
        <Disclosure label="New stock exception">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
            {error && <div className="sm:col-span-3"><Alert>{error}</Alert></div>}
            <label className="text-sm font-medium">Type *
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="opening">Opening balance</option>
                <option value="adjustment">Adjustment</option>
                <option value="wastage">Wastage</option>
                <option value="count">Physical count</option>
              </select>
            </label>
            <label className="text-sm font-medium">Warehouse *
              <select className="input" required value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Select…</option>
                {lookups.data?.warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Product *
              <select className="input" required value={productId} onChange={(e) => setProductId(e.target.value)}>
                <option value="">Select…</option>
                {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Quantity change *
              <input className="input" required placeholder="+10 or -2" value={delta} onChange={(e) => setDelta(e.target.value)} />
            </label>
            <label className="text-sm font-medium">Unit cost
              <input className="input" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
            </label>
            <label className="text-sm font-medium">Reason *
              <input className="input" required value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <div className="sm:col-span-3"><button className="btn">Submit for approval</button></div>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Stock adjustments" rows={rows} empty="No stock adjustments yet." columns={[
              { label: 'Number', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/inventory/adjustments/${r.id}`}>{r.number}</Link> },
              { label: 'Kind', value: (r) => r.kind },
              { label: 'Warehouse', value: (r) => r.warehouse_name },
              { label: 'Reason', value: (r) => r.reason },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Date', value: (r) => day(r.created_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
