'use client';

import { FormEvent, ReactNode, useId, useState } from 'react';
import { ApiError, words } from '@/lib/api';

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-bold text-navy">{title}</h1>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-4 rounded-lg border border-slate-200 bg-white p-4">
      {title && <h2 className="mb-3 font-semibold text-navy">{title}</h2>}
      {children}
    </section>
  );
}

export function Alert({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'info' }) {
  const style = tone === 'error' ? 'border-red-300 bg-red-50 text-red-800' : 'border-teal/40 bg-teal/5 text-navy';
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`mb-3 rounded-md border px-3 py-2 text-sm ${style}`}>{children}</div>;
}

export function Loaded<T>({ state, children }: { state: { data?: T; error?: ApiError; loading: boolean }; children: (data: T) => ReactNode }) {
  if (state.loading) return <p role="status" className="p-4 text-sm text-slate-500">Loading…</p>;
  if (state.error) {
    return <Alert>{state.error.status === 403 ? `Permission denied. ${state.error.message}` : state.error.message}</Alert>;
  }
  return <>{children(state.data as T)}</>;
}

const TONES: Record<string, string> = {
  approved: 'bg-green-100 text-green-800', accepted: 'bg-green-100 text-green-800', converted: 'bg-green-100 text-green-800',
  success: 'bg-green-100 text-green-800', matched: 'bg-green-100 text-green-800', authorized: 'bg-green-100 text-green-800',
  covered: 'bg-green-100 text-green-800', available: 'bg-green-100 text-green-800', received: 'bg-green-100 text-green-800',
  awarded: 'bg-green-100 text-green-800', posted: 'bg-green-100 text-green-800', closed: 'bg-slate-200 text-slate-800',
  submitted: 'bg-amber-100 text-amber-900', sent: 'bg-amber-100 text-amber-900', pending: 'bg-amber-100 text-amber-900',
  pending_approval: 'bg-amber-100 text-amber-900', partially_received: 'bg-amber-100 text-amber-900',
  partially_awarded: 'bg-amber-100 text-amber-900', quarantine: 'bg-amber-100 text-amber-900',
  authorized_exception: 'bg-amber-100 text-amber-900', materials_reserved: 'bg-teal/10 text-teal',
  issued: 'bg-blue-100 text-blue-800', ordered: 'bg-blue-100 text-blue-800', open: 'bg-blue-100 text-blue-800',
  rejected: 'bg-red-100 text-red-800', cancelled: 'bg-red-100 text-red-800', denied: 'bg-red-100 text-red-800',
  failed: 'bg-red-100 text-red-800', lost: 'bg-red-100 text-red-800', blocked: 'bg-red-100 text-red-800',
  exception: 'bg-red-100 text-red-800', shortage: 'bg-red-100 text-red-800', blocked_no_bom: 'bg-red-100 text-red-800',
  material_ready: 'bg-teal/10 text-teal', in_progress: 'bg-blue-100 text-blue-800', qc_pending: 'bg-amber-100 text-amber-900',
  rework: 'bg-red-100 text-red-800', passed: 'bg-green-100 text-green-800', completed: 'bg-green-100 text-green-800',
  operational: 'bg-green-100 text-green-800', maintenance: 'bg-amber-100 text-amber-900', down: 'bg-red-100 text-red-800',
};

