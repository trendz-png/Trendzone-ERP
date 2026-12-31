'use client';

import Link from 'next/link';
import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function Leads() {
  const can = useCan();
  const state = useData<any[]>('/leads');
  const lookups = useData('/masters/lookups');
  return (
    <>
      <PageHeader title="Leads and enquiries" />
      {can('leads:create') && (
        <Disclosure label="New enquiry">
          <Form submit="Record enquiry" onSubmit={async (values) => { await api('/leads', { method: 'POST', body: values }); state.reload(); }} fields={[
            { name: 'name', label: 'Lead or company name', required: true },
            { name: 'channel', label: 'Channel', type: 'select', required: true, options: lookups.data?.channels.map((c: any) => ({ value: c.code, label: c.name })) },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'contactPerson', label: 'Contact person' },
            { name: 'phone', label: 'Phone' },
            { name: 'email', label: 'Email', type: 'email' },
            { name: 'requirement', label: 'Requirement', type: 'textarea' },
          ]} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Leads" rows={rows} columns={[
              { label: 'Number', value: (r) => r.number, render: (r) => <Link className="link" href={`/leads/${r.id}`}>{r.number}</Link> },
              { label: 'Name', value: (r) => r.name },
              { label: 'Owner', value: (r) => r.owner_name },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Next follow-up', value: (r) => r.next_follow_up ?? '', render: (r) => day(r.next_follow_up) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
