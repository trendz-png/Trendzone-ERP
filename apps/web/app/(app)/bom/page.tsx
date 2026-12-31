'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function BomPage() {
  const can = useCan();
  const state = useData<any[]>('/bom');
  const products = useData<any[]>('/masters/products');
  const [productId, setProductId] = useState('');
  const [notes, setNotes] = useState('');
  const [components, setComponents] = useState<{ componentId: string; quantityPer: string; wastePct: string }[]>([
    { componentId: '', quantityPer: '1', wastePct: '0' },
  ]);
  const [error, setError] = useState('');

  async function createBom(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/bom', {
        method: 'POST',
        body: { productId, ...(notes ? { notes } : {}), components: components.filter((c) => c.componentId) },
      });
      setProductId('');
      setNotes('');
      setComponents([{ componentId: '', quantityPer: '1', wastePct: '0' }]);
      state.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Bills of material (BOM)" />
      {can('boms:create') && (
        <Disclosure label="New BOM">
          <form onSubmit={createBom}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Finished product *
                <select className="input" required value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">Select…</option>
                  {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">Notes
                <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </div>
            <div className="mt-3 space-y-2">
              <p className="text-sm font-medium">Components</p>
              {components.map((c, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-4">
                  <select className="input sm:col-span-2" required value={c.componentId}
                    onChange={(e) => setComponents(components.map((x, idx) => idx === i ? { ...x, componentId: e.target.value } : x))}>
                    <option value="">Select component…</option>
                    {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </select>
                  <input className="input" placeholder="Qty per" required value={c.quantityPer}
                    onChange={(e) => setComponents(components.map((x, idx) => idx === i ? { ...x, quantityPer: e.target.value } : x))} />
                  <div className="flex gap-2">
                    <input className="input" placeholder="Waste %" value={c.wastePct}
                      onChange={(e) => setComponents(components.map((x, idx) => idx === i ? { ...x, wastePct: e.target.value } : x))} />
                    {components.length > 1 && (
                      <button type="button" className="btn-secondary" onClick={() => setComponents(components.filter((_, idx) => idx !== i))}>×</button>
                    )}
                  </div>
                </div>
              ))}
              <button type="button" className="btn-secondary" onClick={() => setComponents([...components, { componentId: '', quantityPer: '1', wastePct: '0' }])}>Add component</button>
            </div>
            <button className="btn mt-3">Create draft BOM</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Bills of material" rows={rows} empty="No BOMs yet." columns={[
              { label: 'SKU', value: (r) => r.sku, render: (r) => <Link className="link font-semibold" href={`/bom/${r.id}`}>{r.sku}</Link> },
              { label: 'Product', value: (r) => r.product_name },
              { label: 'Version', value: (r) => r.version, numeric: true },
              { label: 'Components', value: (r) => r.component_count ?? r.components ?? 0, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Created', value: (r) => day(r.created_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
