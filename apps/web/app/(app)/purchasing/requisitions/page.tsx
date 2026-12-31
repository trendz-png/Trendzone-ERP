'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function RequisitionsPage() {
  const can = useCan();
  const state = useData<any[]>('/purchasing/requisitions');
  const products = useData<any[]>('/masters/products');
  const [requiredBy, setRequiredBy] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [source, setSource] = useState('manual');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([{ productId: '', quantity: '1' }]);
  const [error, setError] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/purchasing/requisitions', {
        method: 'POST',
        body: { requiredBy, source, ...(notes ? { notes } : {}), lines: lines.filter((l) => l.productId) },
      });
      setLines([{ productId: '', quantity: '1' }]);
      setNotes('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Purchase requisitions" />
      {can('requisitions:create') && (
        <Disclosure label="New manual / replenishment requisition">
          <form onSubmit={create}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">Required by *
                <input type="date" className="input" required value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} />
              </label>
              <label className="text-sm font-medium">Source
                <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="manual">Manual</option>
                  <option value="replenishment">Replenishment</option>
                </select>
              </label>
              <label className="text-sm font-medium">Notes
                <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </div>
            <div className="mt-3 space-y-2">
              {lines.map((l, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-3">
                  <select className="input sm:col-span-2" required value={l.productId}
                    onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, productId: e.target.value } : x))}>
                    <option value="">Select item…</option>
                    {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </select>
                  <input className="input" placeholder="Qty" required value={l.quantity}
                    onChange={(e) => setLines(lines.map((x, idx) => idx === i ? { ...x, quantity: e.target.value } : x))} />
                </div>
              ))}
              <button type="button" className="btn-secondary" onClick={() => setLines([...lines, { productId: '', quantity: '1' }])}>Add line</button>
            </div>
            <button className="btn mt-3">Create requisition</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Purchase requisitions" rows={rows} empty="No purchase requisitions yet." columns={[
              { label: 'PR #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/requisitions/${r.id}`}>{r.number}</Link> },
              { label: 'Source', value: (r) => r.source },
              { label: 'Required by', value: (r) => day(r.required_by) },
              { label: 'Owner', value: (r) => r.owner_name ?? '—' },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
