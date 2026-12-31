'use client';

import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function TransfersPage() {
  const can = useCan();
  const state = useData<any[]>('/inventory/transfers');
  const lookups = useData<any>('/inventory/lookups');
  const products = useData<any[]>('/masters/products');
  const [fromWarehouseId, setFrom] = useState('');
  const [toWarehouseId, setTo] = useState('');
  const [productId, setProduct] = useState('');
  const [quantity, setQuantity] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/inventory/transfers', {
        method: 'POST',
        body: { fromWarehouseId, toWarehouseId, ...(remarks ? { remarks } : {}), lines: [{ productId, quantity }] },
      });
      setQuantity('');
      setRemarks('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Stock transfers" />
      {can('stock:create') && (
        <Disclosure label="New warehouse transfer">
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
            <label className="text-sm font-medium">From warehouse *
              <select className="input" required value={fromWarehouseId} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Select…</option>
                {lookups.data?.warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">To warehouse *
              <select className="input" required value={toWarehouseId} onChange={(e) => setTo(e.target.value)}>
                <option value="">Select…</option>
                {lookups.data?.warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Product *
              <select className="input" required value={productId} onChange={(e) => setProduct(e.target.value)}>
                <option value="">Select…</option>
                {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Quantity *
              <input className="input" required value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </label>
            <label className="text-sm font-medium sm:col-span-2">Remarks
              <input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </label>
            <div><button className="btn">Post transfer</button></div>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Stock transfers" rows={rows} empty="No transfers yet." columns={[
              { label: 'Transfer #', value: (r) => r.number },
              { label: 'From', value: (r) => r.from_warehouse_name },
              { label: 'To', value: (r) => r.to_warehouse_name },
              { label: 'Date', value: (r) => day(r.created_at) },
              { label: 'Remarks', value: (r) => r.remarks ?? '—' },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
