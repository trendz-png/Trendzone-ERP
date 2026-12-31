'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function RequisitionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/purchasing/requisitions/${id}`);
  const [error, setError] = useState('');

  async function cancel() {
    setError('');
    try {
      await api(`/purchasing/requisitions/${id}/cancel`, { method: 'POST', body: { remarks: 'Cancelled from UI' } });
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const pr = data.requisition ?? data;
        return (
          <>
            <PageHeader title={pr.number}>
              <Status value={pr.status} />
              <a className="btn-secondary" href={`/api/purchasing/requisitions/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/purchasing/requisitions/${id}/export?format=xlsx`}>Excel</a>
              {can('requisitions:cancel') && pr.status === 'open' && (
                <button type="button" className="btn-secondary" onClick={cancel}>Cancel</button>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Summary">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-slate-500">Source</dt><dd>{pr.source}</dd></div>
                <div><dt className="text-slate-500">Required by</dt><dd>{day(pr.required_by)}</dd></div>
                <div><dt className="text-slate-500">Created</dt><dd>{day(pr.created_at)}</dd></div>
              </dl>
              {pr.notes && <p className="mt-2 text-sm text-slate-600">{pr.notes}</p>}
            </Card>
            <Card title="Lines">
              <DataTable caption="Requisition lines" rows={data.lines ?? []} empty="No lines." columns={[
                { label: 'Line', value: (r: any) => r.line_no, numeric: true },
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Item', value: (r: any) => r.product_name },
                { label: 'Qty', value: (r: any) => r.quantity, numeric: true },
                { label: 'Cancelled', value: (r: any) => r.cancelled_qty ?? 0, numeric: true },
              ]} />
            </Card>
            {!!data.sources?.length && (
              <Card title="Sales order traceability">
                <DataTable caption="Requisition sources" rows={data.sources} columns={[
                  { label: 'Sales order', value: (r: any) => r.order_number ?? '—', render: (r: any) => r.sales_order_id ? <Link className="link" href={`/orders/${r.sales_order_id}`}>{r.order_number}</Link> : '—' },
                  { label: 'SKU', value: (r: any) => r.sku ?? '—' },
                  { label: 'Qty', value: (r: any) => r.quantity, numeric: true },
                  { label: 'Fulfilled', value: (r: any) => r.fulfilled_qty, numeric: true },
                ]} />
              </Card>
            )}
          </>
        );
      }}
    </Loaded>
  );
}
