'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan, useMe } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Field, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData, when, words } from '@/lib/api';

export default function Customer() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const can = useCan();
  const state = useData(`/customers/${id}`);
  const lookups = useData('/masters/lookups');
  const [error, setError] = useState('');
  const send = async (path: string, method: string, body?: unknown) => { await api(`/customers/${id}${path}`, { method, body }); state.reload(); };
  const run = (request: Promise<unknown>) => request.then(() => setError(''), (e) => setError(e.message));

  return (
    <Loaded state={state}>
      {(c: any) => {
        const manager = me.permissions['customers:edit'] !== 'own';
        const fields: Field[] = [
          { name: 'name', label: 'Customer name', required: true, defaultValue: c.name },
          { name: 'channel', label: 'Channel', type: 'select', required: true, defaultValue: c.channel, options: lookups.data?.channels.map((x: any) => ({ value: x.code, label: x.name })) },
          { name: 'gstin', label: 'GSTIN', defaultValue: c.gstin },
          { name: 'contactPerson', label: 'Contact person', defaultValue: c.contact_person },
          { name: 'phone', label: 'Phone', defaultValue: c.phone },
          { name: 'email', label: 'Email', type: 'email', defaultValue: c.email },
          ...(manager ? [
            { name: 'ownerId', label: 'Owner', type: 'select' as const, required: true, defaultValue: c.owner_id, options: c.assignees.map((u: any) => ({ value: u.id, label: u.full_name })) },
            { name: 'creditLimit', label: 'Credit limit (INR)', defaultValue: c.credit_limit },
            { name: 'creditDays', label: 'Credit days', type: 'number' as const, defaultValue: c.credit_days },
          ] : []),
          { name: 'billingAddress', label: 'Billing address', type: 'textarea', defaultValue: c.billing_address },
          { name: 'shippingAddress', label: 'Shipping address', type: 'textarea', defaultValue: c.shipping_address },
        ];
        const save = async (values: Record<string, string>) => {
          // Fields left empty are cleared; unchanged ownership and credit terms are not resubmitted.
          const body: Record<string, unknown> = {};
          for (const field of fields) body[field.name] = values[field.name] ?? null;
          if (body.ownerId === c.owner_id || body.ownerId === null) delete body.ownerId;
          if (manager) {
            body.creditDays = values.creditDays ? Number(values.creditDays) : null;
            if ((values.creditLimit ?? null) === c.credit_limit) delete body.creditLimit;
            if (body.creditDays === c.credit_days) delete body.creditDays;
          }
          await send('', 'PATCH', body);
        };
        const history = (title: string, rows: any[], path: string) => (
          <Card title={title}>
            <DataTable caption={title} rows={rows} columns={[
              { label: 'Number', value: (r: any) => r.number, render: (r) => <Link className="link" href={`${path}/${r.id}`}>{r.number}</Link> },
              { label: 'Date', value: (r) => r.created_at, render: (r) => day(r.created_at) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
            ]} />
          </Card>
        );
        const remove = (kind: string, item: any, label: string) => c.canDelete && (
          <button className="btn-secondary" onClick={() => window.confirm(`Remove ${label}?`) && run(send(`/${kind}/${item.id}`, 'DELETE'))}>
            Remove<span className="sr-only"> {label}</span>
          </button>
        );
        return (
          <>
            <PageHeader title={`${c.code} · ${c.name}`}>
              {can('quotations:create') && <Link className="btn" href={`/quotations/new?customerId=${c.id}`}>New quotation</Link>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Profile">
              <dl className="grid gap-2 text-sm sm:grid-cols-3">
                {[['Channel', words(c.channel)], ['GSTIN', c.gstin], ['Contact', c.contact_person], ['Phone', c.phone], ['Email', c.email],
                  ['Credit limit', money(c.credit_limit)], ['Credit days', c.credit_days], ['Billing address', c.billing_address], ['Shipping address', c.shipping_address]]
                  .map(([term, value]) => <div key={term}><dt className="text-slate-500">{term}</dt><dd>{value ?? '—'}</dd></div>)}
              </dl>
            </Card>
            {c.canEdit && lookups.data && (
              <Disclosure label="Edit profile">
                <Form keep fields={fields} submit="Save changes" onSubmit={save} />
              </Disclosure>
            )}

            <Card title="Contacts">
              <ul className="divide-y divide-slate-100 text-sm">
                {c.contacts.map((x: any) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><strong>{x.name}</strong> {[x.designation, x.phone, x.email].filter(Boolean).join(' · ')}</span>
                    {remove('contacts', x, x.name)}
                  </li>
                ))}
                {!c.contacts.length && <li className="py-2 text-slate-500">No additional contacts.</li>}
              </ul>
              {c.canEdit && (
                <div className="mt-3">
                  <Form submit="Add contact" onSubmit={(v) => send('/contacts', 'POST', v)} fields={[
                    { name: 'name', label: 'Contact name', required: true }, { name: 'designation', label: 'Designation' },
                    { name: 'phone', label: 'Contact phone' }, { name: 'email', label: 'Contact email', type: 'email' },
                  ]} />
                </div>
              )}
            </Card>

            <Card title="Addresses">
              <ul className="divide-y divide-slate-100 text-sm">
                {c.addresses.map((x: any) => (
                  <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><strong>{x.label}</strong> ({x.kind}) — {x.address}{x.gstin ? ` · GSTIN ${x.gstin}` : ''}</span>
                    {remove('addresses', x, x.label)}
                  </li>
                ))}
                {!c.addresses.length && <li className="py-2 text-slate-500">No additional addresses.</li>}
              </ul>
              {c.canEdit && (
                <div className="mt-3">
                  <Form submit="Add address" onSubmit={(v) => send('/addresses', 'POST', v)} fields={[
                    { name: 'kind', label: 'Address type', type: 'select', required: true, options: [{ value: 'billing', label: 'Billing' }, { value: 'shipping', label: 'Shipping' }] },
                    { name: 'label', label: 'Label', required: true }, { name: 'gstin', label: 'GSTIN for this address' },
                    { name: 'address', label: 'Address', type: 'textarea', required: true },
                  ]} />
                </div>
              )}
            </Card>

            <Card title="Communication and follow-ups">
              {c.canEdit && (
                <Form submit="Add activity" onSubmit={(v) => send('/activities', 'POST', v)} fields={[
                  { name: 'kind', label: 'Type', type: 'select', required: true, options: ['note', 'call', 'email', 'meeting', 'follow_up'].map((k) => ({ value: k, label: words(k) })) },
                  { name: 'dueOn', label: 'Due date (follow-ups)', type: 'date' },
                  { name: 'body', label: 'Details', type: 'textarea', required: true },
                ]} />
              )}
              <ul className="mt-4 divide-y divide-slate-100 text-sm">
                {c.activities.map((a: any) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span><strong>{words(a.kind)}</strong> — {a.body}<br />
                      <span className="text-slate-500">{a.author}, {when(a.created_at)}{a.source === 'lead' ? ' · from the enquiry' : ''}{a.due_on ? ` · due ${day(a.due_on)}` : ''}{a.done_at ? ' · done' : ''}</span></span>
                    {a.kind === 'follow_up' && !a.done_at && a.source === 'customer' && c.canEdit && (
                      <button className="btn-secondary" onClick={() => run(send(`/activities/${a.id}/done`, 'POST'))}>Mark done</button>
                    )}
                  </li>
                ))}
                {!c.activities.length && <li className="py-2 text-slate-500">No activity yet.</li>}
              </ul>
            </Card>

            {history('Quotations', c.quotations, '/quotations')}
            {history('Sales orders', c.orders, '/orders')}
            <Card title="Payment history"><p className="text-sm text-slate-500">Receipts arrive with the finance phase. No payment data exists yet.</p></Card>
          </>
        );
      }}
    </Loaded>
  );
}
