'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function RfqDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/purchasing/rfqs/${id}`);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [quoteSupplier, setQuoteSupplier] = useState('');
  const [quotePrices, setQuotePrices] = useState<Record<string, string>>({});

  async function act(path: string, body?: unknown, msg?: string) {
    setError('');
    setInfo('');
    try {
      await api(path, { method: 'POST', body });
      if (msg) setInfo(msg);
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const rfq = data.rfq ?? data;
        const lines: any[] = data.lines ?? [];
        const suppliers: any[] = data.suppliers ?? [];
        const quotes: any[] = data.quotes ?? [];
        return (
          <>
            <PageHeader title={rfq.number}>
              <Status value={rfq.status} />
              <a className="btn-secondary" href={`/api/purchasing/rfqs/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/purchasing/rfqs/${id}/export?format=xlsx`}>Excel</a>
              {can('rfqs:submit') && rfq.status === 'draft' && (
                <button type="button" className="btn" onClick={() => act(`/purchasing/rfqs/${id}/send`, {}, 'RFQ sent to invited suppliers.')}>Send RFQ</button>
              )}
              {can('rfqs:cancel') && ['draft', 'sent'].includes(rfq.status) && (
                <button type="button" className="btn-secondary" onClick={() => act(`/purchasing/rfqs/${id}/cancel`, { remarks: 'Cancelled from UI' })}>Cancel</button>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            {info && <Alert tone="info">{info}</Alert>}
            <Card title="Lines requested">
              <DataTable caption="RFQ lines" rows={lines} columns={[
                { label: 'Line', value: (r) => r.line_no, numeric: true },
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Item', value: (r) => r.product_name },
                { label: 'Qty', value: (r) => r.quantity, numeric: true },
              ]} />
            </Card>
            <Card title="Invited suppliers & quotes">
              <DataTable caption="RFQ suppliers" rows={suppliers} columns={[
                { label: 'Supplier', value: (r) => r.name },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
                { label: 'Invited', value: (r) => day(r.invited_at) },
              ]} />
              {can('rfqs:edit') && ['sent', 'partially_awarded'].includes(rfq.status) && (
                <div className="mt-3 border-t pt-3">
                  <Disclosure label="Record supplier quote">
                    <form onSubmit={async (e) => {
                      e.preventDefault();
                      setError('');
                      try {
                        await api(`/purchasing/rfqs/${id}/quotes/${quoteSupplier}`, {
                          method: 'PUT',
                          body: { lines: lines.map((l) => ({ rfqLineId: l.id, unitPrice: quotePrices[l.id] || '0' })) },
                        });
                        setQuoteSupplier('');
                        setQuotePrices({});
                        state.reload();
                      } catch (err) { setError((err as Error).message); }
                    }}>
                      <label className="mb-2 block text-sm font-medium">Supplier *
                        <select className="input max-w-sm" required value={quoteSupplier} onChange={(e) => setQuoteSupplier(e.target.value)}>
                          <option value="">Select…</option>
                          {suppliers.map((s) => <option key={s.supplier_id} value={s.supplier_id}>{s.name}</option>)}
                        </select>
                      </label>
                      {lines.map((l) => (
                        <div key={l.id} className="mb-2 flex items-center gap-3 text-sm">
                          <span className="w-48">{l.sku} ({l.quantity})</span>
                          <input className="input w-40" placeholder="Unit price" required value={quotePrices[l.id] ?? ''}
                            onChange={(e) => setQuotePrices({ ...quotePrices, [l.id]: e.target.value })} />
                        </div>
                      ))}
                      <button className="btn mt-2">Save quote</button>
                    </form>
                  </Disclosure>
                </div>
              )}
            </Card>
            {!!quotes.length && (
              <Card title="Quote comparison">
                <DataTable caption="Supplier quotes" rows={quotes} columns={[
                  { label: 'Supplier', value: (r) => r.supplier_name ?? r.supplier_id },
                  { label: 'Credit days', value: (r) => r.credit_days, numeric: true },
                  { label: 'Lead time', value: (r) => `${r.lead_time_days} d`, numeric: true },
                  { label: 'Freight', value: (r) => r.freight, render: (r) => money(r.freight), numeric: true },
                  { label: 'Valid until', value: (r) => day(r.valid_until) },
                ]} />
              </Card>
            )}
            {!!data.awards?.length && (
              <Card title="Awards">
                <DataTable caption="RFQ awards" rows={data.awards} columns={[
                  { label: 'SKU', value: (r: any) => r.sku },
                  { label: 'Supplier', value: (r: any) => r.supplier_name },
                  { label: 'Qty', value: (r: any) => r.quantity, numeric: true },
                  { label: 'Draft PO', value: (r: any) => r.po_number ?? '—', render: (r: any) => r.po_id ? <Link className="link" href={`/purchasing/orders/${r.po_id}`}>{r.po_number}</Link> : '—' },
                ]} />
              </Card>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
