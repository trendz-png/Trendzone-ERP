'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function AdjustmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/inventory/adjustments/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function act(action: string, adj: any) {
    setError('');
    try {
      await api(`/inventory/adjustments/${id}/${action}`, { method: 'POST', body: { version: adj.version, ...(remarks ? { remarks } : {}) } });
      setRemarks('');
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const adj = data.adjustment ?? data;
        return (
          <>
            <PageHeader title={`${adj.number} (${adj.kind})`}>
              <Status value={adj.status} />
              {can('stock:approve') && adj.status === 'pending' && <button type="button" className="btn" onClick={() => act('approve', adj)}>Approve & post</button>}
              {can('stock:reject') && adj.status === 'pending' && <button type="button" className="btn-secondary" onClick={() => act('reject', adj)}>Reject</button>}
              {can('stock:edit') && adj.status === 'pending' && <button type="button" className="btn-secondary" onClick={() => act('cancel', adj)}>Cancel</button>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Details">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-slate-500">Warehouse</dt><dd>{adj.warehouse_name}</dd></div>
                <div><dt className="text-slate-500">Reason</dt><dd>{adj.reason}</dd></div>
                <div><dt className="text-slate-500">Created</dt><dd>{day(adj.created_at)}</dd></div>
              </dl>
              {adj.status === 'pending' && (
                <label className="mt-3 block text-sm font-medium">Decision remarks
                  <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </label>
              )}
            </Card>
            <Card title="Lines">
              <DataTable caption="Adjustment lines" rows={data.lines ?? []} columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Batch', value: (r: any) => r.batch_no || '—' },
                { label: 'Delta', value: (r: any) => r.quantity_delta, numeric: true },
                { label: 'Unit cost', value: (r: any) => r.unit_cost, render: (r: any) => money(r.unit_cost), numeric: true },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
