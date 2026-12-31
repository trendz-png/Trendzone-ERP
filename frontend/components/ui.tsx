'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ApiError, words } from '@/lib/api';

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="animate-fade-up mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="h-7 w-1.5 rounded-sm bg-[#c81e2b]" aria-hidden="true" />
        <h1 className="text-2xl font-extrabold tracking-tight text-navy">{title}</h1>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="glass-card animate-fade-up mb-5 p-5 md:p-6">
      {title && (
        <h2 className="mb-4 flex items-center gap-2.5 text-base font-bold tracking-tight text-navy">
          <span className="h-2 w-2 rounded-full bg-[#c81e2b]" aria-hidden="true" />
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

export function Alert({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'info' }) {
  const style = tone === 'error'
    ? 'border-[#dc2626]/30 bg-[#fef2f2] text-[#7f1d1d]'
    : 'border-[#9a5b32]/30 bg-[#fdf6ef] text-[#43231a]';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`animate-fade-up mb-4 rounded-xl border px-4 py-3 text-sm font-medium shadow-sm ${style}`}>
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
  approved: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', accepted: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  converted: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', success: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  matched: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', authorized: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  covered: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', available: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  received: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', awarded: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  posted: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', passed: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  completed: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', operational: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  published: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]', delivered: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  paid: 'bg-[#f4ebe1] text-[#5c2c18] ring-[#d8bfa6]',
  closed: 'bg-[#ebe2db] text-[#43231a] ring-[#d4c3b6]',
  submitted: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]', sent: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  pending: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]', pending_approval: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  partially_received: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]', partially_awarded: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  quarantine: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]', authorized_exception: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  qc_pending: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]', maintenance: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  in_review: 'bg-[#fef3c7] text-[#78350f] ring-[#fcd34d]',
  materials_reserved: 'bg-[#f9ece8] text-[#7c2d12] ring-[#e5c2b6]', material_ready: 'bg-[#f9ece8] text-[#7c2d12] ring-[#e5c2b6]',
  issued: 'bg-[#fceae8] text-[#8b1e1e] ring-[#e8bcb7]', ordered: 'bg-[#fceae8] text-[#8b1e1e] ring-[#e8bcb7]',
  open: 'bg-[#fceae8] text-[#8b1e1e] ring-[#e8bcb7]', in_progress: 'bg-[#fceae8] text-[#8b1e1e] ring-[#e8bcb7]',
  rejected: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]', cancelled: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
  denied: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]', failed: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
  lost: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]', blocked: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
  exception: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]', shortage: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
  blocked_no_bom: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]', rework: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
  down: 'bg-[#fee2e2] text-[#7f1d1d] ring-[#fca5a5]',
};

const PULSE_STATES = new Set(['pending', 'pending_approval', 'in_progress', 'qc_pending', 'quarantine', 'rework', 'in_review', 'shortage', 'open']);

