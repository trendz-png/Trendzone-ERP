'use client';

import { useCan } from '@/components/shell';
import { Card, DataTable, Loaded, PageHeader, Status } from '@/components/ui';
import { api, day, useData } from '@/lib/api';

export default function PortalsAdminPage() {
  const can = useCan();
  const memberships = useData<any[]>('/portals/admin/memberships');
  const notifications = useData<any[]>(can('notifications_admin:view') ? '/notifications-admin' : null);
  return (
    <>
      <PageHeader title="External portal access & notification logs" />
      <Card title="Portal memberships">
        <Loaded state={memberships}>
          {(rows) => (
            <DataTable caption="Portal memberships" rows={rows} empty="No external portal accounts linked yet." columns={[
              { label: 'User', value: (r) => r.email },
              { label: 'Portal', value: (r) => r.portal_type },
              { label: 'Organization', value: (r) => r.customer_name ?? r.supplier_name ?? '—' },
              { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
              { label: 'Action', value: () => '', render: (r) => r.status === 'active' && can('portals:approve') ? (
                <button type="button" className="link text-red-700" onClick={() => api(`/portals/admin/memberships/${r.id}/revoke`, { method: 'POST' }).then(memberships.reload)}>Revoke</button>
              ) : null },
            ]} />
          )}
        </Loaded>
      </Card>
      {can('notifications_admin:view') && (
        <Card title="Notification delivery queue & logs (NTF-01)">
          <Loaded state={notifications}>
            {(rows) => (
              <DataTable caption="Notification deliveries" rows={rows} empty="No queued deliveries yet." columns={[
                { label: 'Event', value: (r) => r.event_key },
                { label: 'Recipient', value: (r) => r.recipient_email },
                { label: 'Channel', value: (r) => r.channel },
                { label: 'Subject', value: (r) => r.subject },
                { label: 'Status', value: (r) => r.status, render: (r) => <Status value={r.status} /> },
                { label: 'Date', value: (r) => day(r.created_at) },
              ]} />
            )}
          </Loaded>
        </Card>
      )}
    </>
  );
}
