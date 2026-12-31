'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function MachinesPage() {
  const can = useCan();
  const state = useData<any[]>('/machines');
  const lookups = useData<any>('/masters/lookups');
  return (
    <>
      <PageHeader title="Machines, capacity & maintenance" />
      {can('machines:create') && (
        <Disclosure label="Add machine / workstation">
          <Form submit="Add machine" fields={[
            { name: 'code', label: 'Code', required: true },
            { name: 'name', label: 'Name', required: true },
            { name: 'department', label: 'Department', required: true },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches?.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'dailyCapacityUnits', label: 'Daily capacity (units)', required: true, defaultValue: '100' },
            { name: 'dailyCapacityMinutes', label: 'Daily capacity (min)', type: 'number', required: true, defaultValue: 480 },
            { name: 'notes', label: 'Notes', type: 'textarea' },
          ]} onSubmit={async (v) => {
            await api('/machines', { method: 'POST', body: { ...v, dailyCapacityMinutes: Number(v.dailyCapacityMinutes) } });
            state.reload();
          }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Machines" rows={rows} empty="No machines added yet." columns={[
              { label: 'Code', value: (r) => r.code },
              { label: 'Name', value: (r) => r.name },
              { label: 'Department', value: (r) => r.department },
              { label: 'Daily capacity', value: (r) => `${r.daily_capacity_units} u / ${r.daily_capacity_minutes} m` },
              { label: 'Downtime (min)', value: (r) => r.total_downtime_minutes, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
