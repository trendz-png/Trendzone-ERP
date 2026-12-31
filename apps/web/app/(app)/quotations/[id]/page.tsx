'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { LinesEditor, toPayload, useLines } from '@/components/lines';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Inputs, Loaded, PageHeader, Status, formValues } from '@/components/ui';
import { api, day, money, useData, when } from '@/lib/api';

function EditQuotation({ quotation: q, onSaved }: { quotation: any; onSaved: () => void }) {
  const products = useData<any[]>('/masters/products');
  const lookups = useData('/masters/lookups');
  const customers = useData<any[]>('/customers');
  const [lines, setLines] = useLines(q.lines.map((l: any) => ({
    key: l.line_no, id: l.id, productId: l.product_id, quantity: l.quantity, unitPrice: l.unit_price, discountPct: l.discount_pct,
  })));
  const [error, setError] = useState('');
  const channel = customers.data?.find((c) => c.id === q.customer_id)?.channel;
  const priceList = lookups.data?.channels.find((c: any) => c.code === channel)?.price_list;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await api(`/quotations/${q.id}`, { method: 'PUT', body: { ...formValues(event.currentTarget), revision: q.revision, lines: toPayload(lines) } });
      setError('');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <form onSubmit={save}>
      {error && <Alert>{error}</Alert>}
      <Inputs fields={[
        { name: 'validUntil', label: 'Valid until', type: 'date', required: true, defaultValue: q.valid_until },
        { name: 'priceMode', label: 'Prices are', type: 'select', required: true, defaultValue: q.price_mode, options: [{ value: 'exclusive', label: 'Tax exclusive' }, { value: 'inclusive', label: 'Tax inclusive' }] },
        { name: 'terms', label: 'Terms', type: 'textarea', defaultValue: q.terms },
      ]} />
      <div className="mt-4"><LinesEditor lines={lines} onChange={setLines} products={products.data ?? []} priceList={priceList} /></div>
      <p className="mt-2 text-xs text-slate-500">Saving creates a new revision in draft. The current one is kept.</p>
      <button className="btn mt-3">Save revision</button>
    </form>
  );
}

const lineColumns = [
  { label: 'SKU', value: (l: any) => l.sku },
  { label: 'Description', value: (l: any) => l.description },
  { label: 'Quantity', value: (l: any) => l.quantity, numeric: true },
  { label: 'Unit price', value: (l: any) => l.unit_price, render: (l: any) => money(l.unit_price), numeric: true },
  { label: 'Discount %', value: (l: any) => l.discount_pct, numeric: true },
  { label: 'Tax %', value: (l: any) => l.tax_rate, numeric: true },
  { label: 'Total', value: (l: any) => l.total_amount, render: (l: any) => money(l.total_amount), numeric: true },
];

export default function Quotation() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData(`/quotations/${id}`);
  const [error, setError] = useState('');
  const mark = (status: string) => api(`/quotations/${id}/status`, { method: 'POST', body: { status } })
    .then(() => { setError(''); state.reload(); }, (e) => setError(e.message));

  return (
    <Loaded state={state}>
      {(q: any) => (
        <>
          <PageHeader title={q.number}>
            <Status value={q.status} />
            {q.canEdit && q.status === 'draft' && <button className="btn" onClick={() => mark('sent')}>Mark as sent</button>}
            {q.canEdit && q.status === 'sent' && (
              <>
                <button className="btn" onClick={() => mark('accepted')}>Customer accepted</button>
                <button className="btn-secondary" onClick={() => mark('rejected')}>Customer rejected</button>
              </>
            )}
            {q.status === 'accepted' && can('sales_orders:create') && <Link className="btn" href={`/orders/new?quotationId=${q.id}`}>Create sales order</Link>}
            {q.order && <Link className="btn-secondary" href={`/orders/${q.order.id}`}>Open {q.order.number}</Link>}
            <button type="button" className="btn-secondary" onClick={() => window.print()}>Print preview</button>
            {q.canExport && (
              <>
                <a className="btn-secondary" href={`/api/quotations/${id}/export?format=pdf`} download>Download PDF</a>
                <a className="btn-secondary" href={`/api/quotations/${id}/export?format=xlsx`} download>Download Excel</a>
              </>
            )}
          </PageHeader>
          {error && <Alert>{error}</Alert>}
          <Card>
            <p className="text-sm"><Link className="link" href={`/customers/${q.customer.id}`}>{q.customer.name}</Link> · revision {q.revision} · valid until {day(q.valid_until)} · prices tax {q.price_mode}</p>
            {q.customer.gstin && <p className="text-sm">GSTIN {q.customer.gstin}</p>}
            {q.terms && <p className="mt-2 text-sm">{q.terms}</p>}
          </Card>
          <Card title="Lines">
            <DataTable caption="Quotation lines" rows={q.lines} columns={lineColumns} />
            <p className="mt-3 text-right text-sm">Net {money(q.subtotal)} · Tax {money(q.tax_total)} · <strong>Total {money(q.total)}</strong></p>
          </Card>
          {q.canRevise && (
            <Disclosure label="Edit quotation"><EditQuotation key={q.revision} quotation={q} onSaved={state.reload} /></Disclosure>
          )}
          {!!q.revisions.length && (
            <Disclosure label={`Earlier revisions (${q.revisions.length})`}>
              {q.revisions.map((r: any) => (
                <section key={r.revision} className="mb-4">
                  <h3 className="mb-1 text-sm font-semibold">Revision {r.revision} · {money(r.snapshot.total)} · replaced by {r.saved_by}, {when(r.saved_at)}</h3>
                  <DataTable caption={`Revision ${r.revision} lines`} rows={r.snapshot.lines} columns={lineColumns} />
                </section>
              ))}
            </Disclosure>
          )}
        </>
      )}
    </Loaded>
  );
}
