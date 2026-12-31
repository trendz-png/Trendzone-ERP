'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function CustomerPortalPage() {
  const state = useData<any>('/portal/customer/summary');
  return (
    <>
      <PageHeader title="Customer & dealer portal" />
      <Loaded state={state}>
        {(d) => (
          <>
            <Card title={`${d.customer?.name ?? ''} (${d.portalType})`}>
              <p className="text-sm">Channel: {d.customer?.channel} · Credit limit: {money(d.customer?.credit_limit)}</p>
            </Card>
            <Card title="My orders">
              <DataTable caption="My orders" rows={d.orders ?? []} empty="No orders yet." columns={[
                { label: 'Order #', value: (r: any) => r.number },
                { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
                { label: 'Due', value: (r: any) => day(r.due_date) },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
              ]} />
            </Card>
            <Card title="My invoices & balances">
              <DataTable caption="My invoices" rows={d.invoices ?? []} empty="No invoices yet." columns={[
                { label: 'Invoice #', value: (r: any) => r.number },
                { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
                { label: 'Balance due', value: (r: any) => r.balance_due, render: (r: any) => money(r.balance_due), numeric: true },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
              ]} />
            </Card>
            <Card title="My receipts">
              <DataTable caption="My receipts" rows={d.receipts ?? []} empty="No receipts yet." columns={[
                { label: 'Receipt #', value: (r: any) => r.number },
                { label: 'Mode', value: (r: any) => r.payment_mode },
                { label: 'Amount', value: (r: any) => r.amount, render: (r: any) => money(r.amount), numeric: true },
                { label: 'Date', value: (r: any) => day(r.receipt_date) },
              ]} />
            </Card>
          </>
        )}
      </Loaded>
    </>
  );
}
