'use client';

import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, money, useData } from '@/lib/api';

export default function HrPayrollPage() {
  const can = useCan();
  const runs = useData<any[]>('/hr/payroll/runs');
  const statutory = useData<any[]>('/hr/payroll/statutory');
  const lookups = useData<any>('/masters/lookups');

  return (
    <>
      <PageHeader title="Payroll, approvals & statutory settings" />
      <Alert tone="info">No statutory PF, ESI, PT or TDS rates are hardcoded. Live statutory rules require HR and accountant validation before enabling.</Alert>
      {can('hr_payroll:create') && (
        <Disclosure label="New payroll run">
          <Form submit="Create run" fields={[
            { name: 'periodYear', label: 'Year', type: 'number', required: true, defaultValue: 2026 },
            { name: 'periodMonth', label: 'Month (1-12)', type: 'number', required: true, defaultValue: 12 },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches?.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'totalShifts', label: 'Paid shifts in period', type: 'number', required: true, defaultValue: 26 },
          ]} onSubmit={async (v) => {
            await api('/hr/payroll/runs', { method: 'POST', body: { periodYear: Number(v.periodYear), periodMonth: Number(v.periodMonth), branchId: v.branchId, totalShifts: Number(v.totalShifts) } });
            runs.reload();
          }} />
        </Disclosure>
      )}
      <Card title="Payroll runs">
        <Loaded state={runs}>
          {(rows) => (
            <DataTable caption="Payroll runs" rows={rows} empty="No payroll runs yet." columns={[
              { label: 'Run #', value: (r) => r.number },
              { label: 'Period', value: (r) => `${r.period_year}-${String(r.period_month).padStart(2, '0')}` },
              { label: 'Gross', value: (r) => r.total_gross, render: (r) => money(r.total_gross), numeric: true },
              { label: 'Deductions', value: (r) => r.total_deductions, render: (r) => money(r.total_deductions), numeric: true },
              { label: 'Net pay', value: (r) => r.total_net, render: (r) => money(r.total_net), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Export', value: () => '', render: (r) => can('hr_payroll:export') ? <a className="link" href={`/api/hr/payroll/runs/${r.id}/export`}>Excel</a> : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Statutory rules (HR-06)">
        <Loaded state={statutory}>
          {(rows) => (
            <DataTable caption="Statutory rules" rows={rows} empty="No statutory rules configured yet (pending HR & accountant validation)." columns={[
              { label: 'Code', value: (r) => r.code },
              { label: 'Name', value: (r) => r.name },
              { label: 'Type', value: (r) => r.rule_type },
              { label: 'Emp %', value: (r) => r.employee_rate, numeric: true },
              { label: 'Empr %', value: (r) => r.employer_rate, numeric: true },
              { label: 'Validated', value: (r) => r.is_validated ? 'Yes' : 'Pending' },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
