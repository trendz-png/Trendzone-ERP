'use client';

import Link from 'next/link';
import { Loaded, PageHeader, Status } from '@/components/ui';
import { useData, words } from '@/lib/api';

export default function KanbanPage() {
  const state = useData<any[]>('/work-orders/kanban');
  return (
    <>
      <PageHeader title="Production Kanban">
        <Link className="btn-secondary" href="/production/work-orders">Table view</Link>
        <Link className="btn-secondary" href="/production/calendar">Calendar view</Link>
      </PageHeader>
      <Loaded state={state}>
        {(lanes) => (
          <div className="flex gap-3 overflow-x-auto pb-4">
            {lanes.map((lane) => (
              <section key={lane.status} className="w-64 shrink-0 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <h2 className="mb-2 flex items-center justify-between text-xs font-bold uppercase text-navy">
                  <span>{words(lane.status)}</span>
                  <span className="rounded bg-white px-1.5 py-0.5">{lane.items.length}</span>
                </h2>
                <div className="space-y-2">
                  {lane.items.map((w: any) => (
                    <Link key={w.id} href={`/production/work-orders/${w.id}`} className="block rounded border border-slate-200 bg-white p-2 text-sm hover:border-teal">
                      <p className="font-semibold text-navy">{w.number}</p>
                      <p className="text-xs text-slate-600">{w.sku} — {w.target_qty} units</p>
                      <div className="mt-1 flex items-center justify-between">
                        <Status value={w.priority} />
                        <span className="text-xs text-slate-500">{w.sales_order_number ?? 'Stock'}</span>
                      </div>
                    </Link>
                  ))}
                  {!lane.items.length && <p className="text-xs text-slate-400">Empty</p>}
                </div>
              </section>
            ))}
          </div>
        )}
      </Loaded>
    </>
  );
}
