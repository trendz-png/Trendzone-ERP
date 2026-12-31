'use client';

import Link from 'next/link';
import { useCan, useMe } from '@/components/shell';
import { Card, DataTable, Disclosure, Field, Form, Loaded, PageHeader } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function Customers() {
  const can = useCan();
  const me = useMe();
  const state = useData<any[]>('/customers');
  const lookups = useData('/masters/lookups');
  const fields: Field[] = [
    { name: 'name', label: 'Customer name', required: true },
    { name: 'channel', label: 'Channel', type: 'select', required: true, options: lookups.data?.channels.map((c: any) => ({ value: c.code, label: c.name })) },
    { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches.map((b: any) => ({ value: b.id, label: b.name })) },
    { name: 'gstin', label: 'GSTIN (if registered)' },
    { name: 'contactPerson', label: 'Contact person' },
    { name: 'phone', label: 'Phone' },
    { name: 'email', label: 'Email', type: 'email' },
    ...(me.permissions['customers:edit'] !== 'own'
      ? [{ name: 'creditLimit', label: 'Credit limit (INR)' }, { name: 'creditDays', label: 'Credit days', type: 'number' as const }] : []),
    { name: 'billingAddress', label: 'Billing address', type: 'textarea' },
    { name: 'shippingAddress', label: 'Shipping address', type: 'textarea' },
  ];
  return (
    <>
      <PageHeader title="Customers" />
      {can('customers:create') && (
        <Disclosure label="New customer">
          <Form fields={fields} submit="Create customer" onSubmit={async ({ creditDays, ...values }) => {
            await api('/customers', { method: 'POST', body: { ...values, creditDays: creditDays ? Number(creditDays) : undefined } });
            state.reload();
          }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Customers" rows={rows} columns={[
              { label: 'Code', value: (r) => r.code, render: (r) => <Link className="link" href={`/customers/${r.id}`}>{r.code}</Link> },
              { label: 'Name', value: (r) => r.name },
              { label: 'Channel', value: (r) => r.channel },
              { label: 'Owner', value: (r) => r.owner_name },
              { label: 'Next follow-up', value: (r) => r.next_follow_up ?? '', render: (r) => day(r.next_follow_up) },
              { label: 'Credit limit', value: (r) => r.credit_limit ?? 0, render: (r) => money(r.credit_limit), numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
