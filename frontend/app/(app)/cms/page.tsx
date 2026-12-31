'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Alert, Card, DataTable, Disclosure, Form, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function CmsPage() {
  const can = useCan();
  const state = useData<any[]>('/cms/pages');
  const mediaState = useData<any[]>('/cms/media');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);

  async function act(id: string, action: string) {
    setError('');
    try { await api(`/cms/pages/${id}/${action}`, { method: 'POST', body: {} }); state.reload(); }
    catch (e) { setError((e as Error).message); }
  }

  async function uploadMedia(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fileInput = form.elements.namedItem('file') as HTMLInputElement;
    const titleInput = form.elements.namedItem('title') as HTMLInputElement;
    const altInput = form.elements.namedItem('altText') as HTMLInputElement;
    const file = fileInput.files?.[0];
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (titleInput.value.trim()) fd.append('title', titleInput.value.trim());
      if (altInput.value.trim()) fd.append('altText', altInput.value.trim());
      const res = await fetch('/api/cms/media', { method: 'POST', body: fd, headers: { 'x-requested-with': 'trendzone' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Upload failed');
      form.reset();
      mediaState.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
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
      <Card title="Media library (private storage)">
        {can('cms:create') && (
          <form onSubmit={uploadMedia} className="mb-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-600">Title</label>
              <input name="title" className="input" placeholder="Banner or brochure title" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">Alt text</label>
              <input name="altText" className="input" placeholder="Image description" />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-600">File (PDF/PNG/JPG)</label>
              <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" required className="block text-sm" />
            </div>
            <button type="submit" disabled={uploading} className="btn-primary">{uploading ? 'Uploading…' : 'Upload media'}</button>
          </form>
        )}
        <Loaded state={mediaState}>
          {(rows) => (
            <DataTable caption="CMS media" rows={rows} empty="No media uploaded yet." columns={[
              { label: 'Title', value: (r) => r.title },
              { label: 'File', value: (r) => r.filename },
              { label: 'Type', value: (r) => r.mime_type },
              { label: 'Size', value: (r) => `${Math.max(1, Math.round((r.size_bytes ?? 0) / 1024))} KB` },
              { label: 'Uploaded', value: (r) => day(r.uploaded_at) },
              { label: 'Download', value: () => '', render: (r) => <a className="link" href={`/api/cms/media/${r.id}/download`}>Download</a> },
            ]} />
          )}
        </Loaded>
      </Card>
    </>
  );
}
