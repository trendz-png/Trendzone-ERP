'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function AccountingPage() {
  const accounts = useData<any[]>('/finance/accounts');
  const journals = useData<any[]>('/finance/journals');
  const integrations = useData<any[]>('/finance/integrations');
  return (
    <>
      <PageHeader title="Chart of accounts, journals & integrations" />
      <Card title="Posted journal entries (double-entry, immutable)">
        <Loaded state={journals}>
          {(rows) => (
            <DataTable caption="Journal entries" rows={rows} empty="No journal entries yet." columns={[
              { label: 'Journal #', value: (r) => r.number },
              { label: 'Date', value: (r) => day(r.entry_date) },
              { label: 'Source', value: (r) => r.reference_type },
              { label: 'Memo', value: (r) => r.memo ?? '—' },
              { label: 'Debit', value: (r) => r.total_debit, render: (r) => money(r.total_debit), numeric: true },
              { label: 'Credit', value: (r) => r.total_credit, render: (r) => money(r.total_credit), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Chart of accounts">
          <Loaded state={accounts}>
            {(rows) => (
              <DataTable caption="Chart of accounts" rows={rows} columns={[
                { label: 'Code', value: (r) => r.code },
                { label: 'Name', value: (r) => r.name },
                { label: 'Type', value: (r) => r.account_type },
              ]} />
            )}
          </Loaded>
        </Card>
        <Card title="E-invoice / e-way bill / export queue (FIN-08)">
          <Loaded state={integrations}>
            {(rows) => (
              <DataTable caption="Integration logs" rows={rows} empty="No prepared submissions yet. External provider credentials are not configured." columns={[
                { label: 'Provider', value: (r) => r.provider },
                { label: 'Entity', value: (r) => r.entity_type },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              ]} />
            )}
          </Loaded>
        </Card>
      </div>
    </>
  );
}
