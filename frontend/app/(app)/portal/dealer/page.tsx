'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function DealerPortalPage() {
  const state = useData<any>('/portal/customer/summary');
  return (
    <>
      <PageHeader title="Dealer, distributor & franchise portal" />
      <Loaded state={state}>
        {(d) => {
          const outstanding = (d.invoices ?? []).reduce((s: number, i: any) => s + Number(i.balance_due ?? 0), 0);
          const available = Math.max(0, Number(d.customer?.credit_limit ?? 0) - outstanding);
          return (
            <>
              <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs uppercase text-slate-500">Partner</p>
                  <p className="mt-1 font-bold text-navy">{d.customer?.name ?? '—'}</p>
                  <p className="text-xs text-slate-500">{d.customer?.channel ?? 'dealer'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs uppercase text-slate-500">Credit limit</p>
                  <p className="mt-1 text-2xl font-bold text-navy">{money(d.customer?.credit_limit ?? 0)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs uppercase text-slate-500">Outstanding</p>
                  <p className="mt-1 text-2xl font-bold text-navy">{money(outstanding)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs uppercase text-slate-500">Available credit</p>
                  <p className="mt-1 text-2xl font-bold text-teal">{money(available)}</p>
                </div>
              </div>
              <Card title="Partner orders">
                <DataTable caption="Partner orders" rows={d.orders ?? []} empty="No orders yet." columns={[
                  { label: 'Order #', value: (r: any) => r.number },
                  { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
                  { label: 'Due', value: (r: any) => day(r.due_date) },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
              <Card title="Partner invoices & payment history">
                <DataTable caption="Partner invoices" rows={d.invoices ?? []} empty="No invoices yet." columns={[
                  { label: 'Invoice #', value: (r: any) => r.number },
                  { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
                  { label: 'Balance due', value: (r: any) => r.balance_due, render: (r: any) => money(r.balance_due), numeric: true },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
              <Card title="Partner catalogue & pricing">
                <DataTable caption="Partner catalogue" rows={d.catalogue ?? []} empty="No active products available." columns={[
                  { label: 'SKU', value: (r: any) => r.sku },
                  { label: 'Product', value: (r: any) => r.name },
                  { label: 'Category', value: (r: any) => r.category ?? '—' },
                  { label: 'Unit', value: (r: any) => r.unit_code },
                  { label: 'Partner rate', value: (r: any) => r.unit_price, render: (r: any) => money(r.unit_price), numeric: true },
                  { label: 'Warranty (mo)', value: (r: any) => r.warranty_months ?? '—' },
                ]} />
              </Card>
              <Card title="Support & warranty tickets">
                <DataTable caption="Partner tickets" rows={d.tickets ?? []} empty="No support tickets." columns={[
                  { label: 'Ticket #', value: (r: any) => r.number },
                  { label: 'Category', value: (r: any) => r.category },
                  { label: 'Subject', value: (r: any) => r.subject },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
