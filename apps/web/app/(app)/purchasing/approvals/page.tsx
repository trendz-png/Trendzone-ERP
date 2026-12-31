'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function PurchaseApprovalsPage() {
  const state = useData<any[]>('/purchase-orders/approval-queue');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function decide(po: any, action: 'approve' | 'reject') {
    setError('');
    try {
      await api(`/purchase-orders/${po.id}/${action}`, {
        method: 'POST',
        body: { version: po.version, ...(remarks ? { remarks } : {}) },
      });
      setRemarks('');
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <>
      <PageHeader title="Purchase approvals" />
      {error && <Alert>{error}</Alert>}
      <Card>
        <label className="text-sm font-medium">Remarks (required for rejection)
          <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </Card>
      <Card title="Waiting for approval">
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Purchase approval queue" rows={rows} empty="No purchase orders waiting for approval." columns={[
              { label: 'PO #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/orders/${r.id}`}>{r.number}</Link> },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Submitted', value: (r) => day(r.submitted_at ?? r.created_at) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Actions', value: () => '', render: (r) => (
                <div className="flex gap-2">
                  <button type="button" className="btn" onClick={() => decide(r, 'approve')}>Approve</button>
                  <button type="button" className="btn-secondary" onClick={() => decide(r, 'reject')}>Reject</button>
                </div>
              ) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
