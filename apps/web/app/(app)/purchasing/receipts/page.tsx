'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function ReceiptsPage() {
  const can = useCan();
  const state = useData<any[]>('/receipts');
  const pos = useData<any[]>('/purchase-orders');
  const [poId, setPoId] = useState('');
  const poDetail = useData<any>(poId ? `/purchase-orders/${poId}` : null);
  const [receivedOn, setReceivedOn] = useState(new Date().toISOString().slice(0, 10));
  const [deliveryNoteNo, setDeliveryNoteNo] = useState('');
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [batches, setBatches] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  async function createGrn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const lines = (poDetail.data?.lines ?? [])
      .filter((l: any) => qtys[l.id] && Number(qtys[l.id]) > 0)
      .map((l: any) => ({ poLineId: l.id, quantity: qtys[l.id], ...(batches[l.id] ? { batchNo: batches[l.id] } : {}), condition: 'good' }));
    try {
      await api('/receipts', {
        method: 'POST',
        body: { purchaseOrderId: poId, receivedOn, ...(deliveryNoteNo ? { deliveryNoteNo } : {}), lines },
      });
      setPoId('');
      setQtys({});
      setBatches({});
      setDeliveryNoteNo('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Goods receipt notes (GRN)" />
      {can('receipts:create') && (
        <Disclosure label="Record goods receipt">
          <form onSubmit={createGrn}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">Issued PO *
                <select className="input" required value={poId} onChange={(e) => setPoId(e.target.value)}>
                  <option value="">Select…</option>
                  {pos.data?.filter((p) => ['issued', 'partially_received'].includes(p.status)).map((p) => (
                    <option key={p.id} value={p.id}>{p.number} — {p.supplier_name}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium">Received on *
                <input type="date" className="input" required value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
              </label>
              <label className="text-sm font-medium">Delivery note #
                <input className="input" value={deliveryNoteNo} onChange={(e) => setDeliveryNoteNo(e.target.value)} />
              </label>
            </div>
            {poDetail.data?.lines && (
              <div className="mt-3 space-y-2">
                {poDetail.data.lines.map((l: any) => (
                  <div key={l.id} className="grid gap-2 text-sm sm:grid-cols-4 items-center">
                    <span className="sm:col-span-2">{l.sku} — ordered {l.quantity}, received {l.received_qty}</span>
                    <input className="input" placeholder="Qty received" value={qtys[l.id] ?? ''}
                      onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                    <input className="input" placeholder="Batch / lot" value={batches[l.id] ?? ''}
                      onChange={(e) => setBatches({ ...batches, [l.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}
            <button className="btn mt-3" disabled={!poId}>Post GRN to quarantine</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Goods receipts" rows={rows} empty="No goods receipts yet." columns={[
              { label: 'GRN #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/receipts/${r.id}`}>{r.number}</Link> },
              { label: 'PO #', value: (r) => r.po_number },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Received on', value: (r) => day(r.received_on) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
