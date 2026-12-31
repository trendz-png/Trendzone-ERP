'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function HrAttendancePage() {
  const can = useCan();
  const state = useData<any[]>('/hr/attendance');
  const shifts = useData<any[]>('/hr/attendance/shifts');
  const employees = useData<any[]>('/hr/employees');
  return (
    <>
      <PageHeader title="Attendance, shifts & overtime" />
      {can('hr_attendance:create') && (
        <Disclosure label="Record attendance / correction">
          <Form submit="Save attendance" fields={[
            { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: employees.data?.map((e) => ({ value: e.id, label: `${e.employee_code} — ${e.full_name}` })) },
            { name: 'attendanceDate', label: 'Date', type: 'date', required: true },
            { name: 'status', label: 'Status', type: 'select', required: true, options: ['present', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'holiday'].map((s) => ({ value: s, label: s })) },
            { name: 'workedMinutes', label: 'Worked minutes', type: 'number', defaultValue: 480 },
            { name: 'overtimeMinutes', label: 'Overtime minutes', type: 'number', defaultValue: 0 },
            { name: 'correctionReason', label: 'Correction reason (if editing)' },
          ]} onSubmit={async (v) => {
            await api('/hr/attendance', {
              method: 'POST',
              body: { ...v, workedMinutes: Number(v.workedMinutes ?? 0), overtimeMinutes: Number(v.overtimeMinutes ?? 0), overtimeApproved: Number(v.overtimeMinutes ?? 0) > 0 },
            });
            state.reload();
          }} />
        </Disclosure>
      )}
      <Card title="Attendance records">
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Attendance" rows={rows} empty="No attendance recorded yet." columns={[
              { label: 'Date', value: (r) => day(r.attendance_date) },
              { label: 'Employee', value: (r) => `${r.employee_code} — ${r.full_name}` },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Worked (min)', value: (r) => r.worked_minutes, numeric: true },
              { label: 'OT (min)', value: (r) => r.overtime_minutes, numeric: true },
              { label: 'OT approved', value: (r) => r.overtime_approved ? 'Yes' : 'No' },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Shifts">
        <Loaded state={shifts}>
          {(rows) => (
            <DataTable caption="Shifts" rows={rows} empty="No shifts configured." columns={[
              { label: 'Code', value: (r) => r.code },
              { label: 'Name', value: (r) => r.name },
              { label: 'Hours', value: (r) => `${r.start_time} – ${r.end_time}` },
              { label: 'Overnight', value: (r) => r.is_overnight ? 'Yes' : 'No' },
              { label: 'Paid (min)', value: (r) => r.paid_minutes, numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
