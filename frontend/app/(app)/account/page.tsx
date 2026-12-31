'use client';

import { LogOut, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useMe } from '@/components/shell';
import { Alert, Card, Form, PageHeader, Status } from '@/components/ui';
import { api, words } from '@/lib/api';

export default function Account() {
  const me = useMe();
  const [mfa, setMfa] = useState<{ secret: string; uri: string }>();
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  const initials = (me.fullName || me.email || 'U').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();

  async function signOut() {
    setSigningOut(true);
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      window.location.assign('/login');
    }
  }

  return (
    <>
      <PageHeader title="My account">
        <button type="button" className="btn-secondary text-[#c81e2b]" disabled={signingOut} onClick={signOut}>
          <LogOut className="h-4 w-4" />
          <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
        </button>
      </PageHeader>
      <Card title="Profile details">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#c81e2b] text-lg font-extrabold text-white">
              {initials}
            </span>
            <div>
              <p className="text-lg font-bold text-[#14161a]">{me.fullName}</p>
              <p className="text-sm text-[#5c626d]">{me.email}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {me.roles.map((r) => (
                  <span key={r} className="rounded-full bg-[#f7f6f2] px-2.5 py-0.5 text-xs font-semibold text-[#14161a] ring-1 ring-[#e6e4dd]">
                    {words(r)}
                  </span>
                ))}
                <Status value={me.mfaEnabled ? 'approved' : 'pending'} />
              </div>
            </div>
          </div>
          <button type="button" className="btn" disabled={signingOut} onClick={signOut}>
            <LogOut className="h-4 w-4" />
            <span>Sign out of session</span>
          </button>
        </div>
      </Card>
      {me.mustChangePassword && <Alert tone="info">Change your temporary password to continue.</Alert>}
      {me.mfaSetupRequired && <Alert tone="info">Your role requires multi-factor authentication.</Alert>}
      <Card title="Change password">
        <Form submit="Change password" onSubmit={async (v) => { await api('/auth/password', { method: 'POST', body: v }); window.location.assign('/'); }} fields={[
          { name: 'currentPassword', label: 'Current password', type: 'password', required: true },
          { name: 'newPassword', label: 'New password', type: 'password', required: true, help: 'At least 12 characters with uppercase, lowercase, and a number.' },
        ]} />
      </Card>
      <Card title="Multi-factor authentication">
        {me.mfaEnabled ? (
          <p className="inline-flex items-center gap-2 text-sm font-medium text-[#14161a]">
            <ShieldCheck className="h-4 w-4 text-[#34a853]" />
            <span>Authenticator app MFA is enabled on your account.</span>
          </p>
        ) : (
          <>
            {error && <Alert>{error}</Alert>}
            {!mfa ? (
              <button className="btn" onClick={() => api('/auth/mfa/setup', { method: 'POST' }).then(setMfa, (e) => setError(e.message))}>Set up authenticator</button>
            ) : (
              <>
                <p className="mb-1 text-sm">Add this key to your authenticator app, then enter the 6-digit code it shows.</p>
                <code className="mb-3 block break-all rounded-lg bg-[#f7f6f2] p-3 text-sm ring-1 ring-[#e6e4dd]">{mfa.secret}</code>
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
