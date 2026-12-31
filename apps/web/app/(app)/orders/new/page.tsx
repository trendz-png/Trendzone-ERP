'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { LinesEditor, toPayload, useLines } from '@/components/lines';
import { orderTermFields } from '@/components/order-fields';
import { Alert, Card, Inputs, PageHeader, formValues } from '@/components/ui';
import { api, money, useData } from '@/lib/api';

function NewOrder() {
  const params = useSearchParams();
  const router = useRouter();
  const quotationId = params.get('quotationId');
  const quotation = useData(quotationId ? `/quotations/${quotationId}` : null);
  const customers = useData<any[]>(quotationId ? null : '/customers');
  const products = useData<any[]>(quotationId ? null : '/masters/products');
  const lookups = useData('/masters/lookups');
  const [customerId, setCustomerId] = useState('');
  const [lines, setLines] = useLines();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // One key per opened form, so a double click or retry cannot create a second order.
  const [key] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const customer = customers.data?.find((c) => c.id === customerId);
  const priceList = lookups.data?.channels.find((c: any) => c.code === customer?.channel)?.price_list;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { customerId: _selected, ...values } = formValues(event.currentTarget);
    setBusy(true);
    try {
      const body = quotationId ? { ...values, quotationId } : { ...values, customerId, lines: toPayload(lines) };
      const order = await api('/sales-orders', { method: 'POST', body, headers: { 'idempotency-key': key } });
      router.push(`/orders/${order.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  if (quotationId && !quotation.data) return quotation.error ? <Alert>{quotation.error.message}</Alert> : <p role="status">Loading…</p>;
  const source = quotation.data as any;
  return (
    <>
      <PageHeader title="New sales order" />
      <Card>
        <form onSubmit={submit}>
          {error && <Alert>{error}</Alert>}
          {source ? (
            <Alert tone="info">
              Lines and prices come from <Link className="link" href={`/quotations/${source.id}`}>{source.number}</Link> for {source.customer.name}: {source.lines.length} line(s), total {money(source.total)}.
            </Alert>
          ) : (
            <label className="mb-3 block text-sm font-medium">Customer *
              <select className="input" name="customerId" required value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Select…</option>
                {customers.data?.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
              </select>
            </label>
          )}
          <Inputs fields={[
            ...orderTermFields({ delivery_address: source?.customer.shipping_address }),
            ...(source ? [] : [{ name: 'priceMode', label: 'Prices are', type: 'select' as const, required: true, defaultValue: 'exclusive', options: [{ value: 'exclusive', label: 'Tax exclusive' }, { value: 'inclusive', label: 'Tax inclusive' }] }]),
          ]} />
          {!source && <div className="mt-4"><LinesEditor lines={lines} onChange={setLines} products={products.data ?? []} priceList={priceList} /></div>}
          <button className="btn mt-4" disabled={busy}>{busy ? 'Saving…' : 'Save draft order'}</button>
          <p className="mt-2 text-xs text-slate-500">Attach the customer PO on the next screen, then submit for approval.</p>
        </form>
      </Card>
    </>
  );
}

export default function Page() {
  return <Suspense><NewOrder /></Suspense>;
}
