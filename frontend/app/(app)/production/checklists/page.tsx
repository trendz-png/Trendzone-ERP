'use client';

import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Loaded, PageHeader } from '@/components/ui';
import { api, useData } from '@/lib/api';

export default function QcChecklistsPage() {
  const can = useCan();
  const state = useData<any[]>('/qc-checklists');
  const products = useData<any[]>('/masters/products');
  const [name, setName] = useState('');
  const [productId, setProductId] = useState('');
  const [paramName, setParamName] = useState('Dimensions & stitching');
  const [spec, setSpec] = useState('Within tolerance');
  const [error, setError] = useState('');

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api('/qc-checklists', {
        method: 'POST',
        body: { name, ...(productId ? { productId } : {}), items: [{ parameterName: paramName, specification: spec, isMandatory: true }] },
      });
      setName('');
      state.reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <>
      <PageHeader title="Product QC checklists" />
      {can('qc_checklists:create') && (
        <Disclosure label="New QC checklist">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
            {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
            <label className="text-sm font-medium">Checklist name *<input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="text-sm font-medium">Product (optional)<select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All products</option>
              {products.data?.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select></label>
            <label className="text-sm font-medium">Check parameter *<input className="input" required value={paramName} onChange={(e) => setParamName(e.target.value)} /></label>
            <label className="text-sm font-medium">Specification<input className="input" value={spec} onChange={(e) => setSpec(e.target.value)} /></label>
            <div><button className="btn">Create checklist</button></div>
          </form>
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="QC checklists" rows={rows} empty="No checklists yet." columns={[
              { label: 'Name', value: (r) => r.name },
              { label: 'Product', value: (r) => r.sku ?? 'General' },
              { label: 'Items', value: (r) => r.item_count, numeric: true },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
