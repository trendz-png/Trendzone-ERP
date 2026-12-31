import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="p-6">
      <h1 className="text-xl font-bold text-navy">Page not found</h1>
      <p className="mt-2 text-sm"><Link className="link" href="/">Go to the dashboard</Link></p>
    </main>
  );
}
