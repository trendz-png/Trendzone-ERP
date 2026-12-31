'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader } from '@/components/ui';
import { money, useData, words } from '@/lib/api';

const PANELS = [
  ['ordersByStatus', 'Sales orders by status'],
  ['approvedByChannel', 'Approved order value by channel'],
  ['quotationsByStatus', 'Quotations by status'],
  ['leadsByStatus', 'Leads by status'],
  ['purchaseOrdersByStatus', 'Purchase orders by status'],
  ['requisitionsByStatus', 'Purchase requisitions by status'],
  ['invoicesByStatus', 'Supplier invoices by status'],
  ['workOrdersByStatus', 'Work orders by status'],
  ['stockSummary', 'Stock balances by status'],
];

export default function Dashboard() {
  const state = useData<Record<string, any[]>>('/dashboard');
  return (
    <>
      <PageHeader title="Dashboard" />
      <Loaded state={state}>
        {(data) => {
          const panels = PANELS.filter(([key]) => data[key]);
          const qcCount = data.pendingInspections?.[0]?.count;
          const reorderCount = data.reorderAlerts?.[0]?.count;
          const finalQcCount = data.pendingFinalQc?.[0]?.count;
          if (!panels.length && qcCount === undefined && reorderCount === undefined && finalQcCount === undefined) {
            return <Card><p className="text-sm">No dashboard figures are available for your role yet.</p></Card>;
          }
          return (
            <>
              {(qcCount !== undefined || reorderCount !== undefined || finalQcCount !== undefined) && (
                <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {qcCount !== undefined && (
                    <Link href="/purchasing/inspections" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-teal">
                      <p className="text-xs uppercase text-slate-500">Pending incoming QC</p>
                      <p className="mt-1 text-2xl font-bold text-navy">{qcCount}</p>
                    </Link>
                  )}
                  {finalQcCount !== undefined && (
                    <Link href="/production/qc" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-teal">
                      <p className="text-xs uppercase text-slate-500">Pending final QC</p>
                      <p className="mt-1 text-2xl font-bold text-navy">{finalQcCount}</p>
                    </Link>
                  )}
                  {reorderCount !== undefined && (
                    <Link href="/inventory/reorder" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-teal">
                      <p className="text-xs uppercase text-slate-500">Reorder alerts</p>
                      <p className={`mt-1 text-2xl font-bold ${reorderCount > 0 ? 'text-red-700' : 'text-navy'}`}>{reorderCount}</p>
                    </Link>
                  )}
                </div>
              )}
              <div className="grid gap-4 lg:grid-cols-2">
                {panels.map(([key, title]) => (
                  <Card key={key} title={title}>
                    <DataTable caption={title} rows={data[key]} empty="No records yet." columns={[
                      { label: 'Group', value: (r: any) => words(r.label) },
                      ...(data[key].some((r) => r.count !== undefined) ? [{ label: 'Count', value: (r: any) => r.count, numeric: true }] : []),
                      ...(data[key].some((r) => r.quantity !== undefined) ? [{ label: 'Qty', value: (r: any) => r.quantity, numeric: true }] : []),
                      ...(data[key].some((r) => r.value !== undefined) ? [{ label: 'Value', value: (r: any) => r.value, render: (r: any) => money(r.value), numeric: true }] : []),
                    ]} />
                  </Card>
                ))}
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
