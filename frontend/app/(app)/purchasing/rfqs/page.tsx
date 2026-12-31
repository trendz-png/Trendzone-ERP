'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, CheckList, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function RfqsPage() {
  const can = useCan();
  const state = useData<any[]>('/purchasing/rfqs');
  const prs = useData<any[]>('/purchasing/requisitions');
  const suppliers = useData<any[]>('/suppliers?status=approved');
  const [requisitionId, setRequisitionId] = useState('');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10));
  const [supplierIds, setSupplierIds] = useState<string[]>([]);
  const [singleSourceReason, setSingleSourceReason] = useState('');
  const [error, setError] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/purchasing/rfqs', {
        method: 'POST',
        body: { requisitionId, dueDate, supplierIds, ...(singleSourceReason ? { singleSourceReason } : {}) },
      });
      setRequisitionId('');
      setSupplierIds([]);
      setSingleSourceReason('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="RFQs & supplier quotes" />
      {can('rfqs:create') && (
        <Disclosure label="New RFQ from requisition">
          <form onSubmit={create}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Requisition *
                <select className="input" required value={requisitionId} onChange={(e) => setRequisitionId(e.target.value)}>
                  <option value="">Select…</option>
                  {prs.data?.filter((p) => p.status === 'open').map((p) => <option key={p.id} value={p.id}>{p.number} (due {day(p.required_by)})</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">Due date *
                <input type="date" className="input" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <label className="text-sm font-medium sm:col-span-2">Single-source reason (if fewer than 2 suppliers)
                <input className="input" value={singleSourceReason} onChange={(e) => setSingleSourceReason(e.target.value)} />
              </label>
            </div>
            <CheckList legend="Invite approved suppliers *" value={supplierIds} onChange={setSupplierIds}
              options={suppliers.data?.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` })) ?? []} />
            <button className="btn mt-3" disabled={!supplierIds.length}>Create RFQ</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="RFQs" rows={rows} empty="No RFQs yet." columns={[
              { label: 'RFQ #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/rfqs/${r.id}`}>{r.number}</Link> },
              { label: 'Requisition', value: (r) => r.requisition_number ?? '—' },
              { label: 'Due date', value: (r) => day(r.due_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