export function Status({ value }: { value: string }) {
  const pulse = PULSE_STATES.has(value);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset transition-transform hover:scale-105 ${TONES[value] ?? 'bg-[#f4ece6] text-[#43231a] ring-[#e3d3c6]'}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${pulse ? 'animate-pulse' : 'opacity-70'}`} aria-hidden="true" />
      {words(value)}
    </span>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const toIso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parseIso = (v?: string | null) => {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split('-').map(Number);
  return { y, m: m - 1, d };
};
const prettyDate = (v: string) => {
  const p = parseIso(v);
  if (!p) return '';
  return `${String(p.d).padStart(2, '0')} ${MONTHS[p.m].slice(0, 3)} ${p.y}`;
};

/** Custom animated Red & Brown DatePicker replacing the plain native browser calendar popup. */
export function DatePicker({
  id, name, required, defaultValue,
}: { id: string; name: string; required?: boolean; defaultValue?: string | number | null }) {
  const initial = typeof defaultValue === 'string' ? defaultValue : '';
  const today = new Date();
  const initParsed = parseIso(initial);
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState({ y: initParsed?.y ?? today.getFullYear(), m: initParsed?.m ?? today.getMonth() });
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const form = wrapRef.current?.closest('form');
    if (!form) return;
    const onReset = () => setValue(initial);
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, [initial]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const firstDay = new Date(view.y, view.m, 1).getDay();
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const todayIso = toIso(today.getFullYear(), today.getMonth(), today.getDate());

  const stepMonth = (delta: number) => {
    setView((prev) => {
      const d = new Date(prev.y, prev.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };

  return (
    <div ref={wrapRef} className="relative">
      <input type="hidden" name={name} value={value} />
      <button
        id={id}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`input flex items-center justify-between text-left ${value ? 'font-medium text-[#2a140f]' : 'text-[#a1826d]'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span>{value ? prettyDate(value) : 'Select date…'}</span>
        <span className="flex items-center gap-1.5">
          {value && !required && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); setValue(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setValue(''); } }}
              className="rounded-full p-0.5 text-[#8b6f5c] hover:bg-[#f4e6dc] hover:text-[#9b1c1c]"
              aria-label="Clear date"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <CalendarDays className="h-4 w-4 text-[#9b1c1c]" />
        </span>
      </button>
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0 opacity-0"
        />
      )}
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Choose date"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="absolute left-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-[#e3d3c6] bg-white shadow-2xl shadow-[#2a140f]/20"
          >
            <div className="flex items-center justify-between bg-[#0f1115] px-3.5 py-2.5 text-white">
              <button type="button" onClick={() => stepMonth(-1)} className="rounded-lg p-1 transition-colors hover:bg-white/15" aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-bold tracking-wide">{MONTHS[view.m]} {view.y}</span>
              <button type="button" onClick={() => stepMonth(1)} className="rounded-lg p-1 transition-colors hover:bg-white/15" aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3">
              <div className="mb-1.5 grid grid-cols-7 text-center text-[11px] font-bold uppercase text-[#7c4a2d]">
                {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((dayNum, idx) => {
                  if (!dayNum) return <span key={`e-${idx}`} />;
                  const iso = toIso(view.y, view.m, dayNum);
                  const isSelected = iso === value;
                  const isToday = iso === todayIso;
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => { setValue(iso); setOpen(false); }}
                      className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold transition-all duration-150 ${
                        isSelected
                          ? 'bg-[#c81e2b] text-white font-bold'
                          : isToday
                            ? 'bg-[#f7f6f2] text-[#c81e2b] ring-1 ring-[#c81e2b]/40 hover:bg-[#e9e6df]'
                            : 'text-[#14161a] hover:bg-[#f7f6f2] hover:text-[#c81e2b]'
                      }`}
                    >
                      {dayNum}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[#efe2d7] pt-2.5 text-xs font-semibold">
                <button type="button" onClick={() => { setValue(''); setOpen(false); }} className="rounded-lg px-2 py-1 text-[#7c4a2d] transition-colors hover:bg-[#faf0e8] hover:text-[#9b1c1c]">
                  Clear
                </button>
                <button type="button" onClick={() => { setValue(todayIso); setView({ y: today.getFullYear(), m: today.getMonth() }); setOpen(false); }} className="rounded-lg bg-[#f9ece8] px-2.5 py-1 text-[#9b1c1c] transition-colors hover:bg-[#f2d6ce]">
                  Today
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export interface Column<T> {
  label: string;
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
      {!rows.length ? (
        <p className="rounded-[10px] border border-dashed border-[#e2dfd7] bg-[#faf9f6] px-4 py-6 text-center text-sm text-[#5c626d]">{empty}</p>
      ) : (
        <>
          {rows.length > 5 && (
            <>
              <label htmlFor={id} className="sr-only">Filter {caption}</label>
              <input id={id} className="input mb-3 max-w-xs rounded-full pl-4" placeholder="Quick filter table…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </>
          )}
          <div className="overflow-x-auto rounded-[10px] border border-[#e6e4dd]">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{caption}</caption>
              <thead className="bg-[#f7f6f2] text-[11px] uppercase tracking-wider text-[#5c626d]">
                <tr>
                  {columns.map((column, index) => (
                    <th key={column.label} scope="col" className={`px-3.5 py-3 ${column.numeric ? 'text-right' : ''}`}
                      aria-sort={sort?.index === index ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className="font-bold uppercase transition-colors hover:text-[#9b1c1c]" onClick={() => setSort({ index, direction: sort?.index === index && sort.direction === 1 ? -1 : 1 })}>
                        {column.label}{sort?.index === index ? (sort.direction === 1 ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2e6dc] bg-white">
                {shown.map((row, index) => (
                  <tr key={(row as { id?: string }).id ?? index} className="transition-colors duration-150 hover:bg-[#fdf5ee]">
                    {columns.map((column) => (
                      <td key={column.label} className={`px-3.5 py-3 align-top ${column.numeric ? 'text-right tabular-nums' : ''}`}>
                        {column.render ? column.render(row) : column.value(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!shown.length && <p className="p-4 text-center text-sm text-[#8b6f5c]">No rows match the filter.</p>}
        </>
      )}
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
    <div className="grid gap-4 sm:grid-cols-2 sm:gap-5">
      {fields.map((field) => {
        const id = `${prefix}-${field.name}`;
        const common = { id, name: field.name, required: field.required, className: 'input', defaultValue: field.defaultValue ?? undefined };
        return (
          <div key={field.name} className={field.type === 'textarea' ? 'sm:col-span-2' : ''}>
            <label htmlFor={id} className="form-label">{field.label}{field.required ? ' *' : ''}</label>
            {field.type === 'textarea' ? <textarea {...common} rows={3} className="input min-h-[96px] resize-y" />
              : field.type === 'select' ? (
                <select key={field.options?.length} {...common}>
                  <option value="">Select…</option>
                  {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              ) : field.type === 'date' ? (
                <DatePicker id={id} name={field.name} required={field.required} defaultValue={field.defaultValue} />
              ) : <input {...common} type={field.type ?? 'text'} accept={field.type === 'file' ? '.pdf,.png,.jpg,.jpeg' : undefined} />}
            {field.help && <p className="mt-1.5 text-xs text-[#8b6f5c]">{field.help}</p>}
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
    <form onSubmit={handle} onChange={() => setSaved(false)} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="info">Saved.</Alert>}
      <Inputs fields={fields} />
      {children}
      <div className="pt-1">
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : submit}</button>
      </div>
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
      <label className="form-label mb-4 max-w-sm">
        <span className="mb-1.5 block">{label}</span>
        <select className="input" value={selected} onChange={(e) => setSelected(e.target.value)}>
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
      <legend className="form-label">{legend}</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[#faf0e8]">
            <input type="checkbox" className="accent-[#9b1c1c]" checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            <span className="text-[#3e2217]">{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const yesNo = [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }];

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group mb-4 overflow-hidden rounded-[12px] border border-[#e6e4dd] bg-white transition-colors duration-150 hover:border-[#c81e2b]/50">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5 text-sm font-bold text-[#c81e2b] transition-colors hover:bg-[#f7f6f2]">
        <span>+ {label}</span>
        <span className="text-xs text-[#7c4a2d] transition-transform duration-200 group-open:rotate-45">✦</span>
      </summary>
      <div className="animate-fade-up border-t border-[#f0e2d6] p-5">{children}</div>
    </details>
  );
}
