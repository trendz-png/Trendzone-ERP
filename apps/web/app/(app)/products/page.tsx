'use client';

import Link from 'next/link';
import { useState } from 'react';
import { productFields, saveProduct } from '@/components/product-fields';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, EditRecord, Field, Form, Loaded, PageHeader, yesNo } from '@/components/ui';
import { api, money, useData } from '@/lib/api';

const supplierFields = (s: any = {}): Field[] => [
  { name: 'code', label: 'Code', required: true, defaultValue: s.code },
  { name: 'name', label: 'Name', required: true, defaultValue: s.name },
  { name: 'gstin', label: 'GSTIN', defaultValue: s.gstin },
  { name: 'contactPerson', label: 'Contact person', defaultValue: s.contact_person },
  { name: 'phone', label: 'Phone', defaultValue: s.phone },
  { name: 'email', label: 'Email', type: 'email', defaultValue: s.email },
];
const taxFields = (t: any = {}): Field[] => [
  { name: 'code', label: 'Code', required: true, defaultValue: t.code },
  { name: 'name', label: 'Name', required: true, defaultValue: t.name },
  { name: 'hsnCode', label: 'HSN code', defaultValue: t.hsn_code },
  { name: 'gstRate', label: 'GST rate %', required: true, defaultValue: t.gst_rate },
];
const active = (row: any): Field => ({ name: 'isActive', label: 'Status', type: 'select', required: true, defaultValue: String(row.is_active), options: yesNo });

