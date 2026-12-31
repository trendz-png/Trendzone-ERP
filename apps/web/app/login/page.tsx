'use client';

import Image from 'next/image';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { Alert, Inputs, formValues } from '@/components/ui';
import { api } from '@/lib/api';

export default function Login() {
  const [error, setError] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/auth/login', { method: 'POST', body: formValues(event.currentTarget) });
      if (result.mfaRequired) setNeedCode(true);
      else window.location.assign('/');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-navy p-4">
      <Image src="/logo-light.png" alt="Trendz Comfortz – more for life" width={1557} height={768} className="h-auto w-64" loading="eager" />
      <form onSubmit={submit} method="post" className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl">
        <h1 className="mb-4 text-2xl font-bold text-navy">TrendzOne ERP</h1>
        {error && <Alert>{error}</Alert>}
        <div className="[&>div]:grid-cols-1">
          <Inputs fields={[
            { name: 'email', label: 'Email', type: 'email', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
            ...(needCode ? [{ name: 'otp', label: 'Authenticator code', required: true }] : []),
          ]} />
        </div>
        <button className="btn mt-4 w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="mt-3 text-sm"><Link className="link" href="/forgot-password">Forgotten password?</Link></p>
      </form>
    </main>
  );
}
