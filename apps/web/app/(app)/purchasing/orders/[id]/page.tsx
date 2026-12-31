'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData, when } from '@/lib/api';

export default function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const state = useData<any>(`/purchase-orders/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function act(action: string, po: any) {
    setError('');
    try {
      await api(`/purchase-orders/${id}/${action}`, { method: 'POST', body: { version: po.version, ...(remarks ? { remarks } : {}) } });
      setRemarks('');
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const po = data.order ?? data;
        const a = data.actions ?? {};
        return (
          <>
            <PageHeader title={`${po.number} (rev ${po.revision})`}>
              <Status value={po.status} />
              <a className="btn-secondary" href={`/api/purchase-orders/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/purchase-orders/${id}/export?format=xlsx`}>Excel</a>
              {a.submit && <button type="button" className="btn" onClick={() => act('submit', po)}>Submit</button>}
              {a.approve && <button type="button" className="btn" onClick={() => act('approve', po)}>Approve</button>}
              {a.reject && <button type="button" className="btn-secondary" onClick={() => act('reject', po)}>Reject</button>}
              {a.issue && <button type="button" className="btn" onClick={() => act('issue', po)}>Issue to supplier</button>}
              {a.close && <button type="button" className="btn-secondary" onClick={() => act('close', po)}>Close</button>}
              {a.cancel && <button type="button" className="btn-secondary" onClick={() => act('cancel', po)}>Cancel</button>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            {(a.approve || a.reject || a.cancel) && (
              <Card>
                <label className="text-sm font-medium">Remarks (required for reject/cancel)
                  <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </label>
              </Card>
            )}
            <Card title="Summary">
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Supplier</dt><dd><Link className="link" href={`/suppliers/${po.supplier_id}`}>{po.supplier_name}</Link></dd></div>
                <div><dt className="text-slate-500">Source</dt><dd>{po.source}</dd></div>
                <div><dt className="text-slate-500">Subtotal / tax</dt><dd>{money(po.subtotal)} / {money(po.tax_total)}</dd></div>
                <div><dt className="text-slate-500">Total</dt><dd className="font-bold">{money(po.total)}</dd></div>
              </dl>
            </Card>
            <Card title="Order lines">
              <DataTable caption="PO lines" rows={data.lines ?? []} columns={[
                { label: 'Line', value: (r: any) => r.line_no, numeric: true },
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Ordered', value: (r: any) => r.quantity, numeric: true },
                { label: 'Received', value: (r: any) => r.received_qty, numeric: true },
                { label: 'Accepted', value: (r: any) => r.accepted_qty, numeric: true },
                { label: 'Rejected', value: (r: any) => r.rejected_qty, numeric: true },
                { label: 'Price', value: (r: any) => r.unit_price, render: (r: any) => money(r.unit_price), numeric: true },
                { label: 'Total', value: (r: any) => r.total_amount, render: (r: any) => money(r.total_amount), numeric: true },
              ]} />
            </Card>
            {!!data.receipts?.length && (
              <Card title="Goods receipts">
                <DataTable caption="PO receipts" rows={data.receipts} columns={[
                  { label: 'GRN #', value: (r: any) => r.number, render: (r: any) => <Link className="link" href={`/purchasing/receipts/${r.id}`}>{r.number}</Link> },
                  { label: 'Received on', value: (r: any) => day(r.received_on) },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
            )}
            {!!data.invoices?.length && (
              <Card title="Supplier invoices">
                <DataTable caption="PO invoices" rows={data.invoices} columns={[
                  { label: 'Invoice #', value: (r: any) => r.number, render: (r: any) => <Link className="link" href={`/purchasing/invoices/${r.id}`}>{r.number}</Link> },
                  { label: 'Supplier inv #', value: (r: any) => r.supplier_invoice_no },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                  { label: 'Billed', value: (r: any) => r.billed_total, render: (r: any) => money(r.billed_total), numeric: true },
                ]} />
              </Card>
            )}
            <Card title="Timeline">
              <DataTable caption="PO timeline" rows={data.events ?? []} empty="No events yet." columns={[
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
