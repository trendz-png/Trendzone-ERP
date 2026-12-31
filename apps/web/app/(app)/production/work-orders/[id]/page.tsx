'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, money, useData, when } from '@/lib/api';

export default function WorkOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const state = useData<any>(`/work-orders/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function act(path: string, method = 'POST', body?: unknown) {
    setError('');
    try { await api(path, { method, body }); setRemarks(''); state.reload(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(wo) => {
        const a = wo.actions ?? {};
        return (
          <>
            <PageHeader title={`${wo.number} — ${wo.product?.sku ?? ''}`}>
              <Status value={wo.status} />
              <a className="btn-secondary" href={`/api/work-orders/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/work-orders/${id}/export?format=xlsx`}>Excel</a>
              {a.submit && <button type="button" className="btn" onClick={() => act(`/work-orders/${id}/submit`, 'POST', { version: wo.version, remarks })}>Submit</button>}
              {a.approve && <button type="button" className="btn" onClick={() => act(`/work-orders/${id}/approve`, 'POST', { version: wo.version, remarks })}>Approve</button>}
              {a.reject && <button type="button" className="btn-secondary" onClick={() => act(`/work-orders/${id}/reject`, 'POST', { version: wo.version, remarks })}>Reject</button>}
              {a.issue && <button type="button" className="btn-secondary" onClick={() => act(`/work-orders/${id}/reserve-materials`, 'POST')}>Reserve materials</button>}
              {a.issue && ['in_progress', 'material_ready', 'approved', 'rework'].includes(wo.status) && (
                <button type="button" className="btn" onClick={() => act(`/work-orders/${id}/send-to-qc`, 'POST', { remarks })}>Send to Final QC</button>
              )}
              {a.cancel && <button type="button" className="btn-secondary" onClick={() => act(`/work-orders/${id}/cancel`, 'POST', { version: wo.version, remarks })}>Cancel</button>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Summary">
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Product / BOM</dt><dd>{wo.product?.name} (v{wo.bom_version})</dd></div>
                <div><dt className="text-slate-500">Target / Accepted / Released</dt><dd>{wo.target_qty} / {wo.accepted_qty} / {wo.released_qty}</dd></div>
                <div><dt className="text-slate-500">Material / Labour / Overhead</dt><dd>{money(wo.material_cost_total)} / {money(wo.labour_cost_total)} / {money(wo.overhead_cost_total)}</dd></div>
                <div><dt className="text-slate-500">Sales order</dt><dd>{wo.salesOrder ? <Link className="link" href={`/orders/${wo.salesOrder.id}`}>{wo.salesOrder.number}</Link> : 'Replenishment'}</dd></div>
              </dl>
              <label className="mt-3 block text-sm font-medium">Remarks
                <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </label>
            </Card>
            <Card title="Materials & consumption">
              <DataTable caption="Work order materials" rows={wo.materials ?? []} columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Required', value: (r: any) => r.required_qty, numeric: true },
                { label: 'Reserved', value: (r: any) => r.reserved_qty, numeric: true },
                { label: 'Issued', value: (r: any) => r.issued_qty, numeric: true },
                { label: 'Returned', value: (r: any) => r.returned_qty, numeric: true },
                { label: 'Wastage', value: (r: any) => r.wastage_qty, numeric: true },
                { label: 'Actions', value: () => '', render: (r: any) => a.issue ? (
                  <div className="flex gap-2">
                    <button type="button" className="link" onClick={() => act(`/work-orders/${id}/issue-material`, 'POST', { componentId: r.component_id, quantity: String(Math.max(1, Number(r.required_qty) - Number(r.issued_qty))) })}>Issue remaining</button>
                  </div>
                ) : null },
              ]} />
            </Card>
            <Card title="Production stages">
              <DataTable caption="Production stages" rows={wo.stages ?? []} columns={[
                { label: '#', value: (r: any) => r.sequence_no, numeric: true },
                { label: 'Stage', value: (r: any) => r.stage_name },
                { label: 'Department', value: (r: any) => r.department ?? '—' },
                { label: 'Assigned', value: (r: any) => r.assigned_name ?? '—' },
                { label: 'Output', value: (r: any) => r.output_qty, numeric: true },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                { label: 'Action', value: () => '', render: (r: any) => a.issue && r.status !== 'completed' ? (
                  <div className="flex gap-2">
                    {r.status === 'pending' && <button type="button" className="link" onClick={() => act(`/work-orders/${id}/stages/${r.id}`, 'PATCH', { status: 'in_progress' })}>Start</button>}
                    <button type="button" className="link font-semibold" onClick={() => act(`/work-orders/${id}/stages/${r.id}`, 'PATCH', { status: 'completed', outputQty: String(r.target_qty || wo.target_qty) })}>Complete</button>
                  </div>
                ) : null },
              ]} />
            </Card>
            {!!wo.inspections?.length && (
              <Card title="Final QC inspections">
                <DataTable caption="Final inspections" rows={wo.inspections} columns={[
                  { label: 'QC #', value: (r: any) => r.number },
                  { label: 'Outcome', value: (r: any) => r.outcome, render: (r: any) => <Status value={r.outcome} /> },
                  { label: 'Accepted', value: (r: any) => r.accepted_qty, numeric: true },
                  { label: 'Rework', value: (r: any) => r.rework_qty, numeric: true },
                  { label: 'Rejected', value: (r: any) => r.rejected_qty, numeric: true },
                  { label: 'When', value: (r: any) => when(r.inspected_at) },
                ]} />
              </Card>
            )}
            <Card title="Timeline">
              <DataTable caption="Work order timeline" rows={wo.events ?? []} empty="No events yet." columns={[
                { label: 'When', value: (r: any) => when(r.at) },
                { label: 'Stage', value: (r: any) => r.stage, render: (r: any) => <Status value={r.stage} /> },
                { label: 'By', value: (r: any) => r.actor_name ?? 'System' },
                { label: 'Remarks', value: (r: any) => r.remarks ?? '—' },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
