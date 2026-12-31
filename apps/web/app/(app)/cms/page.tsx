'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function CmsPage() {
  const can = useCan();
  const state = useData<any[]>('/cms/pages');
  const [error, setError] = useState('');

  async function act(id: string, action: string) {
    setError('');
    try { await api(`/cms/pages/${id}/${action}`, { method: 'POST', body: {} }); state.reload(); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <>
      <PageHeader title="CMS & publishing workflow">
        <Link className="btn-secondary" href="/site">Preview public site</Link>
      </PageHeader>
      {error && <Alert>{error}</Alert>}
      {can('cms:create') && (
        <Disclosure label="New page / banner / section">
          <Form submit="Save draft" fields={[
            { name: 'slug', label: 'Slug', required: true },
            { name: 'pageType', label: 'Type', type: 'select', required: true, options: ['home', 'banner', 'page', 'franchise', 'testimonial', 'promotion'].map((v) => ({ value: v, label: v })) },
            { name: 'title', label: 'Title', required: true },
            { name: 'summary', label: 'Summary' },
            { name: 'body', label: 'Body content', type: 'textarea', required: true },
            { name: 'seoTitle', label: 'SEO title' },
            { name: 'seoDescription', label: 'SEO description' },
          ]} onSubmit={async (v) => { await api('/cms/pages', { method: 'POST', body: v }); state.reload(); }} />
        </Disclosure>
      )}
      <Card>
        <Loaded state={state}>
          {(rows) => (
            <DataTable caption="CMS pages" rows={rows} empty="No CMS pages yet." columns={[
              { label: 'Slug', value: (r) => r.slug },
              { label: 'Title', value: (r) => r.title },
              { label: 'Type', value: (r) => r.page_type },
              { label: 'Version', value: (r) => `v${r.current_version}${r.published_version ? ` (live v${r.published_version})` : ''}` },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Updated', value: (r) => day(r.updated_at) },
              { label: 'Actions', value: () => '', render: (r) => (
                <div className="flex flex-wrap gap-2">
                  {r.status === 'draft' && can('cms:submit') && <button type="button" className="link" onClick={() => act(r.id, 'submit')}>Submit</button>}
                  {r.status === 'in_review' && can('cms:approve') && <button type="button" className="link font-semibold" onClick={() => act(r.id, 'approve')}>Approve</button>}
                  {r.status === 'approved' && can('cms:approve') && <button type="button" className="link font-semibold" onClick={() => act(r.id, 'publish')}>Publish</button>}
                  {r.status === 'published' && can('cms:approve') && <button type="button" className="link text-red-700" onClick={() => act(r.id, 'unpublish')}>Unpublish</button>}
                </div>
              ) },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
