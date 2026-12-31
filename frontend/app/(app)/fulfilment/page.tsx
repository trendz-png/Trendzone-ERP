'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function FulfilmentPage() {
  const can = useCan();
  const orders = useData<any[]>('/fulfilment/orders');
  const shortages = useData<any[]>('/fulfilment/shortages');
  const [selected, setSelected] = useState<string[]>([]);
  const [requiredBy, setRequiredBy] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function raiseRequisition() {
    setError('');
    setInfo('');
    try {
      const res = await api('/purchasing/requisitions/from-shortages', {
        method: 'POST',
        body: { requirementIds: selected, requiredBy },
      });
      setInfo(`Created requisition ${res.number ?? ''}`);
      setSelected([]);
      shortages.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <>
      <PageHeader title="Availability & shortages" />
      {error && <Alert>{error}</Alert>}
      {info && <Alert tone="info">{info}</Alert>}
      <Card title="Approved sales orders">
        <Loaded state={orders}>
          {(rows) => (
            <DataTable caption="Fulfilment orders" rows={rows} empty="No approved orders awaiting availability check." columns={[
              { label: 'Sales order', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/fulfilment/${r.id}`}>{r.number}</Link> },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Due date', value: (r) => day(r.due_date) },
              { label: 'Handoff', value: (r) => r.handoff_status ?? 'awaiting_availability_check', render: (r) => <Status value={r.handoff_status ?? 'awaiting_availability_check'} /> },
              { label: 'Short lines', value: (r) => r.short_lines ?? 0, numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Open material shortages">
        <Loaded state={shortages}>
          {(rows) => (
            <>
              <DataTable caption="Material shortages" rows={rows} empty="No open shortages." columns={[
                { label: 'Pick', value: (r) => r.id, render: (r) => can('requisitions:create') ? (
                  <input type="checkbox" checked={selected.includes(r.id)}
                    onChange={(e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))} />
                ) : null },
                { label: 'Sales order', value: (r) => r.sales_order_number, render: (r) => <Link className="link" href={`/fulfilment/${r.sales_order_id}`}>{r.sales_order_number}</Link> },
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Required', value: (r) => r.required_qty, numeric: true },
                { label: 'Reserved', value: (r) => r.reserved_qty, numeric: true },
                { label: 'On order', value: (r) => r.on_order_qty, numeric: true },
                { label: 'Shortage', value: (r) => r.shortage, render: (r) => <strong className="text-red-700">{r.shortage}</strong>, numeric: true },
              ]} />
              {can('requisitions:create') && selected.length > 0 && (
                <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
                  <label className="text-sm font-medium">Required by
                    <input type="date" className="input" value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} />
                  </label>
                  <button type="button" className="btn" onClick={raiseRequisition}>Create requisition for {selected.length} line(s)</button>
                </div>
              )}
            </>
          )}
        </Loaded>
      </Card>
    </>
  );
}
