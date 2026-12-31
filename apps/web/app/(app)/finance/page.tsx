'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader } from '@/components/ui';
import { money, useData } from '@/lib/api';

export default function FinanceDashboardPage() {
  const state = useData<any>('/finance/reports/summary');
  return (
    <>
      <PageHeader title="Finance & reports">
        <Link className="btn-secondary" href="/finance/invoices">Sales billing</Link>
        <Link className="btn-secondary" href="/finance/receipts">Collections (AR)</Link>
        <Link className="btn-secondary" href="/finance/payables">Payables (AP)</Link>
        <Link className="btn-secondary" href="/finance/accounting">Accounting & GL</Link>
        <a className="btn-secondary" href="/api/finance/reports/trial-balance/export?format=xlsx">Trial balance Excel</a>
        <a className="btn-secondary" href="/api/finance/reports/trial-balance/export?format=pdf">Trial balance PDF</a>
      </PageHeader>
      <Loaded state={state}>
        {(d) => (
          <>
            <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">Revenue</p><p className="mt-1 text-2xl font-bold text-navy">{money(d.revenue)}</p></div>
              <div className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">Expenses</p><p className="mt-1 text-2xl font-bold text-navy">{money(d.expenses)}</p></div>
              <div className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">Net profit</p><p className="mt-1 text-2xl font-bold text-teal">{money(d.netProfit)}</p></div>
              <div className="rounded-lg border border-slate-200 bg-white p-4"><p className="text-xs uppercase text-slate-500">AR outstanding</p><p className="mt-1 text-2xl font-bold text-navy">{money(d.receivablesOutstanding)}</p></div>
            </div>
            <Card title="Trial balance">
              <DataTable caption="Trial balance" rows={d.trialBalance ?? []} columns={[
                { label: 'Code', value: (r: any) => r.code },
                { label: 'Account', value: (r: any) => r.name },
                { label: 'Type', value: (r: any) => r.account_type },
                { label: 'Debit', value: (r: any) => r.debit, render: (r: any) => money(r.debit), numeric: true },
                { label: 'Credit', value: (r: any) => r.credit, render: (r: any) => money(r.credit), numeric: true },
                { label: 'Balance', value: (r: any) => r.balance, render: (r: any) => money(r.balance), numeric: true },
              ]} />
            </Card>
          </>
        )}
      </Loaded>
    </>
  );
}
