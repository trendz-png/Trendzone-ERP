'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData, when } from '@/lib/api';

export default function ShipmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const state = useData<any>(`/dispatch/shipments/${id}`);
  const [status, setStatus] = useState('delivered');
  const [recipient, setRecipient] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  async function addAttempt(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api(`/dispatch/shipments/${id}/attempts`, { method: 'POST', body: { status, ...(recipient ? { recipientName: recipient } : {}), ...(reason ? { reason } : {}) } });
      setRecipient(''); setReason(''); state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(s) => (
        <>
          <PageHeader title={s.number}>
            <Status value={s.status} />
            <a className="btn-secondary" href={`/api/dispatch/shipments/${id}/export?doc=delivery_challan&format=pdf`}>Challan PDF</a>
            <a className="btn-secondary" href={`/api/dispatch/shipments/${id}/export?doc=packing_list&format=pdf`}>Packing PDF</a>
            <a className="btn-secondary" href={`/api/dispatch/shipments/${id}/export?doc=eway_bill_info&format=pdf`}>E-way bill PDF</a>
          </PageHeader>
          {error && <Alert>{error}</Alert>}
          <Card title="Record delivery attempt">
            <form onSubmit={addAttempt} className="grid gap-3 sm:grid-cols-4">
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="in_transit">In transit</option>
                <option value="delivered">Delivered</option>
                <option value="failed">Failed delivery</option>
                <option value="returned">Returned</option>
              </select>
              <input className="input" placeholder="Recipient name" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
              <input className="input" placeholder="Reason / notes" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button className="btn">Save attempt</button>
            </form>
          </Card>
          <Card title="Shipment lines">
            <DataTable caption="Shipment lines" rows={s.lines ?? []} columns={[
              { label: 'SKU', value: (r: any) => r.sku },
              { label: 'Item', value: (r: any) => r.product_name },
              { label: 'Batch', value: (r: any) => r.batch_no || '—' },
              { label: 'Qty', value: (r: any) => r.quantity, numeric: true },
            ]} />
          </Card>
          <Card title="Delivery attempts & POD">
            <DataTable caption="Delivery attempts" rows={s.attempts ?? []} empty="No delivery attempts recorded yet." columns={[
              { label: '#', value: (r: any) => r.attempt_no, numeric: true },
              { label: 'Status', value: (r: any) => r.status, render: (r: any) => <Status value={r.status} /> },
              { label: 'Recipient', value: (r: any) => r.recipient_name ?? '—' },
              { label: 'Reason', value: (r: any) => r.reason ?? '—' },
              { label: 'When', value: (r: any) => when(r.attempted_at) },
              { label: 'POD', value: () => '', render: (r: any) => r.pod_storage_key ? <a className="link" href={`/api/dispatch/shipments/${id}/pod/${r.id}`}>Download</a> : '—' },
            ]} />
          </Card>
        </>
      )}
    </Loaded>
  );
}
