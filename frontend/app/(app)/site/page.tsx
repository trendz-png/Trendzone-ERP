'use client';

import { Card, Loaded, PageHeader } from '@/components/ui';
import { useData } from '@/lib/api';

export default function PublicSitePage() {
  const pages = useData<any[]>('/public/pages');
  const catalogue = useData<any[]>('/public/catalogue');
  return (
    <>
      <PageHeader title="Trendz Comfortz — Public Website Preview" />
      <Loaded state={pages}>
        {(rows) => rows.length ? rows.map((p) => (
          <Card key={p.slug} title={p.title}>
            {p.summary && <p className="mb-2 text-sm text-slate-600">{p.summary}</p>}
            <p className="whitespace-pre-wrap text-sm">{p.body}</p>
          </Card>
        )) : <Card><p className="text-sm text-slate-500">No published pages yet. Approve and publish content under CMS & publishing.</p></Card>}
      </Loaded>
      <Card title="Public product catalogue">
        <Loaded state={catalogue}>
          {(items) => items.length ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <div key={item.id} className="rounded border border-slate-200 p-3">
                  <p className="font-semibold text-navy">{item.name}</p>
                  <p className="text-xs text-slate-500">{item.sku} · {item.category ?? 'Comfort'}</p>
                  {item.public_description && <p className="mt-1 text-sm">{item.public_description}</p>}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">No products marked public yet.</p>}
        </Loaded>
      </Card>
    </>
  );
}
