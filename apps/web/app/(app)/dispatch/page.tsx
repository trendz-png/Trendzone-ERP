'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function DispatchPage() {
  const can = useCan();
  const queue = useData<any[]>('/dispatch/queue');
  const packing = useData<any[]>('/dispatch/packing-lists');
  const shipments = useData<any[]>('/dispatch/shipments');
  const [packOrderId, setPackOrderId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [transporter, setTransporter] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [error, setError] = useState('');
  const lookups = useData<any>('/inventory/lookups');
  const orderDetail = useData<any>(packOrderId ? `/sales-orders/${packOrderId}` : null);
  const [qtys, setQtys] = useState<Record<string, string>>({});

  async function createPack(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const lines = (orderDetail.data?.lines ?? [])
      .filter((l: any) => qtys[l.id] && Number(qtys[l.id]) > 0)
      .map((l: any) => ({ salesOrderLineId: l.id, quantity: qtys[l.id] }));
    try {
      await api('/dispatch/packing-lists', { method: 'POST', body: { salesOrderId: packOrderId, warehouseId, lines } });
      setPackOrderId(''); setQtys({}); queue.reload(); packing.reload();
    } catch (err) { setError((err as Error).message); }
  }

  async function releaseShipment(packingListId: string) {
    setError('');
    try {
      await api('/dispatch/shipments', { method: 'POST', body: { packingListId, ...(transporter ? { transporter } : {}), ...(vehicleNo ? { vehicleNo } : {}) } });
      queue.reload(); packing.reload(); shipments.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Packing & dispatch">
        <Link className="btn-secondary" href="/dispatch/returns">Sales returns</Link>
      </PageHeader>
      {error && <Alert>{error}</Alert>}
      {can('packing:create') && (
        <Disclosure label="Pack approved sales order">
          <form onSubmit={createPack}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Sales order *<select className="input" required value={packOrderId} onChange={(e) => setPackOrderId(e.target.value)}>
                <option value="">Select…</option>
                {queue.data?.map((o) => <option key={o.id} value={o.id}>{o.number} — {o.customer_name}</option>)}
              </select></label>
              <label className="text-sm font-medium">Warehouse *<select className="input" required value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Select…</option>
                {lookups.data?.warehouses?.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select></label>
            </div>
            {orderDetail.data?.lines && (
              <div className="mt-3 space-y-2">
                {orderDetail.data.lines.map((l: any) => (
                  <div key={l.id} className="flex items-center gap-3 text-sm">
                    <span className="w-64">{l.sku} (ordered {l.quantity})</span>
                    <input className="input w-36" placeholder="Qty to pack" value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}
            <button className="btn mt-3" disabled={!packOrderId}>Create packing list</button>
          </form>
        </Disclosure>
      )}
      <Card title="Packing lists">
        <div className="mb-3 flex flex-wrap gap-2">
          <input className="input max-w-xs" placeholder="Transporter (for release)" value={transporter} onChange={(e) => setTransporter(e.target.value)} />
          <input className="input max-w-xs" placeholder="Vehicle #" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
        </div>
        <Loaded state={packing}>
          {(rows) => (
            <DataTable caption="Packing lists" rows={rows} empty="No packing lists yet." columns={[
              { label: 'PL #', value: (r) => r.number },
              { label: 'SO #', value: (r) => r.sales_order_number },
              { label: 'Warehouse', value: (r) => r.warehouse_code },
              { label: 'Qty', value: (r) => r.total_qty, numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'packed' && can('shipments:create') ? (
                <button type="button" className="btn" onClick={() => releaseShipment(r.id)}>Release shipment</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Shipments">
        <Loaded state={shipments}>
          {(rows) => (
            <DataTable caption="Shipments" rows={rows} empty="No shipments yet." columns={[
              { label: 'Shipment #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/dispatch/shipments/${r.id}`}>{r.number}</Link> },
              { label: 'SO #', value: (r) => r.sales_order_number },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Qty', value: (r) => r.total_qty, numeric: true },
              { label: 'Date', value: (r) => day(r.dispatch_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
