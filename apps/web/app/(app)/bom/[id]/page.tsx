'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function BomDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const can = useCan();
  const state = useData<any>(`/bom/${id}`);
  const [error, setError] = useState('');

  async function act(path: string, body?: unknown, goNew?: boolean) {
    setError('');
    try {
      const res = await api(path, { method: 'POST', body });
      if (goNew && res?.id) router.push(`/bom/${res.id}`);
      else state.reload();
    } catch (e) { setError((e as Error).message); }
  }

  return (
    <Loaded state={state}>
      {(data) => {
        const b = data.bom ?? data;
        return (
          <>
            <PageHeader title={`${b.sku ?? ''} v${b.version}`}>
              <Status value={b.status} />
              {can('boms:approve') && b.status === 'draft' && (
                <button type="button" className="btn" onClick={() => act(`/bom/${id}/approve`)}>Approve BOM</button>
              )}
              {can('boms:create') && b.status !== 'draft' && (
                <button type="button" className="btn-secondary" onClick={() => act(`/bom/${id}/new-version`, {}, true)}>New version</button>
              )}
            </PageHeader>
            {error && <Alert>{error}</Alert>}
            <Card title="Details">
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div><dt className="text-slate-500">Product</dt><dd>{b.sku} — {b.product_name}</dd></div>
                <div><dt className="text-slate-500">Version</dt><dd>v{b.version}</dd></div>
                <div><dt className="text-slate-500">Approved</dt><dd>{b.approved_at ? day(b.approved_at) : '—'}</dd></div>
              </dl>
              {b.notes && <p className="mt-2 text-sm text-slate-600">{b.notes}</p>}
            </Card>
            <Card title="Components">
              <DataTable caption="BOM components" rows={data.components ?? []} empty="No components." columns={[
                { label: 'Line', value: (r: any) => r.line_no, numeric: true },
                { label: 'SKU', value: (r: any) => r.sku },
                { label: 'Component', value: (r: any) => r.name ?? r.product_name },
                { label: 'Qty per unit', value: (r: any) => r.quantity_per, numeric: true },
                { label: 'Waste %', value: (r: any) => r.waste_pct, numeric: true },
              ]} />
            </Card>
          </>
        );
      }}
    </Loaded>
  );
}
