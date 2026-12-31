'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function HrLeavePage() {
  const can = useCan();
  const requests = useData<any[]>('/hr/leave/requests');
  const balances = useData<any[]>('/hr/leave/balances');
  const types = useData<any[]>('/hr/leave/types');
  const employees = useData<any[]>('/hr/employees');
  return (
    <>
      <PageHeader title="Leave management" />
      {can('hr_leave:create') && (
        <Disclosure label="Apply leave">
          <Form submit="Submit leave request" fields={[
            { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: employees.data?.map((e) => ({ value: e.id, label: `${e.employee_code} — ${e.full_name}` })) },
            { name: 'leaveTypeId', label: 'Leave type', type: 'select', required: true, options: types.data?.map((t) => ({ value: t.id, label: t.name })) },
            { name: 'fromDate', label: 'From date', type: 'date', required: true },
            { name: 'toDate', label: 'To date', type: 'date', required: true },
            { name: 'days', label: 'Days', required: true, defaultValue: '1' },
            { name: 'reason', label: 'Reason' },
          ]} onSubmit={async (v) => { await api('/hr/leave/requests', { method: 'POST', body: v }); requests.reload(); balances.reload(); }} />
        </Disclosure>
      )}
      <Card title="Leave requests">
        <Loaded state={requests}>
          {(rows) => (
            <DataTable caption="Leave requests" rows={rows} empty="No leave requests yet." columns={[
              { label: 'Employee', value: (r) => `${r.employee_code} — ${r.full_name}` },
              { label: 'Type', value: (r) => r.leave_type_name },
              { label: 'Dates', value: (r) => `${day(r.from_date)} – ${day(r.to_date)}` },
              { label: 'Days', value: (r) => r.days, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'pending' && can('hr_leave:approve') ? (
                <button type="button" className="link font-semibold" onClick={() => api(`/hr/leave/requests/${r.id}/approve`, { method: 'POST' }).then(() => { requests.reload(); balances.reload(); })}>Approve</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Leave balances">
        <Loaded state={balances}>
          {(rows) => (
            <DataTable caption="Leave balances" rows={rows} empty="No balances configured." columns={[
              { label: 'Type', value: (r) => r.leave_type_name },
              { label: 'Year', value: (r) => r.year, numeric: true },
              { label: 'Opening', value: (r) => r.opening, numeric: true },
              { label: 'Used', value: (r) => r.used, numeric: true },
              { label: 'Pending', value: (r) => r.pending, numeric: true },
              { label: 'Available', value: (r) => r.available, numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
