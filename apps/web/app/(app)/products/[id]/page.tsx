'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { productFields, saveProduct } from '@/components/product-fields';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, yesNo } from '@/components/ui';
import { api, money, useData, when } from '@/lib/api';

export default function Product() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData(`/masters/products/${id}`);
  const taxes = useData<any[]>('/masters/tax-categories');
  const suppliers = useData<any[]>('/masters/suppliers');
  const lookups = useData('/masters/lookups');
  const [error, setError] = useState('');

  return (
    <Loaded state={state}>
      {(p: any) => (
        <>
          <PageHeader title={`${p.sku} · ${p.name}`} />
          {error && <Alert>{error}</Alert>}
          <Card title="Prices">
            <p className="text-sm">Retail {money(p.retail_price)} · Wholesale {money(p.wholesale_price)} · Dealer {money(p.dealer_price)} · {p.is_active ? 'Active' : 'Inactive'}</p>
          </Card>
          {can('masters:edit') && taxes.data && suppliers.data && lookups.data && (
            <Disclosure label="Edit product">
              <Form keep submit="Save product" onSubmit={async (v) => { await saveProduct(`/masters/products/${id}`, 'PATCH', v); state.reload(); }} fields={[
                ...productFields(p, taxes.data, lookups.data.units, suppliers.data),
                { name: 'isActive', label: 'Status', type: 'select', required: true, defaultValue: String(p.is_active), options: yesNo },
              ]}>
                <p className="mt-2 text-xs text-slate-500">Saved quotations and orders keep the prices and tax rates they were issued with.</p>
              </Form>
            </Disclosure>
          )}

          <Card title="Images and documents">
            <ul className="mb-3 text-sm">
              {p.media.map((m: any) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2 py-1">
                  <a className="link" href={`/api/masters/products/${id}/media/${m.id}`} target="_blank" rel="noopener">{m.filename}</a>
                  <span className="text-slate-500">{Math.ceil(m.size_bytes / 1024)} KB · {when(m.uploaded_at)}</span>
                  {can('masters:delete') && (
                    <button type="button" className="btn-secondary" onClick={() => api(`/masters/products/${id}/media/${m.id}`, { method: 'DELETE' }).then(() => { setError(''); state.reload(); }, (e) => setError(e.message))}>
                      Remove<span className="sr-only"> {m.filename}</span>
                    </button>
                  )}
                </li>
              ))}
              {!p.media.length && <li className="text-slate-500">No files.</li>}
            </ul>
            {can('masters:edit') && (
              <Form submit="Upload" fields={[{ name: 'file', label: 'File (PDF, PNG or JPEG)', type: 'file', required: true }]}
                onSubmit={async (_values, form) => { await api(`/masters/products/${id}/media`, { method: 'POST', body: new FormData(form) }); state.reload(); }} />
            )}
          </Card>

          {!!p.variants.length && (
            <Card title={`Other variants in ${p.variant_group}`}>
              <ul className="text-sm">
                {p.variants.map((v: any) => <li key={v.id}><Link className="link" href={`/products/${v.id}`}>{v.sku}</Link> {v.name} {[v.size, v.colour].filter(Boolean).join(' / ')}</li>)}
              </ul>
            </Card>
          )}

          <Card title="Earlier prices">
            <DataTable caption="Price history" rows={p.priceHistory} empty="Prices and tax category have not changed." columns={[
              { label: 'Replaced on', value: (r: any) => r.changed_at, render: (r) => when(r.changed_at) },
              { label: 'Retail', value: (r) => r.retail_price, render: (r) => money(r.retail_price), numeric: true },
              { label: 'Wholesale', value: (r) => r.wholesale_price, render: (r) => money(r.wholesale_price), numeric: true },
              { label: 'Dealer', value: (r) => r.dealer_price, render: (r) => money(r.dealer_price), numeric: true },
              { label: 'Tax category', value: (r) => r.tax_code },
            ]} />
          </Card>
        </>
      )}
    </Loaded>
  );
}
