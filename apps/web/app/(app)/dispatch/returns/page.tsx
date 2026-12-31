'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function SalesReturnsPage() {
  const can = useCan();
  const state = useData<any[]>('/dispatch/returns');
  return (
    <>
      <PageHeader title="Customer sales returns" />
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Sales returns" rows={rows} empty="No customer returns yet." columns={[
              { label: 'Return #', value: (r) => r.number },
              { label: 'SO #', value: (r) => r.sales_order_number },
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Qty', value: (r) => r.quantity, numeric: true },
              { label: 'Reason', value: (r) => r.reason },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'pending_inspection' && can('sales_returns:approve') ? (
                <div className="flex gap-2">
                  <button type="button" className="link" onClick={() => api(`/dispatch/returns/${r.id}/inspect`, { method: 'POST', body: { decision: 'accepted_to_stock' } }).then(state.reload)}>Accept</button>
                  <button type="button" className="link text-red-700" onClick={() => api(`/dispatch/returns/${r.id}/inspect`, { method: 'POST', body: { decision: 'rejected_scrap' } }).then(state.reload)}>Scrap</button>
                </div>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
