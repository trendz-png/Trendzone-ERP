'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader } from '@/components/ui';
import { money, useData, words } from '@/lib/api';

export default function ProductionDashboardPage() {
  const state = useData<any>('/work-orders/dashboard');
  return (
    <>
      <PageHeader title="Production dashboard">
        <Link className="btn-secondary" href="/production/work-orders">Work orders</Link>
        <Link className="btn-secondary" href="/production/kanban">Kanban</Link>
        <Link className="btn-secondary" href="/production/calendar">Calendar</Link>
        <Link className="btn-secondary" href="/production/qc">Final QC</Link>
      </PageHeader>
      <Loaded state={state}>
        {(d) => (
          <>
            <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs uppercase text-slate-500">Total work orders</p>
                <p className="mt-1 text-2xl font-bold text-navy">{d.totals?.total_orders ?? 0}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs uppercase text-slate-500">Accepted / Released</p>
                <p className="mt-1 text-2xl font-bold text-navy">{d.totals?.total_accepted ?? 0} / {d.totals?.total_released ?? 0}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs uppercase text-slate-500">Open rework orders</p>
                <p className={`mt-1 text-2xl font-bold ${(d.openRework ?? 0) > 0 ? 'text-red-700' : 'text-navy'}`}>{d.openRework ?? 0}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs uppercase text-slate-500">Production cost (total)</p>
                <p className="mt-1 text-2xl font-bold text-navy">{money(d.totals?.total_cost ?? 0)}</p>
              </div>
            </div>
            <Card title="Work orders by status">
              <DataTable caption="Work orders by status" rows={d.byStatus ?? []} empty="No work orders yet." columns={[
                { label: 'Status', value: (r: any) => words(r.label) },
                { label: 'Count', value: (r: any) => r.count, numeric: true },
                { label: 'Target qty', value: (r: any) => r.qty, numeric: true },
              ]} />
            </Card>
            <Card title="Machine downtime">
              <p className="text-sm">Total recorded downtime: <strong>{d.downtimeMinutes ?? 0} minutes</strong>. <Link className="link" href="/production/machines">View machines & maintenance</Link></p>
            </Card>
          </>
        )}
      </Loaded>
    </>
  );
}
