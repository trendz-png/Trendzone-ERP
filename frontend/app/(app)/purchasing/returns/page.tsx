'use client';

import Link from 'next/link';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { day, useData } from '@/lib/api';

export default function SupplierReturnsPage() {
  const state = useData<any[]>('/supplier-returns');
  return (
    <>
      <PageHeader title="Supplier returns & replacements" />
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="Supplier returns" rows={rows} empty="No supplier returns yet." columns={[
              { label: 'Return #', value: (r) => r.number, render: (r) => <Link className="link font-semibold" href={`/purchasing/returns/${r.id}`}>{r.number}</Link> },
              { label: 'Supplier', value: (r) => r.supplier_name },
              { label: 'SKU', value: (r) => r.sku },
              { label: 'Qty', value: (r) => r.quantity, numeric: true },
              { label: 'Replacement?', value: (r) => r.replacement_required ? 'Yes' : 'No' },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Date', value: (r) => day(r.created_at) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
