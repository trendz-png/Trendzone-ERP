'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader } from '@/components/ui';
import { money, useData, when } from '@/lib/api';

export default function Approvals() {
  const state = useData<any[]>('/sales-orders/approval-queue');
  return (
    <>
      <PageHeader title="Approval queue" />
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Orders awaiting approval" rows={rows} empty="Nothing is waiting for approval." columns={[
              { label: 'Order', value: (r) => r.number, render: (r) => <Link className="link" href={`/orders/${r.id}`}>Review {r.number}</Link> },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Submitted', value: (r) => r.submitted_at, render: (r) => when(r.submitted_at) },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Step', value: (r) => `${r.step.name} (${r.step.position} of ${r.step.total})` },
              { label: 'Your authority', value: (r) => (r.decision.allowed ? 'You can approve' : r.decision.reason) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
