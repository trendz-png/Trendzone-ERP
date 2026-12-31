'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function ReceiptsPage() {
  const can = useCan();
  const state = useData<any[]>('/finance/receipts');
  const customers = useData<any[]>('/customers');
  const lookups = useData<any>('/masters/lookups');
  return (
    <>
      <PageHeader title="Customer collections & receipts (AR)" />
      {can('receipts_ar:create') && (
        <Disclosure label="Record customer receipt / advance">
          <Form submit="Post receipt" fields={[
            { name: 'customerId', label: 'Customer', type: 'select', required: true, options: customers.data?.map((c) => ({ value: c.id, label: c.name })) },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches?.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'paymentMode', label: 'Mode', type: 'select', required: true, options: ['bank_transfer', 'upi', 'cash', 'cheque', 'card'].map((m) => ({ value: m, label: m })) },
            { name: 'amount', label: 'Amount', required: true },
            { name: 'referenceNo', label: 'Reference #' },
            { name: 'notes', label: 'Notes' },
          ]} onSubmit={async (v) => { await api('/finance/receipts', { method: 'POST', body: v }); state.reload(); }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Customer receipts" rows={rows} empty="No customer receipts yet." columns={[
              { label: 'Receipt #', value: (r) => r.number },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Mode', value: (r) => r.payment_mode },
              { label: 'Amount', value: (r) => r.amount, render: (r) => money(r.amount), numeric: true },
              { label: 'Unapplied', value: (r) => r.unapplied_amount, render: (r) => money(r.unapplied_amount), numeric: true },
              { label: 'Date', value: (r) => day(r.receipt_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
