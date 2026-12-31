'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { LinesEditor, toPayload, useLines } from '@/components/lines';
import { orderTermFields } from '@/components/order-fields';
import { Alert, Card, DataTable, Disclosure, Form, Inputs, Loaded, PageHeader, Status, formValues } from '@/components/ui';
import { api, day, money, useData, when, words } from '@/lib/api';

const ACTIONS = [['submit', 'Submit for approval'], ['approve', 'Approve'], ['reject', 'Reject'], ['cancel', 'Cancel order']];

function EditOrder({ order, onSaved }: { order: any; onSaved: () => void }) {
  const products = useData<any[]>('/masters/products');
  const lookups = useData('/masters/lookups');
  const [lines, setLines] = useLines(order.lines.map((l: any) => ({
    key: l.line_no, id: l.id, productId: l.product_id, quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct,
  })));
  const [error, setError] = useState('');
  const priceList = lookups.data?.channels.find((c: any) => c.code === order.channel)?.price_list;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await api(`/sales-orders/${order.id}`, { method: 'PUT', body: { ...formValues(event.currentTarget), version: order.version, priceMode: order.price_mode, lines: toPayload(lines) } });
      setError('');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <form onSubmit={save}>
      {error && <Alert>{error}</Alert>}
      {order.status === 'submitted' && <Alert tone="info">Saving returns this order to draft. It must be submitted and reviewed again.</Alert>}
      <Inputs fields={orderTermFields(order)} />
      <div className="mt-4"><LinesEditor lines={lines} onChange={setLines} products={products.data ?? []} priceList={priceList} /></div>
      <button className="btn mt-3">Save revision</button>
    </form>
  );
}

const lineColumns = (pending: boolean) => [
  { label: 'Line', value: (l: any) => l.line_no, numeric: true },
  { label: 'SKU', value: (l: any) => l.sku },
  { label: 'Description', value: (l: any) => l.description },
  { label: 'Ordered', value: (l: any) => l.quantity, numeric: true },
  ...(pending ? [{ label: 'Pending', value: (l: any) => l.pending_quantity, numeric: true }] : []),
  { label: 'Unit price', value: (l: any) => l.unit_price, render: (l: any) => money(l.unit_price), numeric: true },
  { label: 'Discount %', value: (l: any) => l.discount_pct, numeric: true },
  { label: 'Tax %', value: (l: any) => l.tax_rate, numeric: true },
  { label: 'Total', value: (l: any) => l.total_amount, render: (l: any) => money(l.total_amount), numeric: true },
];

