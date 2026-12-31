'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, useData } from '@/lib/api';

export default function ProductionCalendarPage() {
  const state = useData<any[]>('/work-orders/calendar');
  return (
    <>
      <PageHeader title="Production calendar">
        <Link className="btn-secondary" href="/production/work-orders">Table view</Link>
        <Link className="btn-secondary" href="/production/kanban">Kanban view</Link>
      </PageHeader>
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Scheduled work orders" rows={rows} empty="No work orders have planned dates yet." columns={[
              { label: 'Start', value: (r) => day(r.planned_start) },
              { label: 'End', value: (r) => day(r.planned_end) },
              { label: 'WO #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/production/work-orders/${r.id}`}>{r.number}</Link> },
              { label: 'Product', value: (r) => `${r.sku} — ${r.product_name}` },
              { label: 'Qty', value: (r) => r.target_qty, numeric: true },
              { label: 'Priority', value: (r) => r.priority, render: (r) => <Status value={r.priority} /> },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