export default function Products() {
  const can = useCan();
  const products = useData<any[]>('/masters/products');
  const taxes = useData<any[]>('/masters/tax-categories');
  const warehouses = useData<any[]>('/masters/warehouses');
  const suppliers = useData<any[]>('/masters/suppliers');
  const lookups = useData('/masters/lookups');
  const [error, setError] = useState('');
  const save = async (path: string, method: string, body: unknown, reload: () => void) => { await api(path, { method, body }); reload(); };
  const units = lookups.data?.units ?? [];
  const warehouseFields = (w: any = {}): Field[] => [
    { name: 'code', label: 'Code', required: true, defaultValue: w.code },
    { name: 'name', label: 'Name', required: true, defaultValue: w.name },
    { name: 'branchId', label: 'Branch', type: 'select', required: true, defaultValue: w.branch_id, options: lookups.data?.branches.map((b: any) => ({ value: b.id, label: b.name })) },
  ];

  return (
    <>
      <PageHeader title="Products, tax and masters" />
      {error && <Alert>{error}</Alert>}
      <Card title="Products">
        <Loaded state={products}>
          {(rows) => (
            <DataTable caption="Products" rows={rows} columns={[
              { label: 'SKU', value: (r) => r.sku, render: (r) => <Link className="link" href={`/products/${r.id}`}>{r.sku}</Link> },
              { label: 'Name', value: (r) => r.name },
              { label: 'Unit', value: (r) => r.unit_code },
              { label: 'Retail', value: (r) => r.retail_price, render: (r) => money(r.retail_price), numeric: true },
              { label: 'Wholesale', value: (r) => r.wholesale_price, render: (r) => money(r.wholesale_price), numeric: true },
              { label: 'Dealer', value: (r) => r.dealer_price, render: (r) => money(r.dealer_price), numeric: true },
              { label: 'Tax', value: (r) => r.tax_code, render: (r) => `${r.tax_code} (${r.gst_rate}%)${r.tax_validated ? '' : ' — not validated'}` },
              { label: 'Status', value: (r) => (r.is_active ? 'Active' : 'Inactive') },
            ]} />
          )}
        </Loaded>
      </Card>
      {can('masters:create') && (
        <Disclosure label="New product">
          <Form submit="Create product" onSubmit={async (v) => { await saveProduct('/masters/products', 'POST', v); products.reload(); }}
            fields={productFields({}, taxes.data, units, suppliers.data)} />
        </Disclosure>
      )}

      <Card title="Tax categories">
        <Loaded state={taxes}>
          {(rows) => (
            <DataTable caption="Tax categories" rows={rows} columns={[
              { label: 'Code', value: (r) => r.code },
              { label: 'Name', value: (r) => r.name },
              { label: 'HSN', value: (r) => r.hsn_code ?? '' },
              { label: 'Rate %', value: (r) => r.gst_rate, numeric: true },
              { label: 'Accountant validation', value: (r) => (r.validated ? 'Validated' : 'Pending'), render: (r) => (
                <span className="flex items-center gap-2">{r.validated ? 'Validated' : 'Pending'}
                  {can('masters:edit') && (
                    <button className="btn-secondary" onClick={() => api(`/masters/tax-categories/${r.id}/validation`, { method: 'PATCH', body: { validated: !r.validated } }).then(() => { setError(''); taxes.reload(); }, (e) => setError(e.message))}>
                      {r.validated ? 'Withdraw' : 'Confirm rate'}
                    </button>
                  )}
                </span>
              ) },
            ]} />
          )}
        </Loaded>
      </Card>
      {can('masters:create') && (
        <Disclosure label="New tax category">
          <Form submit="Create tax category" onSubmit={(v) => save('/masters/tax-categories', 'POST', v, taxes.reload)} fields={taxFields()} />
        </Disclosure>
      )}
      {can('masters:edit') && (
        <EditRecord label="Edit tax category" rows={taxes.data} id={(t) => t.id} title={(t) => `${t.code} — ${t.name}`} form={(t) => (
          <Form keep submit="Save tax category" fields={[...taxFields(t), active(t)]}
            onSubmit={({ isActive, ...v }) => save(`/masters/tax-categories/${t.id}`, 'PATCH', { ...v, isActive: isActive === 'true' }, () => { taxes.reload(); products.reload(); })}>
            <p className="mt-2 text-xs text-slate-500">A new rate or HSN code needs accountant confirmation again. Issued documents keep their values.</p>
          </Form>
        )} />
      )}

      <Card title="Suppliers">
        <Loaded state={suppliers}>
          {(rows) => <DataTable caption="Suppliers" rows={rows} empty="No suppliers yet." columns={[
            { label: 'Code', value: (r) => r.code }, { label: 'Name', value: (r) => r.name }, { label: 'GSTIN', value: (r) => r.gstin ?? '' },
            { label: 'Contact', value: (r) => [r.contact_person, r.phone].filter(Boolean).join(' · ') },
            { label: 'Status', value: (r) => (r.is_active ? 'Active' : 'Inactive') },
          ]} />}
        </Loaded>
      </Card>
      {can('masters:create') && (
        <Disclosure label="New supplier">
          <Form submit="Create supplier" onSubmit={(v) => save('/masters/suppliers', 'POST', v, suppliers.reload)} fields={supplierFields()} />
        </Disclosure>
      )}
      {can('masters:edit') && (
        <EditRecord label="Edit supplier" rows={suppliers.data} id={(s) => s.id} title={(s) => `${s.code} — ${s.name}`} form={(s) => (
          <Form keep submit="Save supplier" fields={[...supplierFields(s), active(s)]}
            onSubmit={({ isActive, ...v }) => save(`/masters/suppliers/${s.id}`, 'PATCH', { ...v, isActive: isActive === 'true' }, suppliers.reload)} />
        )} />
      )}

      <Card title="Warehouses">
        <Loaded state={warehouses}>
          {(rows) => <DataTable caption="Warehouses" rows={rows} empty="No warehouses yet." columns={[{ label: 'Code', value: (r) => r.code }, { label: 'Name', value: (r) => r.name }, { label: 'Branch', value: (r) => r.branch_name }]} />}
        </Loaded>
      </Card>
      {can('masters:create') && (
        <Disclosure label="New warehouse">
          <Form submit="Create warehouse" onSubmit={(v) => save('/masters/warehouses', 'POST', v, warehouses.reload)} fields={warehouseFields()} />
        </Disclosure>
      )}
      {can('masters:edit') && (
        <EditRecord label="Edit warehouse" rows={warehouses.data} id={(w) => w.id} title={(w) => `${w.code} — ${w.name}`} form={(w) => (
          <Form keep submit="Save warehouse" fields={warehouseFields(w)} onSubmit={(v) => save(`/masters/warehouses/${w.id}`, 'PATCH', v, warehouses.reload)} />
        )} />
      )}

      <Card title="Units">
        <p className="text-sm">{units.map((u: any) => `${u.code} — ${u.name}`).join(', ') || 'No units yet.'}</p>
      </Card>
      {can('masters:create') && (
        <Disclosure label="New unit">
          <Form submit="Create unit" onSubmit={(v) => save('/masters/units', 'POST', v, lookups.reload)} fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }]} />
        </Disclosure>
      )}
      {can('masters:edit') && (
        <EditRecord label="Edit unit" rows={units as any[]} id={(u) => u.code} title={(u) => u.code} form={(u) => (
          <Form keep submit="Save unit" onSubmit={(v) => save(`/masters/units/${u.code}`, 'PATCH', v, lookups.reload)} fields={[{ name: 'name', label: 'Name', required: true, defaultValue: u.name }]} />
        )} />
      )}
    </>
  );
}
