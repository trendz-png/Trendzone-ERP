'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { useData, when } from '@/lib/api';

export default function Audit() {
  const state = useData<any[]>('/admin/audit');
  return (
    <>
      <PageHeader title="Audit trail" />
      <Card>
        <p className="mb-2 text-xs text-slate-500">The latest 300 events. Records cannot be edited or deleted.</p>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Audit events" rows={rows} columns={[
              { label: 'Time', value: (r) => r.at, render: (r) => when(r.at) },
              { label: 'Actor', value: (r) => r.actor_label },
              { label: 'Action', value: (r) => r.action },
              { label: 'Record', value: (r) => `${r.entity_type} ${r.entity_id ?? ''}` },
              { label: 'Outcome', value: (r) => r.outcome, render: (r) => <Status value={r.outcome} /> },
              { label: 'Reason', value: (r) => r.reason ?? '' },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
