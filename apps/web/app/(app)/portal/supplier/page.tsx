'use client';

import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, money, useData } from '@/lib/api';

export default function SupplierPortalPage() {
  const state = useData<any>('/portal/supplier/summary');
  return (
    <>
      <PageHeader title="Supplier portal" />
      <Loaded state={state}>
        {(d) => (
          <>
            <Card title={`${d.supplier?.name ?? ''} (${d.supplier?.code ?? ''})`}>
              <p className="text-sm">Credit days: {d.supplier?.credit_days} · Lead time: {d.supplier?.lead_time_days} days</p>
            </Card>
            <Card title="Assigned RFQs">
              <DataTable caption="Assigned RFQs" rows={d.rfqs ?? []} empty="No assigned RFQs." columns={[
                { label: 'RFQ #', value: (r: any) => r.number },
                { label: 'Due', value: (r: any) => day(r.due_date) },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
              ]} />
            </Card>
            <Card title="Issued purchase orders">
              <DataTable caption="Supplier POs" rows={d.purchaseOrders ?? []} empty="No issued purchase orders." columns={[
                { label: 'PO #', value: (r: any) => r.number },
                { label: 'Total', value: (r: any) => r.total, render: (r: any) => money(r.total), numeric: true },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
              ]} />
            </Card>
          </>
        )}
      </Loaded>
    </>
  );
}