export default function Order() {
  const { id } = useParams<{ id: string }>();
  const state = useData(`/sales-orders/${id}`);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function act(action: string, version: number) {
    setBusy(true);
    setError('');
    try {
      await api(`/sales-orders/${id}/${action}`, { method: 'POST', body: { version, remarks: remarks.trim() || undefined } });
      setRemarks('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      state.reload();
    }
  }
  const send = async (path: string, method: string, body?: unknown) => { await api(`/sales-orders/${id}${path}`, { method, body }); state.reload(); };
  const run = (request: Promise<unknown>) => request.then(() => setError(''), (e) => setError(e.message));

  return (
    <Loaded state={state}>
      {(o: any) => {
        // Actions the role can never perform are hidden; others explain why they are blocked.
        const relevant = ACTIONS.filter(([key]) => o.actions[key].reason !== 'You do not have permission');
        const reasons = relevant.filter(([key]) => !o.actions[key].allowed && !o.actions[key].reason.startsWith('Not available'));
        const decided = (stepNo: number) => o.approvals.find((a: any) => a.revision === o.revision && a.step_no === stepNo);
        const staff = o.staff.map((u: any) => ({ value: u.id, label: u.full_name }));
        return (
          <>
            <PageHeader title={o.number}>
              <Status value={o.status} />
              <button type="button" className="btn-secondary" onClick={() => window.print()}>Print preview</button>
              {o.canExport && (
                <>
                  <a className="btn-secondary" href={`/api/sales-orders/${id}/export?format=pdf`} download>Download PDF</a>
                  <a className="btn-secondary" href={`/api/sales-orders/${id}/export?format=xlsx`} download>Download Excel</a>
                </>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Next action">
              {relevant.some(([key]) => o.actions[key].allowed) && (
                <label className="mb-2 block text-sm font-medium">Remarks (required to reject or cancel)
                  <input className="input max-w-xl" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {relevant.filter(([key]) => !o.actions[key].reason?.startsWith('Not available')).map(([key, label]) => (
                  <button key={key} className={key === 'submit' || key === 'approve' ? 'btn' : 'btn-secondary'}
                    disabled={busy || !o.actions[key].allowed} onClick={() => act(key, o.version)}>{label}</button>
                ))}
              </div>
              <ul className="mt-2 text-sm text-amber-800">
                {reasons.map(([key, label]) => <li key={key}>{label} is blocked: {o.actions[key].reason}.</li>)}
              </ul>
              {o.approvalSteps.length > 0 && (
                <ol aria-label="Approval steps" className="mt-2 list-decimal pl-5 text-sm">
                  {o.approvalSteps.map((s: any) => {
                    const done = decided(s.stepNo);
                    return <li key={s.stepNo}>{s.name}: {done ? `${words(done.decision)} by ${done.actor}` : o.status === 'submitted' ? 'waiting' : 'not decided'}</li>;
                  })}
                </ol>
              )}
              {o.status === 'approved' && <p className="mt-2 text-sm text-slate-600">Approved. Stock availability and fulfilment arrive with the inventory phase; no stock has been reserved.</p>}
              {o.handoff && <p className="mt-1 text-sm text-slate-600">Fulfilment handoff: {words(o.handoff.status)}, {o.handoff.lines.length} line(s), recorded {when(o.handoff.created_at)}.</p>}
            </Card>

            <Card title="Order">
              <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ['Customer', <Link key="c" className="link" href={`/customers/${o.customer.id}`}>{o.customer.name}</Link>],
                  ['Channel', words(o.channel)],
                  ['Quotation', o.quotation ? <Link key="q" className="link" href={`/quotations/${o.quotation.id}`}>{o.quotation.number} (revision {o.quotation_revision})</Link> : '—'],
                  ['Customer PO', o.customer_po_number ? `${o.customer_po_number}${o.customer_po_date ? `, ${day(o.customer_po_date)}` : ''}` : '—'],
                  ['Promised delivery', day(o.due_date)],
                  ['Payment terms', o.payment_terms],
                  ['Delivery address', o.delivery_address],
                  ['Specifications', o.specifications ?? '—'],
                  ['Created by', o.creator_name],
                  ['Owner', o.owner_name],
                  ['Revision', o.revision],
                  ['Fulfilment', words(o.fulfilment_status)],
                  ['Delivery', words(o.delivery_status)],
                  ['Billing', words(o.billing_status)],
                  ['Financial', words(o.financial_status)],
                ].map(([term, value]) => <div key={term as string}><dt className="text-slate-500">{term}</dt><dd>{value}</dd></div>)}
              </dl>
            </Card>

            <Card title="Lines">
              <DataTable caption="Order lines" rows={o.lines} columns={lineColumns(true)} />
              <p className="mt-3 text-right text-sm">Net {money(o.subtotal)} · Tax {money(o.tax_total)} · <strong>Total {money(o.total)}</strong></p>
            </Card>

            {o.actions.edit.allowed && (
              <Disclosure label="Edit order"><EditOrder key={o.version} order={o} onSaved={state.reload} /></Disclosure>
            )}

            <Card title="Customer PO and documents">
              <ul className="mb-3 text-sm">
                {o.attachments.map((a: any) => (
                  <li key={a.id} className="py-1">
                    <a className="link" href={`/api/sales-orders/${id}/attachments/${a.id}`} target="_blank" rel="noopener">{a.filename}</a>
                    <span className="text-slate-500"> · {a.kind === 'customer_po' ? 'Customer PO' : 'Supporting document'} · {Math.ceil(a.size_bytes / 1024)} KB · {a.uploaded_by}, {when(a.uploaded_at)}</span>
                  </li>
                ))}
                {!o.attachments.length && <li className="text-slate-500">No documents attached.</li>}
              </ul>
              {o.actions.edit.reason !== 'You do not have permission' && o.status !== 'cancelled' && (
                <Form submit="Upload" fields={[
                  { name: 'kind', label: 'Document type', type: 'select', required: true, options: [{ value: 'customer_po', label: 'Customer PO' }, { value: 'supporting', label: 'Supporting document' }] },
                  { name: 'file', label: 'File (PDF, PNG or JPEG)', type: 'file', required: true },
                ]} onSubmit={async (_values, form) => { await send('/attachments', 'POST', new FormData(form)); }} />
              )}
            </Card>

            <Card title="Staff assignments">
              <ul className="mb-3 divide-y divide-slate-100 text-sm">
                {o.assignments.map((a: any) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><strong>{a.full_name}</strong> — {a.duty}</span>
                    {o.canManage && (
                      <button className="btn-secondary" onClick={() => run(send(`/assignments/${a.id}`, 'DELETE'))}>Remove<span className="sr-only"> {a.full_name}</span></button>
                    )}
                  </li>
                ))}
                {!o.assignments.length && <li className="py-1 text-slate-500">No staff assigned.</li>}
              </ul>
              {o.canManage && (
                <>
                  <Form submit="Assign" onSubmit={(v) => send('/assignments', 'POST', v)} fields={[
                    { name: 'userId', label: 'Staff member', type: 'select', required: true, options: staff },
                    { name: 'duty', label: 'Duty', required: true },
                  ]} />
                  <label className="mt-3 block text-sm font-medium">Order owner
                    <select className="input max-w-xs" value={o.owner_id} onChange={(e) => run(send('/owner', 'PATCH', { ownerId: e.target.value }))}>
                      {!o.staff.some((u: any) => u.id === o.owner_id) && <option value={o.owner_id}>{o.owner_name}</option>}
                      {staff.map((u: any) => <option key={u.value} value={u.value}>{u.label}</option>)}
                    </select>
                  </label>
                </>
              )}
            </Card>

            <Card title="Comments">
              <ul className="mb-3 text-sm">
                {o.comments.map((c: any) => <li key={c.id} className="mb-2"><p>{c.body}</p><p className="text-slate-500">{c.author}, {when(c.at)}</p></li>)}
                {!o.comments.length && <li className="text-slate-500">No comments.</li>}
              </ul>
              {o.canComment && <Form submit="Add comment" onSubmit={(v) => send('/comments', 'POST', v)} fields={[{ name: 'body', label: 'Comment', type: 'textarea', required: true }]} />}
            </Card>

            <Card title="Timeline">
              <ol className="border-l-2 border-teal/40 pl-4 text-sm">
                {o.events.map((e: any) => (
                  <li key={e.id} className="mb-3">
                    <p><strong>{e.stage}</strong> · {e.department}{e.customer_visible ? ' · customer-visible' : ''}</p>
                    <p className="text-slate-500">{e.actor}, {when(e.at)} · pending quantity {e.pending_quantity}</p>
                    {e.remarks && <p>{e.remarks}</p>}
                  </li>
                ))}
              </ol>
            </Card>

            {!!o.revisions.length && (
              <Disclosure label={`Submitted and replaced revisions (${o.revisions.length})`}>
                {o.revisions.map((r: any) => (
                  <section key={r.revision} className="mb-4">
                    <h3 className="mb-1 text-sm font-semibold">Revision {r.revision} · {money(r.snapshot.total)} · saved by {r.saved_by}, {when(r.saved_at)}</h3>
                    <DataTable caption={`Revision ${r.revision} lines`} rows={r.snapshot.lines} columns={lineColumns(false)} />
                  </section>
                ))}
              </Disclosure>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
