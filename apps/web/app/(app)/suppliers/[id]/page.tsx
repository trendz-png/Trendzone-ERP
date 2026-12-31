'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function SupplierDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/suppliers/${id}`);
  const products = useData<any[]>('/masters/products');
  const [error, setError] = useState('');

  async function act(path: string, body?: unknown) {
    setError('');
    try { await api(path, { method: 'POST', body }); state.reload(); } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const s = data.supplier ?? data;
        return (
          <>
            <PageHeader title={`${s.code} — ${s.name}`}>
              <Status value={s.approval_status} />
              {can('suppliers:approve') && s.approval_status !== 'approved' && (
                <button type="button" className="btn" onClick={() => act(`/suppliers/${id}/approve`)}>Approve supplier</button>
              )}
              {can('suppliers:approve') && s.approval_status !== 'blocked' && (
                <button type="button" className="btn-secondary" onClick={() => act(`/suppliers/${id}/block`, { remarks: 'Blocked from supplier page' })}>Block</button>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Profile">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-slate-500">GSTIN</dt><dd>{s.gstin ?? '—'}</dd></div>
                <div><dt className="text-slate-500">PAN</dt><dd>{s.pan ?? '—'}</dd></div>
                <div><dt className="text-slate-500">State</dt><dd>{s.state ?? '—'}</dd></div>
                <div><dt className="text-slate-500">Credit days</dt><dd>{s.credit_days}</dd></div>
                <div><dt className="text-slate-500">Lead time</dt><dd>{s.lead_time_days} days</dd></div>
                <div><dt className="text-slate-500">Payment terms</dt><dd>{s.payment_terms ?? '—'}</dd></div>
                <div><dt className="text-slate-500">Email</dt><dd>{s.email ?? '—'}</dd></div>
                <div><dt className="text-slate-500">Phone</dt><dd>{s.phone ?? '—'}</dd></div>
                <div><dt className="text-slate-500">Orders / on-time</dt><dd>{data.performance?.orders ?? 0} orders</dd></div>
              </dl>
            </Card>
            {can('suppliers:edit') && (
              <Disclosure label="Edit profile">
                <Form keep submit="Save supplier" fields={[
                  { name: 'name', label: 'Name', required: true, defaultValue: s.name },
                  { name: 'gstin', label: 'GSTIN', defaultValue: s.gstin },
                  { name: 'pan', label: 'PAN', defaultValue: s.pan },
                  { name: 'state', label: 'State', defaultValue: s.state },
                  { name: 'contact', label: 'Contact', defaultValue: s.contact },
                  { name: 'email', label: 'Email', type: 'email', defaultValue: s.email },
                  { name: 'phone', label: 'Phone', defaultValue: s.phone },
                  { name: 'creditDays', label: 'Credit days', type: 'number', defaultValue: s.credit_days },
                  { name: 'leadTimeDays', label: 'Lead time (days)', type: 'number', defaultValue: s.lead_time_days },
                  { name: 'paymentTerms', label: 'Payment terms', defaultValue: s.payment_terms },
                  { name: 'address', label: 'Address', type: 'textarea', defaultValue: s.address },
                  { name: 'notes', label: 'Notes', type: 'textarea', defaultValue: s.notes },
                ]} onSubmit={async (v) => {
                  await api(`/suppliers/${id}`, {
                    method: 'PATCH',
                    body: { ...v, ...(v.creditDays ? { creditDays: Number(v.creditDays) } : {}), ...(v.leadTimeDays ? { leadTimeDays: Number(v.leadTimeDays) } : {}) },
                  });
                  state.reload();
                }} />
              </Disclosure>
            )}
            <Card title="Contacts">
              <DataTable caption="Supplier contacts" rows={data.contacts ?? []} empty="No contacts added." columns={[
                { label: 'Name', value: (r: any) => r.name },
                { label: 'Designation', value: (r: any) => r.designation ?? '—' },
                { label: 'Phone', value: (r: any) => r.phone ?? '—' },
                { label: 'Email', value: (r: any) => r.email ?? '—' },
                { label: 'Action', value: () => '', render: (r: any) => can('suppliers:edit') ? (
                  <button type="button" className="link text-red-700" onClick={() => api(`/suppliers/${id}/contacts/${r.id}`, { method: 'DELETE' }).then(state.reload)}>Remove</button>
                ) : null },
              ]} />
              {can('suppliers:edit') && (
                <div className="mt-3 border-t pt-3">
                  <Form submit="Add contact" fields={[
                    { name: 'name', label: 'Name', required: true },
                    { name: 'designation', label: 'Designation' },
                    { name: 'phone', label: 'Phone' },
                    { name: 'email', label: 'Email', type: 'email' },
                  ]} onSubmit={async (v) => { await api(`/suppliers/${id}/contacts`, { method: 'POST', body: v }); state.reload(); }} />
                </div>
              )}
            </Card>
            <Card title="Material catalogue & rates">
              <DataTable caption="Supplier catalogue" rows={data.catalogue ?? []} empty="No catalogue items." columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Item', value: (r: any) => r.product_name },
                { label: 'Rate', value: (r: any) => r.rate, render: (r: any) => money(r.rate), numeric: true },
                { label: 'MOQ', value: (r: any) => r.min_order_qty, numeric: true },
                { label: 'Lead time', value: (r: any) => r.lead_time_days ?? '—', numeric: true },
                { label: 'Valid from', value: (r: any) => day(r.valid_from) },
              ]} />
              {can('suppliers:edit') && (
                <div className="mt-3 border-t pt-3">
                  <Form submit="Add catalogue rate" fields={[
                    { name: 'productId', label: 'Product', type: 'select', required: true, options: products.data?.map((p) => ({ value: p.id, label: `${p.sku} — ${p.name}` })) },
                    { name: 'rate', label: 'Rate', required: true },
                    { name: 'minOrderQty', label: 'Min order qty', defaultValue: '0' },
                    { name: 'leadTimeDays', label: 'Lead time (days)', type: 'number' },
                    { name: 'supplierSku', label: 'Supplier SKU' },
                    { name: 'qualityGrade', label: 'Quality grade' },
                  ]} onSubmit={async (v) => {
                    await api(`/suppliers/${id}/catalogue`, { method: 'POST', body: { ...v, ...(v.leadTimeDays ? { leadTimeDays: Number(v.leadTimeDays) } : {}) } });
                    state.reload();
                  }} />
                </div>
              )}
            </Card>
            <Card title="Recent purchase orders">
              <DataTable caption="Supplier purchase orders" rows={data.orders ?? []} empty="No purchase orders yet." columns={[
                { label: 'PO #', value: (r: any) => r.number, render: (r: any) => <Link className="link" href={`/purchasing/orders/${r.id}`}>{r.number}</Link> },
                { label: 'Date', value: (r: any) => day(r.created_at) },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
