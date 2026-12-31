'use client';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="p-6">
      <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-4 text-red-800">
        <h1 className="font-semibold">Something went wrong on this screen</h1>
        <p className="mt-1 text-sm">Your saved records are not affected.</p>
        <button type="button" className="btn-secondary mt-3" onClick={reset}>Try again</button>
      </div>
    </main>
  );
}
