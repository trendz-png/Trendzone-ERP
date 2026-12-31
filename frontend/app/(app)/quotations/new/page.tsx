'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { LinesEditor, toPayload, useLines } from '@/components/lines';
import { Alert, Card, Inputs, PageHeader, formValues } from '@/components/ui';
import { api, useData } from '@/lib/api';

function NewQuotation() {
  const params = useSearchParams();
  const router = useRouter();
  const customers = useData<any[]>('/customers');
  const products = useData<any[]>('/masters/products');
  const lookups = useData('/masters/lookups');
  const [customerId, setCustomerId] = useState(params.get('customerId') ?? '');
  const [lines, setLines] = useLines();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const channel = customers.data?.find((c) => c.id === customerId)?.channel;
  const priceList = lookups.data?.channels.find((c: any) => c.code === channel)?.price_list;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { customerId: _selected, ...values } = formValues(event.currentTarget);
    setBusy(true);
    try {
      const quotation = await api('/quotations', { method: 'POST', body: { ...values, customerId, leadId: params.get('leadId') ?? undefined, lines: toPayload(lines) } });
      router.push(`/quotations/${quotation.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New quotation" />
      <Card>
        <form onSubmit={submit} className="space-y-5">
          {error && <Alert>{error}</Alert>}
          <label className="block">
            <span className="form-label">Customer *</span>
            <select className="input" name="customerId" required value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">Select…</option>
              {customers.data?.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
            </select>
          </label>
          <Inputs fields={[
            { name: 'validUntil', label: 'Valid until', type: 'date', required: true },
            { name: 'priceMode', label: 'Prices are', type: 'select', required: true, defaultValue: 'exclusive', options: [{ value: 'exclusive', label: 'Tax exclusive' }, { value: 'inclusive', label: 'Tax inclusive' }] },
            { name: 'terms', label: 'Terms', type: 'textarea' },
          ]} />
          <LinesEditor lines={lines} onChange={setLines} products={products.data ?? []} priceList={priceList} />
          <div className="pt-1">
            <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save quotation'}</button>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function Page() {
  return <Suspense><NewQuotation /></Suspense>;
}
