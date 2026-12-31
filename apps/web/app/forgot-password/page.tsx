'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Alert, Form } from '@/components/ui';
import { api } from '@/lib/api';

export default function ForgotPassword() {
  const [sent, setSent] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center bg-navy p-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl [&_.grid]:grid-cols-1">
        <h1 className="mb-4 text-2xl font-bold text-navy">Reset password</h1>
        {sent
          ? <Alert tone="info">If an active account uses that address, a reset link is on its way. It works once and expires shortly.</Alert>
          : (
            <Form submit="Send reset link" fields={[{ name: 'email', label: 'Email', type: 'email', required: true }]}
              onSubmit={async (values) => { await api('/auth/forgot-password', { method: 'POST', body: values }); setSent(true); }} />
          )}
        <p className="mt-3 text-sm"><Link className="link" href="/login">Back to sign in</Link></p>
      </div>
    </main>
  );
}
