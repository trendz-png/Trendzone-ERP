'use client';

import Link from 'next/link';
import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function Quotations() {
  const can = useCan();
  const state = useData<any[]>('/quotations');
  return (
    <>
      <PageHeader title="Quotations">
        {can('quotations:create') && <Link className="btn" href="/quotations/new">New quotation</Link>}
      </PageHeader>
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Quotations" rows={rows} columns={[
              { label: 'Number', value: (r) => r.number, render: (r) => <Link className="link" href={`/quotations/${r.id}`}>{r.number}</Link> },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Valid until', value: (r) => r.valid_until, render: (r) => day(r.valid_until) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
