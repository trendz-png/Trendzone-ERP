'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function SupplierReturnDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/supplier-returns/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function act(action: string) {
    setError('');
    try { await api(`/supplier-returns/${id}/${action}`, { method: 'POST', body: remarks ? { remarks } : {} }); setRemarks(''); state.reload(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const r = data.supplierReturn ?? data;
        return (
          <>
            <PageHeader title={r.number}>
              <Status value={r.status} />
              <a className="btn-secondary" href={`/api/supplier-returns/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/supplier-returns/${id}/export?format=xlsx`}>Excel</a>
              {can('supplier_returns:approve') && r.status === 'pending_approval' && (
                <button type="button" className="btn" onClick={() => act('approve')}>Approve</button>
              )}
              {can('supplier_returns:reject') && r.status === 'pending_approval' && (
                <button type="button" className="btn-secondary" onClick={() => act('reject')}>Reject</button>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Details">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-slate-500">Supplier</dt><dd>{r.supplier_name}</dd></div>
                <div><dt className="text-slate-500">SKU</dt><dd>{r.sku}</dd></div>
                <div><dt className="text-slate-500">Quantity / Replaced</dt><dd>{r.quantity} / {r.replaced_qty}</dd></div>
                <div><dt className="text-slate-500">Replacement required</dt><dd>{r.replacement_required ? 'Yes' : 'No'}</dd></div>
                <div><dt className="text-slate-500">Reason</dt><dd>{r.reason}</dd></div>
                <div><dt className="text-slate-500">Created</dt><dd>{day(r.created_at)}</dd></div>
              </dl>
              {r.status === 'pending_approval' && (
                <label className="mt-3 block text-sm font-medium">Decision remarks
                  <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </label>
              )}
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
