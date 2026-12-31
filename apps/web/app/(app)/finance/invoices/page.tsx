'use client';

import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function SalesInvoicesPage() {
  const can = useCan();
  const state = useData<any[]>('/finance/sales-invoices');
  const creditNotes = useData<any[]>('/finance/credit-notes');
  const orders = useData<any[]>('/sales-orders?status=approved');
  const [salesOrderId, setSalesOrderId] = useState('');
  const orderDetail = useData<any>(salesOrderId ? `/sales-orders/${salesOrderId}` : null);
  const [invoiceType, setInvoiceType] = useState('tax_invoice');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const lines = (orderDetail.data?.lines ?? [])
      .filter((l: any) => qtys[l.id] && Number(qtys[l.id]) > 0)
      .map((l: any) => ({ salesOrderLineId: l.id, quantity: qtys[l.id] }));
    try {
      await api('/finance/sales-invoices', { method: 'POST', body: { invoiceType, salesOrderId, dueDate, lines } });
      setSalesOrderId(''); setQtys({}); state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Sales billing & credit notes" />
      {error && <Alert>{error}</Alert>}
      {can('sales_invoices:create') && (
        <Disclosure label="New sales invoice / proforma">
          <form onSubmit={create}>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-medium">Type<select className="input" value={invoiceType} onChange={(e) => setInvoiceType(e.target.value)}>
                <option value="tax_invoice">Tax invoice</option>
                <option value="proforma">Proforma</option>
                <option value="exempt">Exempt</option>
                <option value="non_gst">Non-GST</option>
              </select></label>
              <label className="text-sm font-medium">Sales order *<select className="input" required value={salesOrderId} onChange={(e) => setSalesOrderId(e.target.value)}>
                <option value="">Select…</option>
                {orders.data?.map((o) => <option key={o.id} value={o.id}>{o.number} — {o.customer_name}</option>)}
              </select></label>
              <label className="text-sm font-medium">Due date *<input type="date" className="input" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
            </div>
            {orderDetail.data?.lines && (
              <div className="mt-3 space-y-2">
                {orderDetail.data.lines.map((l: any) => (
                  <div key={l.id} className="flex items-center gap-3 text-sm">
                    <span className="w-64">{l.sku} (ordered {l.quantity})</span>
                    <input className="input w-36" placeholder="Qty to invoice" value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}
            <button className="btn mt-3" disabled={!salesOrderId}>Issue invoice</button>
          </form>
        </Disclosure>
      )}
      <Card title="Sales invoices">
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Sales invoices" rows={rows} empty="No sales invoices yet." columns={[
              { label: 'Invoice #', value: (r) => r.number },
              { label: 'Type', value: (r) => r.invoice_type },
              { label: 'SO #', value: (r) => r.sales_order_number },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Balance due', value: (r) => r.balance_due, render: (r) => money(r.balance_due), numeric: true },
              { label: 'Due', value: (r) => day(r.due_date) },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
      <Card title="Credit notes">
        <Loaded state={creditNotes}>
          {(rows) => (
            <DataTable caption="Credit notes" rows={rows} empty="No credit notes yet." columns={[
              { label: 'CN #', value: (r) => r.number },
              { label: 'Invoice #', value: (r) => r.invoice_number },
              { label: 'Customer', value: (r) => r.customer_name },
              { label: 'Total', value: (r) => r.total, render: (r) => money(r.total), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
