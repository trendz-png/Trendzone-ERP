'use client';

import { FormEvent, ReactNode, useId, useState } from 'react';
import { ApiError, words } from '@/lib/api';

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="animate-fade-up mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="h-7 w-1.5 rounded-full bg-gradient-to-b from-cyan via-teal to-violet shadow-sm shadow-cyan/40" aria-hidden="true" />
        <h1 className="text-2xl font-extrabold tracking-tight text-navy">{title}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="glass-card animate-fade-up mb-4 p-5">
      {title && (
        <h2 className="mb-3.5 flex items-center gap-2 text-base font-bold tracking-tight text-navy">
          <span className="h-2 w-2 rounded-full bg-gradient-to-r from-teal to-cyan" aria-hidden="true" />
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

export function Alert({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'info' }) {
  const style = tone === 'error'
    ? 'border-rose/30 bg-rose-50/90 text-rose-800 shadow-rose-100'
    : 'border-teal/30 bg-teal/5 text-navy shadow-teal/10';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`animate-fade-up mb-3 rounded-xl border px-4 py-2.5 text-sm font-medium shadow-sm ${style}`}>
      {children}
    </div>
  );
}

export function Loaded<T>({ state, children }: { state: { data?: T; error?: ApiError; loading: boolean }; children: (data: T) => ReactNode }) {
  if (state.loading) {
    return (
      <div role="status" className="space-y-4 p-2">
        <span className="sr-only">Loading…</span>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-28 rounded-2xl" />
          ))}
        </div>
        <div className="skeleton h-52 rounded-2xl" />
      </div>
    );
  }
  if (state.error) {
    return <Alert>{state.error.status === 403 ? `Permission denied. ${state.error.message}` : state.error.message}</Alert>;
  }
  return <>{children(state.data as T)}</>;
}

const TONES: Record<string, string> = {
  approved: 'bg-emerald-100 text-emerald-800 ring-emerald-200', accepted: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  converted: 'bg-emerald-100 text-emerald-800 ring-emerald-200', success: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  matched: 'bg-emerald-100 text-emerald-800 ring-emerald-200', authorized: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  covered: 'bg-emerald-100 text-emerald-800 ring-emerald-200', available: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  received: 'bg-emerald-100 text-emerald-800 ring-emerald-200', awarded: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  posted: 'bg-emerald-100 text-emerald-800 ring-emerald-200', passed: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  completed: 'bg-emerald-100 text-emerald-800 ring-emerald-200', operational: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  published: 'bg-emerald-100 text-emerald-800 ring-emerald-200', delivered: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  paid: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  closed: 'bg-slate-200 text-slate-800 ring-slate-300',
  submitted: 'bg-amber-100 text-amber-900 ring-amber-200', sent: 'bg-amber-100 text-amber-900 ring-amber-200',
  pending: 'bg-amber-100 text-amber-900 ring-amber-200', pending_approval: 'bg-amber-100 text-amber-900 ring-amber-200',
  partially_received: 'bg-amber-100 text-amber-900 ring-amber-200', partially_awarded: 'bg-amber-100 text-amber-900 ring-amber-200',
  quarantine: 'bg-amber-100 text-amber-900 ring-amber-200', authorized_exception: 'bg-amber-100 text-amber-900 ring-amber-200',
  qc_pending: 'bg-amber-100 text-amber-900 ring-amber-200', maintenance: 'bg-amber-100 text-amber-900 ring-amber-200',
  in_review: 'bg-amber-100 text-amber-900 ring-amber-200',
  materials_reserved: 'bg-cyan-100 text-cyan-800 ring-cyan-200', material_ready: 'bg-cyan-100 text-cyan-800 ring-cyan-200',
  issued: 'bg-indigo-100 text-indigo-800 ring-indigo-200', ordered: 'bg-indigo-100 text-indigo-800 ring-indigo-200',
  open: 'bg-sky-100 text-sky-800 ring-sky-200', in_progress: 'bg-sky-100 text-sky-800 ring-sky-200',
  rejected: 'bg-rose-100 text-rose-800 ring-rose-200', cancelled: 'bg-rose-100 text-rose-800 ring-rose-200',
  denied: 'bg-rose-100 text-rose-800 ring-rose-200', failed: 'bg-rose-100 text-rose-800 ring-rose-200',
  lost: 'bg-rose-100 text-rose-800 ring-rose-200', blocked: 'bg-rose-100 text-rose-800 ring-rose-200',
  exception: 'bg-rose-100 text-rose-800 ring-rose-200', shortage: 'bg-rose-100 text-rose-800 ring-rose-200',
  blocked_no_bom: 'bg-rose-100 text-rose-800 ring-rose-200', rework: 'bg-rose-100 text-rose-800 ring-rose-200',
  down: 'bg-rose-100 text-rose-800 ring-rose-200',
};

