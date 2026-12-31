'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function SuppliersPage() {
  const can = useCan();
  const [status, setStatus] = useState('');
  const state = useData<any[]>(`/suppliers${status ? `?status=${status}` : ''}`);
  return (
    <>
      <PageHeader title="Suppliers">
        <select aria-label="Filter status" className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="pending">Pending approval</option>
          <option value="approved">Approved</option>
          <option value="blocked">Blocked</option>
        </select>
      </PageHeader>
      {can('suppliers:create') && (
        <Disclosure label="New supplier">
          <Form submit="Create supplier" fields={[
            { name: 'code', label: 'Code', required: true },
            { name: 'name', label: 'Name', required: true },
            { name: 'gstin', label: 'GSTIN' },
            { name: 'pan', label: 'PAN' },
            { name: 'state', label: 'State' },
            { name: 'contact', label: 'Primary contact' },
            { name: 'email', label: 'Email', type: 'email' },
            { name: 'phone', label: 'Phone' },
            { name: 'creditDays', label: 'Credit days', type: 'number', defaultValue: 0 },
            { name: 'leadTimeDays', label: 'Lead time (days)', type: 'number', defaultValue: 0 },
            { name: 'paymentTerms', label: 'Payment terms' },
            { name: 'address', label: 'Address', type: 'textarea' },
            { name: 'notes', label: 'Notes', type: 'textarea' },
          ]} onSubmit={async (v) => {
            await api('/suppliers', {
              method: 'POST',
              body: { ...v, ...(v.creditDays ? { creditDays: Number(v.creditDays) } : {}), ...(v.leadTimeDays ? { leadTimeDays: Number(v.leadTimeDays) } : {}) },
            });
            state.reload();
          }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Suppliers" rows={rows} empty="No suppliers yet." columns={[
              { label: 'Code', value: (r) => r.code, render: (r) => <Link className="link font-semibold" href={`/suppliers/${r.id}`}>{r.code}</Link> },
              { label: 'Name', value: (r) => r.name },
              { label: 'GSTIN', value: (r) => r.gstin ?? '—' },
              { label: 'Credit days', value: (r) => r.credit_days, numeric: true },
              { label: 'Lead time', value: (r) => `${r.lead_time_days} d`, numeric: true },
              { label: 'Status', value: (r) => r.approval_status, render: (r) => <Status value={r.approval_status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
