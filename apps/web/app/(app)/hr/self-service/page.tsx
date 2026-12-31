'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function HrSelfServicePage() {
  const state = useData<any>('/hr/me');
  return (
    <>
      <PageHeader title="My HR self-service" />
      <Loaded state={state}>
        {(d) => !d.employee ? (
          <Card><p className="text-sm text-slate-600">Your user account is not linked to an employee profile yet. Contact HR.</p></Card>
        ) : (
          <>
            <Card title={`${d.employee.employee_code} — ${d.employee.full_name}`}>
              <p className="text-sm">{d.employee.designation} · {d.employee.department} · <Status value={d.employee.employment_status} /></p>
            </Card>
            <Card title="My published payslips">
              <DataTable caption="My payslips" rows={d.payslips ?? []} empty="No published payslips yet." columns={[
                { label: 'Payslip #', value: (r: any) => r.number },
                { label: 'Period', value: (r: any) => `${r.period_year}-${String(r.period_month).padStart(2, '0')}` },
                { label: 'Gross', value: (r: any) => r.gross_pay, render: (r: any) => money(r.gross_pay), numeric: true },
                { label: 'Net pay', value: (r: any) => r.net_pay, render: (r: any) => money(r.net_pay), numeric: true },
                { label: 'PDF', value: () => '', render: (r: any) => <a className="link font-semibold" href={`/api/hr/payroll/payslips/${r.id}/pdf`}>Download PDF</a> },
              ]} />
            </Card>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="My leave requests">
                <DataTable caption="My leaves" rows={d.leaves ?? []} empty="No leave requests." columns={[
                  { label: 'Type', value: (r: any) => r.leave_type },
                  { label: 'From', value: (r: any) => day(r.from_date) },
                  { label: 'Days', value: (r: any) => r.days, numeric: true },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
              <Card title="My assigned tasks">
                <DataTable caption="My tasks" rows={d.tasks ?? []} empty="No assigned tasks." columns={[
                  { label: 'Task', value: (r: any) => r.title },
                  { label: 'Target', value: (r: any) => r.target_qty, numeric: true },
                  { label: 'Actual', value: (r: any) => r.actual_qty, numeric: true },
                  { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                ]} />
              </Card>
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}
