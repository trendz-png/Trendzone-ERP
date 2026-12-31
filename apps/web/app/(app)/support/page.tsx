'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function SupportPage() {
  const can = useCan();
  const state = useData<any[]>('/support/tickets');
  const customers = useData<any[]>('/customers');
  return (
    <>
      <PageHeader title="Support & warranty tickets" />
      {can('support:create') && (
        <Disclosure label="New support ticket">
          <Form submit="Create ticket" fields={[
            { name: 'customerId', label: 'Customer', type: 'select', options: customers.data?.map((c) => ({ value: c.id, label: c.name })) },
            { name: 'category', label: 'Category', type: 'select', required: true, options: ['complaint', 'warranty', 'return', 'replacement', 'billing', 'delivery', 'general'].map((v) => ({ value: v, label: v })) },
            { name: 'priority', label: 'Priority', type: 'select', defaultValue: 'normal', options: ['low', 'normal', 'high', 'urgent'].map((v) => ({ value: v, label: v })) },
            { name: 'subject', label: 'Subject', required: true },
            { name: 'description', label: 'Description', type: 'textarea', required: true },
          ]} onSubmit={async (v) => { await api('/support/tickets', { method: 'POST', body: v }); state.reload(); }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Support tickets" rows={rows} empty="No support tickets yet." columns={[
              { label: 'Ticket #', value: (r) => r.number },
              { label: 'Subject', value: (r) => r.subject },
              { label: 'Customer', value: (r) => r.customer_name ?? '—' },
              { label: 'Category', value: (r) => r.category },
              { label: 'Priority', value: (r) => r.priority, render: (r) => <Status value={r.priority} /> },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Created', value: (r) => day(r.created_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
