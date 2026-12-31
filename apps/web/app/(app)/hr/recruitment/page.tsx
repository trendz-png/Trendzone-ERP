'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function HrRecruitmentPage() {
  const can = useCan();
  const vacancies = useData<any[]>('/hr/recruitment/vacancies');
  const candidates = useData<any[]>('/hr/recruitment/candidates');
  const lookups = useData<any>('/masters/lookups');
  return (
    <>
      <PageHeader title="Recruitment & onboarding" />
      {can('hr_recruitment:create') && (
        <Disclosure label="New job vacancy">
          <Form submit="Post vacancy" fields={[
            { name: 'title', label: 'Role title', required: true },
            { name: 'department', label: 'Department', required: true },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: lookups.data?.branches?.map((b: any) => ({ value: b.id, label: b.name })) },
            { name: 'openings', label: 'Openings', type: 'number', required: true, defaultValue: 1 },
          ]} onSubmit={async (v) => { await api('/hr/recruitment/vacancies', { method: 'POST', body: { ...v, openings: Number(v.openings) } }); vacancies.reload(); }} />
        </Disclosure>
      )}
      <Card title="Vacancies">
        <Loaded state={vacancies}>
          {(rows) => (
            <DataTable caption="Vacancies" rows={rows} empty="No open vacancies." columns={[
              { label: 'Code', value: (r) => r.code },
              { label: 'Title', value: (r) => r.title },
              { label: 'Department', value: (r) => r.department },
              { label: 'Openings', value: (r) => r.openings, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Candidates">
        <Loaded state={candidates}>
          {(rows) => (
            <DataTable caption="Candidates" rows={rows} empty="No candidates yet." columns={[
              { label: 'Name', value: (r) => r.full_name },
              { label: 'Vacancy', value: (r) => r.vacancy_title },
              { label: 'Email', value: (r) => r.email ?? '—' },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => can('hr_recruitment:approve') && r.status !== 'hired' ? (
                <button type="button" className="link font-semibold" onClick={() => api(`/hr/recruitment/candidates/${r.id}/hire`, { method: 'POST', body: { dateOfJoining: new Date().toISOString().slice(0, 10), designation: r.vacancy_title } }).then(candidates.reload)}>Hire</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
