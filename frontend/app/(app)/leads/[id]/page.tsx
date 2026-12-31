'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan, useMe } from '@/components/shell';
import { Alert, Card, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData, when, words } from '@/lib/api';

export default function Lead() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const me = useMe();
  const state = useData(`/leads/${id}`);
  const [error, setError] = useState('');
  const run = (request: Promise<unknown>) => request.then(() => { setError(''); state.reload(); }, (e) => setError(e.message));

  return (
    <Loaded state={state}>
      {(lead: any) => (
        <>
          <PageHeader title={`${lead.number} · ${lead.name}`}>
            <Status value={lead.status} />
            {!lead.customer_id && can('customers:create') && can('leads:edit') && (
              <button className="btn" onClick={() => run(api(`/leads/${id}/convert`, { method: 'POST' }))}>Convert to customer</button>
            )}
            {lead.customer_id && can('quotations:create') && (
              <Link className="btn" href={`/quotations/new?customerId=${lead.customer_id}&leadId=${lead.id}`}>Create quotation</Link>
            )}
          </PageHeader>
          {error && <Alert>{error}</Alert>}
          <Card title="Enquiry">
            <p className="text-sm">{lead.requirement ?? 'No requirement recorded.'}</p>
            <p className="mt-2 text-sm text-slate-500">{[lead.contact_person, lead.phone, lead.email].filter(Boolean).join(' · ')}</p>
            {lead.customer_id && <p className="mt-2 text-sm"><Link className="link" href={`/customers/${lead.customer_id}`}>Open customer record</Link></p>}
            {can('leads:edit') && lead.status !== 'converted' && (
              <div className="mt-3 flex flex-wrap gap-3 text-sm">
                <label>Status
                  <select className="input" value={lead.status} onChange={(e) => run(api(`/leads/${id}`, { method: 'PATCH', body: { status: e.target.value } }))}>
                    {['new', 'contacted', 'quoted', 'lost'].map((s) => <option key={s} value={s}>{words(s)}</option>)}
                  </select>
                </label>
                {me.permissions['leads:edit'] !== 'own' && (
                  <label>Owner
                    <select className="input" value={lead.owner_id} onChange={(e) => run(api(`/leads/${id}`, { method: 'PATCH', body: { ownerId: e.target.value } }))}>
                      {lead.assignees.map((u: any) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
          </Card>
          {can('leads:edit') && lead.status !== 'converted' && (
            <Disclosure label="Edit enquiry">
              <Form keep submit="Save enquiry" onSubmit={async (v) => { await api(`/leads/${id}`, { method: 'PATCH', body: v }); state.reload(); }} fields={[
                { name: 'name', label: 'Name', required: true, defaultValue: lead.name },
                { name: 'contactPerson', label: 'Contact person', defaultValue: lead.contact_person },
                { name: 'phone', label: 'Phone', defaultValue: lead.phone },
                { name: 'email', label: 'Email', type: 'email', defaultValue: lead.email },
                { name: 'requirement', label: 'Requirement', type: 'textarea', defaultValue: lead.requirement },
              ]} />
            </Disclosure>
          )}
          <Card title="Activity and follow-ups">
            {can('leads:edit') && (
              <Form submit="Add activity" onSubmit={async (values) => { await api(`/leads/${id}/activities`, { method: 'POST', body: values }); state.reload(); }} fields={[
                { name: 'kind', label: 'Type', type: 'select', required: true, options: ['note', 'call', 'email', 'meeting', 'follow_up'].map((k) => ({ value: k, label: words(k) })) },
                { name: 'dueOn', label: 'Due date (follow-ups)', type: 'date' },
                { name: 'body', label: 'Details', type: 'textarea', required: true },
              ]} />
            )}
            <ul className="mt-4 divide-y divide-slate-100 text-sm">
              {lead.activities.map((a: any) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><strong>{words(a.kind)}</strong> — {a.body}<br />
                    <span className="text-slate-500">{a.author}, {when(a.created_at)}{a.due_on ? ` · due ${day(a.due_on)}` : ''}{a.done_at ? ' · done' : ''}</span></span>
                  {a.kind === 'follow_up' && !a.done_at && can('leads:edit') && (
                    <button className="btn-secondary" onClick={() => run(api(`/leads/${id}/activities/${a.id}/done`, { method: 'POST' }))}>Mark done</button>
                  )}
                </li>
              ))}
              {!lead.activities.length && <li className="py-2 text-slate-500">No activity yet.</li>}
            </ul>
          </Card>
        </>
      )}
    </Loaded>
  );
}
