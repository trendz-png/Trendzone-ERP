'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData } from '@/lib/api';

export default function SupplierInvoicesPage() {
  const can = useCan();
  const state = useData<any[]>('/supplier-invoices');
  const pos = useData<any[]>('/purchase-orders');
  const [poId, setPoId] = useState('');
  const poDetail = useData<any>(poId ? `/purchase-orders/${poId}` : null);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  const [billedTotal, setBilledTotal] = useState('');
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const lines = (poDetail.data?.lines ?? [])
      .filter((l: any) => qtys[l.id] && Number(qtys[l.id]) > 0)
      .map((l: any) => ({ poLineId: l.id, quantity: qtys[l.id], unitPrice: prices[l.id] ?? String(l.unit_price) }));
    try {
      await api('/supplier-invoices', {
        method: 'POST',
        body: { purchaseOrderId: poId, supplierInvoiceNo, invoiceDate, dueDate, billedTotal, lines },
      });
      setPoId('');
      setSupplierInvoiceNo('');
      setBilledTotal('');
      setQtys({});
      setPrices({});
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Supplier invoices & 3-way match" />
      {can('supplier_invoices:create') && (
        <Disclosure label="Record supplier invoice">
          <form onSubmit={createInvoice}>
            {error && <Alert>{error}</Alert>}
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="text-sm font-medium">Purchase order *
                <select className="input" required value={poId} onChange={(e) => setPoId(e.target.value)}>
                  <option value="">Select…</option>
                  {pos.data?.filter((p) => ['issued', 'partially_received', 'received', 'closed'].includes(p.status)).map((p) => (
                    <option key={p.id} value={p.id}>{p.number} — {p.supplier_name}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-medium">Supplier inv # *
                <input className="input" required value={supplierInvoiceNo} onChange={(e) => setSupplierInvoiceNo(e.target.value)} />
              </label>
              <label className="text-sm font-medium">Invoice date *
                <input type="date" className="input" required value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </label>
              <label className="text-sm font-medium">Due date *
                <input type="date" className="input" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <label className="text-sm font-medium">Billed total *
                <input className="input" required value={billedTotal} onChange={(e) => setBilledTotal(e.target.value)} />
              </label>
            </div>
            {poDetail.data?.lines && (
              <div className="mt-3 space-y-2">
                {poDetail.data.lines.map((l: any) => (
                  <div key={l.id} className="grid gap-2 text-sm sm:grid-cols-4 items-center">
                    <span className="sm:col-span-2">{l.sku} — PO {l.quantity} @ {money(l.unit_price)} (acc {l.accepted_qty})</span>
                    <input className="input" placeholder="Invoiced qty" value={qtys[l.id] ?? ''}
                      onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                    <input className="input" placeholder="Unit price" value={prices[l.id] ?? String(l.unit_price)}
                      onChange={(e) => setPrices({ ...prices, [l.id]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}
            <button className="btn mt-3" disabled={!poId}>Save draft invoice</button>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Supplier invoices" rows={rows} empty="No supplier invoices yet." columns={[
              { label: 'Invoice #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/invoices/${r.id}`}>{r.number}</Link> },
              { label: 'Supplier inv #', value: (r) => r.supplier_invoice_no },
              { label: 'PO #', value: (r) => r.po_number },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'Billed total', value: (r) => r.billed_total, render: (r) => money(r.billed_total), numeric: true },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Due', value: (r) => day(r.due_date) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
