'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function ReceiptDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const state = useData<any>(`/receipts/${id}`);
  const [error, setError] = useState('');

  async function cancel() {
    setError('');
    try { await api(`/receipts/${id}/cancel`, { method: 'POST', body: { remarks: 'Cancelled from UI' } }); state.reload(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const g = data.receipt ?? data;
        return (
          <>
            <PageHeader title={g.number}>
              <Status value={g.status} />
              <Link className="btn-secondary" href={`/purchasing/orders/${g.purchase_order_id}`}>Open PO</Link>
              <a className="btn-secondary" href={`/api/receipts/${id}/export?format=pdf`}>PDF</a>
              <a className="btn-secondary" href={`/api/receipts/${id}/export?format=xlsx`}>Excel</a>
              {can('receipts:cancel') && g.status === 'posted' && <button type="button" className="btn-secondary" onClick={cancel}>Cancel</button>}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Summary">
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Supplier</dt><dd>{g.supplier_name}</dd></div>
                <div><dt className="text-slate-500">PO #</dt><dd>{g.po_number}</dd></div>
                <div><dt className="text-slate-500">Received on</dt><dd>{day(g.received_on)}</dd></div>
                <div><dt className="text-slate-500">Delivery note</dt><dd>{g.delivery_note_no ?? '—'}</dd></div>
              </dl>
            </Card>
            <Card title="Received lines">
              <DataTable caption="GRN lines" rows={data.lines ?? []} columns={[
                { label: 'Line', value: (r: any) => r.line_no, numeric: true },
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Batch', value: (r: any) => r.batch_no || '—' },
                { label: 'Condition', value: (r: any) => r.condition },
                { label: 'Received', value: (r: any) => r.quantity, numeric: true },
                { label: 'Accepted', value: (r: any) => r.accepted_qty, numeric: true },
                { label: 'Rejected', value: (r: any) => r.rejected_qty, numeric: true },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
