'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function FulfilmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/fulfilment/orders/${id}`);
  const warehouses = useData<any[]>('/inventory/lookups');
  const [warehouseId, setWarehouseId] = useState('');
  const [error, setError] = useState('');

  async function runCheck() {
    setError('');
    try {
      await api(`/fulfilment/orders/${id}/check`, { method: 'POST', body: warehouseId ? { warehouseId } : {} });
      state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const order = data.order;
        return (
          <>
            <PageHeader title={`Availability — ${order.number}`}>
              <Link className="btn-secondary" href={`/orders/${id}`}>Open sales order</Link>
              {can('fulfilment:edit') && (
                <>
                  <select aria-label="Warehouse" className="input w-auto" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                    <option value="">Default warehouse</option>
                    {warehouses.data && (warehouses.data as any).warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                  <button type="button" className="btn" onClick={runCheck}>Check stock & reserve</button>
                </>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Order lines">
              <DataTable caption="Order fulfilment lines" rows={data.lines ?? []} empty="Run availability check to compute coverage." columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Ordered', value: (r: any) => r.ordered_qty ?? r.quantity, numeric: true },
                { label: 'Reserved', value: (r: any) => r.reserved_qty ?? 0, numeric: true },
                { label: 'Uncovered', value: (r: any) => r.uncovered_qty ?? 0, numeric: true },
                { label: 'BOM', value: (r: any) => r.bom_version ? `v${r.bom_version}` : '—' },
                { label: 'Status', value: (r: any) => r.status ?? 'pending', render: (r: any) => <Status value={r.status ?? 'pending'} /> },
              ]} />
            </Card>
            <Card title="Material requirements">
              <DataTable caption="Material requirements" rows={data.requirements ?? []} empty="No material requirements yet." columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Required', value: (r: any) => r.required_qty, numeric: true },
                { label: 'Reserved', value: (r: any) => r.reserved_qty, numeric: true },
                { label: 'On order', value: (r: any) => r.on_order_qty, numeric: true },
                { label: 'Shortage', value: (r: any) => r.shortage, numeric: true },
                { label: 'Action', value: () => '', render: (r: any) => can('fulfilment:edit') && Number(r.shortage) > 0 ? (
                  <button type="button" className="link" onClick={() => api(`/fulfilment/requirements/${r.id}/reserve`, { method: 'POST', body: {} }).then(state.reload).catch((e) => setError(e.message))}>Reserve free stock</button>
                ) : null },
              ]} />
            </Card>
            <Card title="Reservations">
              <DataTable caption="Reservations" rows={data.reservations ?? []} empty="No active reservations." columns={[
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Kind', value: (r: any) => r.kind },
                { label: 'Qty', value: (r: any) => r.quantity, numeric: true },
                { label: 'Issued', value: (r: any) => r.issued_qty, numeric: true },
                { label: 'Released', value: (r: any) => r.released_qty, numeric: true },
                { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
                { label: 'Created', value: (r: any) => day(r.created_at) },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
