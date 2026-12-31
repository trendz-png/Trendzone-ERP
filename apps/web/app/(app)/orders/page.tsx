'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData, words } from '@/lib/api';

export default function Orders() {
  const can = useCan();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const state = useData<any[]>(`/sales-orders?${query}`);
  const lookups = useData('/masters/lookups');
  const set = (name: string) => (e: { target: { value: string } }) => setFilters({ ...filters, [name]: e.target.value });

  return (
    <>
      <PageHeader title="Sales orders">
        {can('sales_orders:export') && <a className="btn-secondary" href={`/api/sales-orders/export?${query}`} download>Export to Excel</a>}
        {can('sales_orders:create') && <Link className="btn" href="/orders/new">New sales order</Link>}
      </PageHeader>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <label className="text-xs font-medium">Search<input className="input" placeholder="SO, PO or customer" onChange={set('q')} /></label>
          <label className="text-xs font-medium">Status
            <select className="input" onChange={set('status')}>
              <option value="">All</option>
              {['draft', 'submitted', 'approved', 'rejected', 'cancelled'].map((s) => <option key={s} value={s}>{words(s)}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium">Channel
            <select className="input" onChange={set('channel')}>
              <option value="">All</option>
              {lookups.data?.channels.map((c: any) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium">From<input type="date" className="input" onChange={set('from')} /></label>
          <label className="text-xs font-medium">To<input type="date" className="input" onChange={set('to')} /></label>
        </div>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Sales orders" rows={rows} empty="No orders match." columns={[
              { label: 'Number', value: (r) => r.number, render: (r) => <Link className="link" href={`/orders/${r.id}`}>{r.number}</Link> },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Customer PO', value: (r) => r.customer_po_number ?? '' },
              { label: 'Channel', value: (r) => words(r.channel) },
              { label: 'Due', value: (r) => r.due_date, render: (r) => day(r.due_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
