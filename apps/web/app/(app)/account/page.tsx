'use client';

import { useState } from 'react';
import { useMe } from '@/components/shell';
import { Alert, Card, Form, PageHeader } from '@/components/ui';
import { api, words } from '@/lib/api';

export default function Account() {
  const me = useMe();
  const [mfa, setMfa] = useState<{ secret: string; uri: string }>();
  const [error, setError] = useState('');
  return (
    <>
      <PageHeader title="My account" />
      <Card><p className="text-sm">{me.fullName} · {me.email} · {me.roles.map(words).join(', ')}</p></Card>
      {me.mustChangePassword && <Alert tone="info">Change your temporary password to continue.</Alert>}
      {me.mfaSetupRequired && <Alert tone="info">Your role requires multi-factor authentication.</Alert>}
      <Card title="Change password">
        <Form submit="Change password" onSubmit={async (v) => { await api('/auth/password', { method: 'POST', body: v }); window.location.assign('/'); }} fields={[
          { name: 'currentPassword', label: 'Current password', type: 'password', required: true },
          { name: 'newPassword', label: 'New password', type: 'password', required: true, help: 'At least 12 characters.' },
        ]} />
      </Card>
      <Card title="Multi-factor authentication">
        {me.mfaEnabled ? <p className="text-sm">Enabled.</p> : (
          <>
            {error && <Alert>{error}</Alert>}
            {!mfa ? (
              <button className="btn" onClick={() => api('/auth/mfa/setup', { method: 'POST' }).then(setMfa, (e) => setError(e.message))}>Set up authenticator</button>
            ) : (
              <>
                <p className="mb-1 text-sm">Add this key to your authenticator app, then enter the 6-digit code it shows.</p>
                <code className="mb-3 block break-all rounded bg-slate-100 p-2 text-sm">{mfa.secret}</code>
                <p className="mb-3 text-sm"><a className="link" href={mfa.uri}>Open in authenticator app</a></p>
                <Form submit="Enable" onSubmit={async (v) => { await api('/auth/mfa/enable', { method: 'POST', body: v }); window.location.assign('/'); }}
                  fields={[{ name: 'otp', label: 'Authenticator code', required: true }]} />
              </>
            )}
          </>
        )}
      </Card>
    </>
  );
}
