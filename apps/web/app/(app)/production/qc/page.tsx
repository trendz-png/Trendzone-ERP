'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData, when } from '@/lib/api';

export default function FinalQcPage() {
  const can = useCan();
  const queue = useData<any[]>('/final-qc/queue');
  const rework = useData<any[]>('/final-qc/rework');
  const inspections = useData<any[]>('/final-qc/inspections');
  const releases = useData<any[]>('/final-qc/releases');
  const [selected, setSelected] = useState<any>(null);
  const [inspectedQty, setInspectedQty] = useState('');
  const [acceptedQty, setAcceptedQty] = useState('');
  const [reworkQty, setReworkQty] = useState('0');
  const [rejectedQty, setRejectedQty] = useState('0');
  const [scrapQty, setScrapQty] = useState('0');
  const [defectSummary, setDefectSummary] = useState('');
  const [error, setError] = useState('');

  async function inspect(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setError('');
    try {
      await api(`/final-qc/work-orders/${selected.id}/inspect`, {
        method: 'POST',
        body: { inspectedQty, acceptedQty, reworkQty, rejectedQty, scrapQty, ...(defectSummary ? { defectSummary } : {}) },
      });
      setSelected(null);
      setDefectSummary('');
      queue.reload(); rework.reload(); inspections.reload();
    } catch (err) { setError((err as Error).message); }
  }

  async function releaseFg(insp: any) {
    setError('');
    try {
      await api('/final-qc/releases', { method: 'POST', body: { inspectionId: insp.id, releasedQty: String(insp.accepted_qty) } });
      queue.reload(); releases.reload(); inspections.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Final QC, rework & release" />
      {error && <Alert>{error}</Alert>}
      {selected && (
        <Card title={`Inspect ${selected.number} (${selected.sku})`}>
          <form onSubmit={inspect} className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">Inspected qty *<input className="input" required value={inspectedQty} onChange={(e) => setInspectedQty(e.target.value)} /></label>
            <label className="text-sm font-medium">Accepted qty *<input className="input" required value={acceptedQty} onChange={(e) => setAcceptedQty(e.target.value)} /></label>
            <label className="text-sm font-medium">Rework qty<input className="input" value={reworkQty} onChange={(e) => setReworkQty(e.target.value)} /></label>
            <label className="text-sm font-medium">Rejected qty<input className="input" value={rejectedQty} onChange={(e) => setRejectedQty(e.target.value)} /></label>
            <label className="text-sm font-medium">Scrap qty<input className="input" value={scrapQty} onChange={(e) => setScrapQty(e.target.value)} /></label>
            <label className="text-sm font-medium">Defect / remarks<input className="input" value={defectSummary} onChange={(e) => setDefectSummary(e.target.value)} /></label>
            <div className="flex gap-2 sm:col-span-3">
              <button className="btn">Save final inspection</button>
              <button type="button" className="btn-secondary" onClick={() => setSelected(null)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}
      <Card title="Final QC queue">
        <Loaded state={queue}>
          {(rows) => (
            <DataTable caption="Final QC queue" rows={rows} empty="No work orders awaiting final QC." columns={[
              { label: 'WO #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/production/work-orders/${r.id}`}>{r.number}</Link> },
              { label: 'Product', value: (r) => r.sku },
              { label: 'Target', value: (r) => r.target_qty, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => can('final_qc:create') ? (
                <button type="button" className="link font-semibold" onClick={() => { setSelected(r); setInspectedQty(String(r.completed_qty || r.target_qty)); setAcceptedQty(String(r.completed_qty || r.target_qty)); setReworkQty('0'); setRejectedQty('0'); setScrapQty('0'); }}>Inspect</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Rework orders">
        <Loaded state={rework}>
          {(rows) => (
            <DataTable caption="Rework orders" rows={rows} empty="No rework orders." columns={[
              { label: 'RWK #', value: (r) => r.number },
              { label: 'WO #', value: (r) => r.work_order_number },
              { label: 'Qty', value: (r) => r.quantity, numeric: true },
              { label: 'Reason', value: (r) => r.reason },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'open' && can('production:edit') ? (
                <button type="button" className="link" onClick={() => api(`/final-qc/rework/${r.id}/complete`, { method: 'POST' }).then(() => { rework.reload(); queue.reload(); })}>Send back to QC</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Inspection history & release to finished goods">
        <Loaded state={inspections}>
          {(rows) => (
            <DataTable caption="Final inspections" rows={rows} empty="No final inspections yet." columns={[
              { label: 'QC #', value: (r) => r.number },
              { label: 'WO #', value: (r) => r.work_order_number },
              { label: 'Outcome', value: (r) => r.outcome, render: (r) => <Status value={r.outcome} /> },
              { label: 'Accepted', value: (r) => r.accepted_qty, numeric: true },
              { label: 'Rework', value: (r) => r.rework_qty, numeric: true },
              { label: 'Rejected', value: (r) => r.rejected_qty, numeric: true },
              { label: 'Action', value: () => '', render: (r) => can('qc_releases:approve') && Number(r.accepted_qty) > 0 ? (
                <button type="button" className="link font-semibold" onClick={() => releaseFg(r)}>Release to FG</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="QC releases (Finished Goods)">
        <Loaded state={releases}>
          {(rows) => (
            <DataTable caption="QC releases" rows={rows} empty="No releases yet." columns={[
              { label: 'Release #', value: (r) => r.number },
              { label: 'WO #', value: (r) => r.work_order_number },
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Qty', value: (r) => r.released_qty, numeric: true },
              { label: 'When', value: (r) => when(r.approved_at) },
              { label: 'Export', value: () => '', render: (r) => <a className="link" href={`/api/final-qc/releases/${r.id}/export?format=pdf`}>PDF</a> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