const PULSE_STATES = new Set(['pending', 'pending_approval', 'in_progress', 'qc_pending', 'quarantine', 'rework', 'in_review', 'shortage', 'open']);

export function Status({ value }: { value: string }) {
  const pulse = PULSE_STATES.has(value);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset transition-transform hover:scale-105 ${TONES[value] ?? 'bg-slate-100 text-slate-700 ring-slate-200'}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${pulse ? 'animate-pulse' : 'opacity-70'}`} aria-hidden="true" />
      {words(value)}
    </span>
  );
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
          <input id={id} className="input mb-3 max-w-xs rounded-full pl-4" placeholder="Quick filter table…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-gradient-to-r from-slate-50 to-slate-100/80 text-xs uppercase tracking-wider text-slate-500">
            <tr>
              {columns.map((column, index) => (
                <th key={column.label} scope="col" className={`px-3 py-2.5 ${column.numeric ? 'text-right' : ''}`}
                  aria-sort={sort?.index === index ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" className="font-bold uppercase transition-colors hover:text-teal" onClick={() => setSort({ index, direction: sort?.index === index && sort.direction === 1 ? -1 : 1 })}>
                    {column.label}{sort?.index === index ? (sort.direction === 1 ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {shown.map((row, index) => (
              <tr key={(row as { id?: string }).id ?? index} className="transition-colors duration-150 hover:bg-cyan-50/40">
                {columns.map((column) => (
                  <td key={column.label} className={`px-3 py-2.5 align-top ${column.numeric ? 'text-right tabular-nums' : ''}`}>
                    {column.render ? column.render(row) : column.value(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && <p className="p-4 text-center text-sm text-slate-500">{rows.length ? 'No rows match the filter.' : empty}</p>}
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
    <div className="grid gap-3.5 sm:grid-cols-2">
      {fields.map((field) => {
        const common = { id: `${prefix}-${field.name}`, name: field.name, required: field.required, className: 'input', defaultValue: field.defaultValue ?? undefined };
        return (
          <div key={field.name} className={field.type === 'textarea' ? 'sm:col-span-2' : ''}>
            <label htmlFor={common.id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">{field.label}{field.required ? ' *' : ''}</label>
            {field.type === 'textarea' ? <textarea {...common} rows={3} />
              : field.type === 'select' ? (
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
      <button className="btn mt-4" disabled={busy}>{busy ? 'Saving…' : submit}</button>
    </form>
  );
}

export function EditRecord<T>({ label, rows, id, title, form }: {
  label: string; rows: T[] | undefined; id: (row: T) => string; title: (row: T) => string; form: (row: T) => ReactNode;
}) {
  const [selected, setSelected] = useState('');
  const row = rows?.find((r) => id(r) === selected);
  return (
    <Disclosure label={label}>
      <label className="mb-3 block text-sm font-medium">{label}
        <select className="input mt-1 max-w-sm" value={selected} onChange={(e) => setSelected(e.target.value)}>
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
      <legend className="font-semibold text-slate-700">{legend}</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 transition-colors hover:bg-teal/5">
            <input type="checkbox" className="accent-teal" checked={value.includes(o.value)}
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
    <details className="group mb-4 overflow-hidden rounded-2xl border border-slate-200/80 bg-white/90 shadow-sm transition-all duration-200 hover:border-teal/40 open:shadow-md">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-bold text-teal transition-colors hover:bg-teal/5">
        <span>+ {label}</span>
        <span className="text-xs text-slate-400 transition-transform duration-200 group-open:rotate-45">✦</span>
      </summary>
      <div className="animate-fade-up border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}
