'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, money, useData, when } from '@/lib/api';

export default function InventoryPage() {
  const can = useCan();
  const [tab, setTab] = useState<'balances' | 'ledger' | 'aging' | 'bins'>('balances');
  const stock = useData<any[]>('/inventory/stock');
  const ledger = useData<any[]>(tab === 'ledger' ? '/inventory/ledger' : null);
  const aging = useData<any[]>(tab === 'aging' ? '/inventory/aging' : null);
  const bins = useData<any[]>(tab === 'bins' ? '/inventory/bins' : null);
  const lookups = useData<any>('/inventory/lookups');
  const [scanCode, setScanCode] = useState('');
  const [scanResult, setScanResult] = useState<any>(null);
  const [scanError, setScanError] = useState('');

  async function runScan(e: React.FormEvent) {
    e.preventDefault();
    setScanError('');
    setScanResult(null);
    try {
      setScanResult(await api(`/inventory/scan?code=${encodeURIComponent(scanCode.trim())}`));
    } catch (err) { setScanError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Inventory & stock ledger">
        <Link className="btn-secondary" href="/inventory/reorder">Reorder alerts</Link>
        <Link className="btn-secondary" href="/inventory/transfers">Transfers</Link>
        <Link className="btn-secondary" href="/inventory/adjustments">Adjustments</Link>
        {can('stock:export') && <a className="btn-secondary" href="/api/inventory/stock/export?format=xlsx">Stock Excel</a>}
        {can('stock:export') && <a className="btn-secondary" href="/api/inventory/ledger/export?format=xlsx">Ledger Excel</a>}
      </PageHeader>
      <Card title="Barcode / QR scan lookup">
        <form onSubmit={runScan} className="flex flex-wrap gap-2">
          <input className="input max-w-sm" placeholder="Scan or enter SKU, barcode, or bin code…" value={scanCode} onChange={(e) => setScanCode(e.target.value)} />
          <button className="btn">Look up</button>
          {scanResult?.product && (
            <a className="btn-secondary" href={`/api/inventory/labels?kind=products&ids=${scanResult.product.id}`}>Print label PDF</a>
          )}
        </form>
        {scanError && <Alert>{scanError}</Alert>}
        {scanResult && (
          <pre className="mt-2 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(scanResult, null, 2)}</pre>
        )}
      </Card>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['balances', 'ledger', 'aging', 'bins'] as const).map((t) => (
          <button key={t} type="button" className={tab === t ? 'btn' : 'btn-secondary'} onClick={() => setTab(t)}>
            {t === 'balances' ? 'Stock balances' : t === 'ledger' ? 'Stock ledger' : t === 'aging' ? 'Aging' : 'Warehouse bins'}
          </button>
        ))}
      </div>
      {tab === 'balances' && (
        <Card title="Stock balances">
          <Loaded state={stock}>
            {(rows) => (
              <DataTable caption="Stock balances" rows={rows} empty="No stock balances yet." columns={[
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Item', value: (r) => r.name },
                { label: 'Warehouse', value: (r) => r.warehouse_code },
                { label: 'On hand', value: (r) => r.on_hand, numeric: true },
                { label: 'Reserved', value: (r) => r.reserved, numeric: true },
                { label: 'Free', value: (r) => r.free, numeric: true },
                { label: 'Quarantine', value: (r) => r.quarantine, numeric: true },
                { label: 'Rejected', value: (r) => r.rejected, numeric: true },
                { label: 'Avg cost', value: (r) => r.average_cost, render: (r) => money(r.average_cost), numeric: true },
                { label: 'Value', value: (r) => r.value, render: (r) => money(r.value), numeric: true },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
      {tab === 'ledger' && (
        <Card title="Immutable stock ledger">
          <Loaded state={ledger}>
            {(rows) => (
              <DataTable caption="Stock ledger" rows={rows} empty="No ledger movements yet." columns={[
                { label: 'When', value: (r) => when(r.at) },
                { label: 'Type', value: (r) => r.txn_type, render: (r) => <Status value={r.txn_type} /> },
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Warehouse', value: (r) => r.warehouse_name },
                { label: 'Status', value: (r) => r.stock_status, render: (r) => <Status value={r.stock_status} /> },
                { label: 'Qty', value: (r) => r.quantity, numeric: true },
                { label: 'Value', value: (r) => r.value, render: (r) => money(r.value), numeric: true },
                { label: 'Reference', value: (r) => r.reference_type },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
      {tab === 'aging' && (
        <Card title="Stock aging">
          <Loaded state={aging}>
            {(rows) => (
              <DataTable caption="Stock aging" rows={rows} empty="No stock on hand." columns={[
                { label: 'SKU', value: (r) => r.sku },
                { label: 'Warehouse', value: (r) => r.warehouse_name },
                { label: 'Batch', value: (r) => r.batch_no || '—' },
                { label: 'First in', value: (r) => day(r.first_in_at) },
                { label: 'Age (days)', value: (r) => r.age_days ?? 0, numeric: true },
                { label: 'Bucket', value: (r) => r.bucket ?? '—' },
                { label: 'Qty', value: (r) => r.quantity, numeric: true },
                { label: 'Value', value: (r) => r.value, render: (r) => money(r.value), numeric: true },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
      {tab === 'bins' && (
        <Card title="Warehouse bins">
          {can('stock:create') && (
            <Disclosure label="Add bin">
              <Form submit="Create bin" fields={[
                { name: 'warehouseId', label: 'Warehouse', type: 'select', required: true, options: lookups.data?.warehouses?.map((w: any) => ({ value: w.id, label: w.name })) },
                { name: 'code', label: 'Bin code', required: true },
                { name: 'name', label: 'Name' },
              ]} onSubmit={async (v) => { await api('/inventory/bins', { method: 'POST', body: v }); bins.reload(); }} />
            </Disclosure>
          )}
          <Loaded state={bins}>
            {(rows) => (
              <DataTable caption="Warehouse bins" rows={rows} empty="No bins defined." columns={[
                { label: 'Warehouse', value: (r) => r.warehouse_name },
                { label: 'Code', value: (r) => r.code },
                { label: 'Name', value: (r) => r.name ?? '—' },
                { label: 'Active', value: (r) => r.is_active ? 'Yes' : 'No' },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
    </>
  );
}
