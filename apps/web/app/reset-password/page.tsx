'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Alert, Form } from '@/components/ui';
import { api } from '@/lib/api';

export default function ResetPassword() {
  const [done, setDone] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center bg-navy p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl [&_.grid]:grid-cols-1">
        <h1 className="mb-4 text-2xl font-bold text-navy">Choose a new password</h1>
        {done
          ? <Alert tone="info">Password changed. Sign in with the new password.</Alert>
          : (
            <Form submit="Set password" fields={[
              { name: 'newPassword', label: 'New password', type: 'password', required: true, help: 'At least 12 characters.' },
              { name: 'confirm', label: 'Repeat new password', type: 'password', required: true },
            ]} onSubmit={async ({ newPassword, confirm }) => {
              if (newPassword !== confirm) throw new Error('The passwords do not match');
              await api('/auth/reset-password', { method: 'POST', body: { token: window.location.hash.slice(1), newPassword } });
              window.history.replaceState(null, '', window.location.pathname);
              setDone(true);
            }} />
          )}
        <p className="mt-3 text-sm"><Link className="link" href="/login">Back to sign in</Link></p>
      </div>
    </main>
  );
}
