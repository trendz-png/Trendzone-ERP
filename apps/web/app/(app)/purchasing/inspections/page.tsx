'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function InspectionsPage() {
  const can = useCan();
  const queue = useData<any[]>('/receipts/inspection-queue');
  const history = useData<any[]>('/receipts/inspections');
  const [selected, setSelected] = useState<any>(null);
  const [acceptedQty, setAcceptedQty] = useState('');
  const [rejectedQty, setRejectedQty] = useState('0');
  const [defectType, setDefectType] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setError('');
    try {
      await api(`/inspections/lines/${selected.id}`, {
        method: 'POST',
        body: { acceptedQty, rejectedQty, ...(defectType ? { defectType } : {}), ...(remarks ? { remarks } : {}) },
      });
      setSelected(null);
      setAcceptedQty('');
      setRejectedQty('0');
      setDefectType('');
      setRemarks('');
      queue.reload();
      history.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Incoming quality inspection" />
      {error && <Alert>{error}</Alert>}
      {selected && (
        <Card title={`Inspect ${selected.grn_number} — ${selected.sku}`}>
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
            <label className="text-sm font-medium">Accepted qty *
              <input className="input" required value={acceptedQty} onChange={(e) => setAcceptedQty(e.target.value)} />
            </label>
            <label className="text-sm font-medium">Rejected qty *
              <input className="input" required value={rejectedQty} onChange={(e) => setRejectedQty(e.target.value)} />
            </label>
            <label className="text-sm font-medium">Defect type
              <input className="input" value={defectType} onChange={(e) => setDefectType(e.target.value)} />
            </label>
            <label className="text-sm font-medium">Remarks
              <input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </label>
            <div className="flex gap-2 sm:col-span-4">
              <button className="btn">Record inspection</button>
              <button type="button" className="btn-secondary" onClick={() => setSelected(null)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}
      <Card title="Quarantine queue">
        <Loaded state={queue}>
          {(rows) => (
            <DataTable caption="Pending inspections" rows={rows} empty="No goods awaiting inspection." columns={[
              { label: 'GRN #', value: (r) => r.grn_number, render: (r) => <Link className="link" href={`/purchasing/receipts/${r.grn_id}`}>{r.grn_number}</Link> },
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Batch', value: (r) => r.batch_no || '—' },
              { label: 'Pending qty', value: (r) => r.pending_qty, numeric: true },
              { label: 'Received', value: (r) => day(r.received_on) },
              { label: 'Action', value: () => '', render: (r) => can('inspections:create') ? (
                <button type="button" className="link font-semibold" onClick={() => { setSelected(r); setAcceptedQty(String(r.pending_qty)); setRejectedQty('0'); }}>Inspect</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Recent inspections">
        <Loaded state={history}>
          {(rows) => (
            <DataTable caption="Inspection history" rows={rows} empty="No inspections recorded yet." columns={[
              { label: 'GRN #', value: (r) => r.grn_number },
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Accepted', value: (r) => r.accepted_qty, numeric: true },
              { label: 'Rejected', value: (r) => r.rejected_qty, numeric: true },
              { label: 'Defect', value: (r) => r.defect_type ?? '—' },
              { label: 'Date', value: (r) => day(r.inspected_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
