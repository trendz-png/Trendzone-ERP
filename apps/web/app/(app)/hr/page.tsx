'use client';

import Link from 'next/link';
import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function HrEmployeesPage() {
  const can = useCan();
  const state = useData<any[]>('/hr/employees');
  const lookups = useData<any>('/masters/lookups');
  const tasks = useData<any[]>('/hr/tasks');
  const reviews = useData<any[]>('/hr/performance');

  return (
    <>
      <PageHeader title="Employees & HR overview">
        <Link className="btn-secondary" href="/hr/attendance">Attendance</Link>
        <Link className="btn-secondary" href="/hr/leave">Leave</Link>
        <Link className="btn-secondary" href="/hr/payroll">Payroll</Link>
        <Link className="btn-secondary" href="/hr/recruitment">Recruitment</Link>
      </PageHeader>
      {can('hr_employees:create') && (
        <Disclosure label="New employee">
          <Form submit="Create employee" fields={[
            { name: 'fullName', label: 'Full name', required: true },
            { name: 'email', label: 'Email', type: 'email' },
            { name: 'phone', label: 'Phone' },
            { name: 'dateOfJoining', label: 'Date of joining', type: 'date', required: true },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches?.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'department', label: 'Department', required: true },
            { name: 'designation', label: 'Designation', required: true },
            { name: 'emergencyContact', label: 'Emergency contact' },
          ]} onSubmit={async (v) => { await api('/hr/employees', { method: 'POST', body: v }); state.reload(); }} />
        </Disclosure>
      )}
      <Card title="Employees">
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Employees" rows={rows} empty="No employees added yet." columns={[
              { label: 'Code', value: (r) => r.employee_code },
              { label: 'Name', value: (r) => r.full_name },
              { label: 'Department', value: (r) => r.department },
              { label: 'Designation', value: (r) => r.designation },
              { label: 'Branch', value: (r) => r.branch_name },
              { label: 'Joined', value: (r) => day(r.date_of_joining) },
              { label: 'Status', value: (r) => r.employment_status, render: (r) => <Status value={r.employment_status} /> },
              { label: 'Action', value: () => '', render: (r) => can('hr_employees:approve') && r.employment_status === 'active' ? (
                <button type="button" className="link text-red-700" onClick={() => api(`/hr/employees/${r.id}/offboard`, { method: 'POST' }).then(state.reload)}>Offboard</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Production tasks & attainment (HR-04)">
          <Loaded state={tasks}>
            {(rows) => (
              <DataTable caption="HR tasks" rows={rows} empty="No tasks assigned yet." columns={[
                { label: 'Employee', value: (r) => r.full_name },
                { label: 'Task', value: (r) => r.title },
                { label: 'WO #', value: (r) => r.work_order_number ?? '—' },
                { label: 'Attainment %', value: (r) => `${r.attainment_pct}%`, numeric: true },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              ]} />
            )}
          </Loaded>
        </Card>
        <Card title="Performance reviews (HR-07)">
          <Loaded state={reviews}>
            {(rows) => (
              <DataTable caption="Performance reviews" rows={rows} empty="No reviews yet." columns={[
                { label: 'Employee', value: (r) => r.full_name },
                { label: 'Cycle', value: (r) => r.cycle_name },
                { label: 'Rating', value: (r) => r.supervisor_rating ?? '—', numeric: true },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              ]} />
            )}
          </Loaded>
        </Card>
      </div>
    </>
  );
}