export function Status({ value }: { value: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[value] ?? 'bg-slate-100 text-slate-700'}`}>{words(value)}</span>;
}

export interface Column<T> {
  label: string;
  /** Used for sorting and text filtering. */
  value: (row: T) => string | number;
  render?: (row: T) => ReactNode;
  numeric?: boolean;
}

export function DataTable<T>({ rows, columns, empty = 'Nothing here yet.', caption }: { rows: T[]; columns: Column<T>[]; empty?: string; caption: string }) {
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ index: number; direction: 1 | -1 }>();
  const id = useId();
  let shown = rows.filter((row) => columns.some((c) => String(c.value(row)).toLowerCase().includes(filter.toLowerCase())));
  if (sort) {
    const column = columns[sort.index];
    shown = [...shown].sort((a, b) => sort.direction * (column.numeric
      ? Number(column.value(a)) - Number(column.value(b))
      : String(column.value(a)).localeCompare(String(column.value(b)))));
  }
  return (
    <div>
      {rows.length > 5 && (
        <>
          <label htmlFor={id} className="sr-only">Filter {caption}</label>
          <input id={id} className="input mb-2 max-w-xs" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="border-b border-slate-300 text-xs uppercase text-slate-500">
            <tr>
              {columns.map((column, index) => (
                <th key={column.label} scope="col" className={`px-2 py-2 ${column.numeric ? 'text-right' : ''}`}
                  aria-sort={sort?.index === index ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="font-semibold uppercase" onClick={() => setSort({ index, direction: sort?.index === index && sort.direction === 1 ? -1 : 1 })}>
                    {column.label}{sort?.index === index ? (sort.direction === 1 ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={(row as { id?: string }).id ?? index} className="border-b border-slate-100">
                {columns.map((column) => (
                  <td key={column.label} className={`px-2 py-2 align-top ${column.numeric ? 'text-right tabular-nums' : ''}`}>
                    {column.render ? column.render(row) : column.value(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && <p className="p-3 text-sm text-slate-500">{rows.length ? 'No rows match the filter.' : empty}</p>}
    </div>
  );
}

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'date' | 'number' | 'password' | 'textarea' | 'select' | 'file';
  options?: { value: string; label: string }[];
  required?: boolean;
  defaultValue?: string | number | null;
  help?: string;
}

export function Inputs({ fields }: { fields: Field[] }) {
  const prefix = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map((field) => {
        const common = { id: `${prefix}-${field.name}`, name: field.name, required: field.required, className: 'input', defaultValue: field.defaultValue ?? undefined };
        return (
          <div key={field.name} className={field.type === 'textarea' ? 'sm:col-span-2' : ''}>
            <label htmlFor={common.id} className="mb-1 block text-sm font-medium">{field.label}{field.required ? ' *' : ''}</label>
            {field.type === 'textarea' ? <textarea {...common} rows={3} />
              : field.type === 'select' ? (
                // Remounts when options arrive so defaultValue applies. `key` must stay before the spread, or React warns about the options.
                <select key={field.options?.length} {...common}>
                  <option value="">Select…</option>
                  {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              ) : <input {...common} type={field.type ?? 'text'} accept={field.type === 'file' ? '.pdf,.png,.jpg,.jpeg' : undefined} />}
            {field.help && <p className="mt-1 text-xs text-slate-500">{field.help}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** Empty inputs are omitted so optional server fields stay unset. */
export function formValues(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries([...new FormData(form)].filter(([, v]) => v !== '').map(([k, v]) => [k, v as string]));
}

export function Form({ fields, submit, onSubmit, children, keep }: {
  fields: Field[]; submit: string; children?: ReactNode;
  /** Edit forms keep what was entered instead of clearing after a save. */
  keep?: boolean;
  onSubmit: (values: Record<string, string>, form: HTMLFormElement) => Promise<unknown>;
}) {
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await onSubmit(formValues(form), form);
      if (keep) setSaved(true);
      else form.reset();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handle} onChange={() => setSaved(false)}>
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="info">Saved.</Alert>}
      <Inputs fields={fields} />
      {children}
      <button className="btn mt-3" disabled={busy}>{busy ? 'Saving…' : submit}</button>
    </form>
  );
}

/** Picks an existing record and edits it in place. */
export function EditRecord<T>({ label, rows, id, title, form }: {
  label: string; rows: T[] | undefined; id: (row: T) => string; title: (row: T) => string; form: (row: T) => ReactNode;
}) {
  const [selected, setSelected] = useState('');
  const row = rows?.find((r) => id(r) === selected);
  return (
    <Disclosure label={label}>
      <label className="mb-3 block text-sm font-medium">{label}
        <select className="input max-w-sm" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Select…</option>
          {rows?.map((r) => <option key={id(r)} value={id(r)}>{title(r)}</option>)}
        </select>
      </label>
      {row && <div key={selected}>{form(row)}</div>}
    </Disclosure>
  );
}

export function CheckList({ legend, options, value, onChange }: {
  legend: string; options: { value: string; label: string }[]; value: string[]; onChange: (value: string[]) => void;
}) {
  return (
    <fieldset className="mt-3 text-sm">
      <legend className="font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-1">
            <input type="checkbox" checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const yesNo = [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }];

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mb-4 rounded-lg border border-slate-200 bg-white">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-teal">{label}</summary>
      <div className="border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}
