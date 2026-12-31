'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function PayablesPage() {
  const can = useCan();
  const payables = useData<any[]>('/finance/payables');
  const debitNotes = useData<any[]>('/finance/debit-notes');
  const payments = useData<any[]>('/finance/supplier-payments');
  return (
    <>
      <PageHeader title="Supplier payables, debit notes & payments (AP)" />
      <Card title="Authorized supplier invoices (from PUR-07)">
        <Loaded state={payables}>
          {(rows) => (
            <DataTable caption="Authorized payables" rows={rows} empty="No authorized supplier invoices yet." columns={[
              { label: 'Invoice #', value: (r) => r.number },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'PO #', value: (r) => r.po_number },
              { label: 'Billed', value: (r) => r.billed_total, render: (r) => money(r.billed_total), numeric: true },
              { label: 'Paid', value: (r) => r.paid_amount, render: (r) => money(r.paid_amount), numeric: true },
              { label: 'Due', value: (r) => day(r.due_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Supplier payments">
        <Loaded state={payments}>
          {(rows) => (
            <DataTable caption="Supplier payments" rows={rows} empty="No supplier payments yet." columns={[
              { label: 'Payment #', value: (r) => r.number },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Amount', value: (r) => r.amount, render: (r) => money(r.amount), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'pending_approval' && can('payables:approve') ? (
                <button type="button" className="link font-semibold" onClick={() => api(`/finance/supplier-payments/${r.id}/approve`, { method: 'POST' }).then(() => { payments.reload(); payables.reload(); })}>Approve & post</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Debit notes">
        <Loaded state={debitNotes}>
          {(rows) => (
            <DataTable caption="Debit notes" rows={rows} empty="No debit notes yet." columns={[
              { label: 'DN #', value: (r) => r.number },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
