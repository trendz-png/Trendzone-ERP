'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData, when } from '@/lib/api';

export default function SupplierInvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const state = useData<any>(`/supplier-invoices/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');

  async function act(action: string, inv: any) {
    setError('');
    try {
      await api(`/supplier-invoices/${id}/${action}`, { method: 'POST', body: { version: inv.version, ...(remarks ? { remarks } : {}) } });
      setRemarks('');
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const inv = data.invoice;
        const a = data.actions ?? {};
        const issues: any[] = inv.match_issues ?? [];
        return (
          <>
            <PageHeader title={`${inv.number} (${inv.supplier_invoice_no})`}>
              <Status value={inv.status} />
              <Link className="btn-secondary" href={`/purchasing/orders/${inv.purchase_order_id}`}>Open PO</Link>
              <a className="btn-secondary" href={`/api/supplier-invoices/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/supplier-invoices/${id}/export?format=xlsx`}>Excel</a>
              {a.submit && <button type="button" className="btn" onClick={() => act('submit', inv)}>Run 3-way match</button>}
              {a.authorize && <button type="button" className="btn" onClick={() => act('authorize', inv)}>Authorize</button>}
              {a.reject && <button type="button" className="btn-secondary" onClick={() => act('reject', inv)}>Reject</button>}
              {a.cancel && <button type="button" className="btn-secondary" onClick={() => act('cancel', inv)}>Cancel</button>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            {!!issues.length && (
              <Alert>
                <strong>Match exceptions ({issues.length}):</strong>
                <ul className="mt-1 list-disc pl-5">
                  {issues.map((i, idx) => <li key={idx}>{i.message}</li>)}
                </ul>
              </Alert>
            )}
            {(a.authorize || a.reject || a.cancel) && (
              <Card>
                <label className="text-sm font-medium">Remarks (required for exceptions, reject, or cancel)
                  <input className="input max-w-lg" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </label>
              </Card>
            )}
            <Card title="Summary">
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Supplier</dt><dd>{data.supplier?.name}</dd></div>
                <div><dt className="text-slate-500">Invoice / due</dt><dd>{day(inv.invoice_date)} / {day(inv.due_date)}</dd></div>
                <div><dt className="text-slate-500">Calculated total</dt><dd>{money(inv.total)}</dd></div>
                <div><dt className="text-slate-500">Billed total</dt><dd className="font-bold">{money(inv.billed_total)}</dd></div>
              </dl>
            </Card>
            <Card title="Three-way match lines">
              <DataTable caption="Invoice lines" rows={data.lines ?? []} columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'PO qty', value: (r: any) => r.po_qty, numeric: true },
                { label: 'Accepted', value: (r: any) => r.accepted_qty, numeric: true },
                { label: 'Invoiced', value: (r: any) => r.quantity, numeric: true },
                { label: 'PO price', value: (r: any) => r.po_price, render: (r: any) => money(r.po_price), numeric: true },
                { label: 'Inv price', value: (r: any) => r.unit_price, render: (r: any) => money(r.unit_price), numeric: true },
                { label: 'Total', value: (r: any) => r.total_amount, render: (r: any) => money(r.total_amount), numeric: true },
              ]} />
            </Card>
            <Card title="Timeline">
              <DataTable caption="Invoice timeline" rows={data.events ?? []} empty="No events yet." columns={[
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
