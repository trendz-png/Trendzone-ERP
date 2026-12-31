'use client';

import { CheckCircle2, KeyRound, LogOut, ShieldAlert, ShieldCheck, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { useMe } from '@/components/shell';
import { Alert, Card, Form, PageHeader } from '@/components/ui';
import { api, words } from '@/lib/api';

export default function Account() {
  const me = useMe();
  const [mfa, setMfa] = useState<{ secret: string; uri: string }>();
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  const initials = (me.fullName || me.email || 'U')
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const permissionCount = Object.keys(me.permissions ?? {}).length;

  async function signOut() {
    setSigningOut(true);
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      window.location.assign('/login');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="My Account" />

      {me.mustChangePassword && (
        <Alert tone="info">
          <strong>Action required:</strong> Please change your temporary password below before accessing other modules.
        </Alert>
      )}
      {me.mfaSetupRequired && (
        <Alert tone="info">
          <strong>Security requirement:</strong> Your role requires Two-Factor Authentication (MFA). Complete the 3 steps in the <em>Two-Factor Authentication</em> section below to unlock the Dashboard and all modules.
        </Alert>
      )}

      {/* Profile Overview */}
      <Card title="Profile & Access Details">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#f0eee9] pb-5">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#c81e2b] text-xl font-extrabold text-white">
              {initials}
            </span>
            <div>
              <h3 className="text-lg font-extrabold text-[#14161a]">{me.fullName}</h3>
              <p className="text-sm text-[#5c626d]">{me.email}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-[#eaf7ed] px-2.5 py-0.5 text-xs font-semibold text-[#1e6f35]">
                  <UserCheck className="h-3.5 w-3.5" />
                  Account: Active
                </span>
                {me.mfaEnabled ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#eaf7ed] px-2.5 py-0.5 text-xs font-semibold text-[#1e6f35]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    MFA: Enabled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3c7] px-2.5 py-0.5 text-xs font-semibold text-[#92400e]">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    MFA: Not Enabled
                  </span>
                )}
              </div>
            </div>
          </div>
          <button type="button" className="btn" disabled={signingOut} onClick={signOut}>
            <LogOut className="h-4 w-4" />
            <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
          </button>
        </div>

        {/* Clean Key Details Grid */}
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          <div className="rounded-[10px] border border-[#e6e4dd] bg-[#f7f6f2] p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5c626d]">Assigned Roles</p>
            <p className="mt-1 text-2xl font-extrabold text-[#14161a]">{me.roles.length}</p>
          </div>
          <div className="rounded-[10px] border border-[#e6e4dd] bg-[#f7f6f2] p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5c626d]">Active Permissions</p>
            <p className="mt-1 text-2xl font-extrabold text-[#14161a]">{permissionCount}</p>
          </div>
          <div className="rounded-[10px] border border-[#e6e4dd] bg-[#f7f6f2] p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5c626d]">Assigned Branches</p>
            <p className="mt-1 text-2xl font-extrabold text-[#14161a]">{me.branchIds.length}</p>
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#5c626d]">Roles on this account</p>
          <div className="flex flex-wrap gap-2">
            {me.roles.map((r) => (
              <span
                key={r}
                className="rounded-lg border border-[#e6e4dd] bg-white px-3 py-1 text-xs font-semibold text-[#14161a]"
              >
                {words(r)}
              </span>
            ))}
          </div>
        </div>
      </Card>

      {/* Two-Factor Authentication */}
      <Card title="Two-Factor Authentication (MFA)">
        {me.mfaEnabled ? (
          <div className="flex items-center gap-3 rounded-[10px] border border-[#bbf7d0] bg-[#f0fdf4] p-4 text-sm text-[#166534]">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <div>
              <p className="font-bold">Your account is protected with MFA.</p>
              <p className="text-xs opacity-90">A 6-digit code from your authenticator app is required whenever you sign in.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[#5c626d]">
              Add an extra layer of security using <strong>Google Authenticator</strong>, <strong>Microsoft Authenticator</strong>, or any TOTP app.
            </p>
            <ol className="list-inside list-decimal space-y-1 text-sm text-[#14161a]">
              <li>Click <strong>Set up authenticator</strong> below to generate your secret key.</li>
              <li>Add that key (or tap <em>Open in authenticator app</em>) in your mobile app.</li>
              <li>Enter the 6-digit code shown on your phone and click <strong>Enable MFA</strong>.</li>
            </ol>
            {error && <Alert>{error}</Alert>}
            {!mfa ? (
              <button
                type="button"
                className="btn"
                onClick={() => api('/auth/mfa/setup', { method: 'POST' }).then(setMfa, (e) => setError(e.message))}
              >
                <ShieldCheck className="h-4 w-4" />
                <span>Set up authenticator</span>
              </button>
            ) : (
              <div className="space-y-4 rounded-[12px] border border-[#e6e4dd] bg-[#f7f6f2] p-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#5c626d]">Step 1 — Copy Setup Key</p>
                  <code className="mt-1.5 block break-all rounded-lg border border-[#e6e4dd] bg-white p-3 text-sm font-bold tracking-wider text-[#14161a]">
                    {mfa.secret}
                  </code>
                  <p className="mt-2 text-xs">
                    <a className="link" href={mfa.uri}>Open directly in authenticator app →</a>
                  </p>
                </div>
                <div className="border-t border-[#e6e4dd] pt-3">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#5c626d]">Step 2 — Verify 6-Digit Code</p>
                  <Form
                    submit="Enable MFA"
                    onSubmit={async (v) => {
                      await api('/auth/mfa/enable', { method: 'POST', body: v });
                      window.location.assign('/');
                    }}
                    fields={[{ name: 'otp', label: '6-digit authenticator code', required: true }]}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Change Password */}
      <Card title="Change Password">
        <div className="mb-4 flex items-start gap-2.5 rounded-[10px] border border-[#e6e4dd] bg-[#f7f6f2] p-3.5 text-xs text-[#5c626d]">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[#c81e2b]" />
          <p>
            Password requirements: <strong>at least 12 characters</strong>, including an <strong>uppercase letter (A–Z)</strong>, a <strong>lowercase letter (a–z)</strong>, and a <strong>number (0–9)</strong>. Changing your password signs out all other active devices.
          </p>
        </div>
        <Form
          submit="Update password"
          onSubmit={async (v) => {
            await api('/auth/password', { method: 'POST', body: v });
            window.location.assign('/');
          }}
          fields={[
            { name: 'currentPassword', label: 'Current password', type: 'password', required: true },
            { name: 'newPassword', label: 'New password', type: 'password', required: true },
          ]}
        />
      </Card>
    </div>
  );
}
