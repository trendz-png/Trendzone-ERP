'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api, useData, words } from '@/lib/api';
import { Loaded } from './ui';

export interface Me {
  id: string;
  fullName: string;
  email: string;
  roles: string[];
  branchIds: string[];
  permissions: Record<string, string>;
  mfaEnabled: boolean;
  mfaSetupRequired: boolean;
  mustChangePassword: boolean;
}

const MeContext = createContext<Me>(null as unknown as Me);
export const useMe = () => useContext(MeContext);
export const useCan = () => {
  const me = useMe();
  return (permission: string) => !!me.permissions[permission];
};

const NAV: [string, string, string?][] = [
  ['/', 'Dashboard'],
  ['/leads', 'Leads', 'leads:view'],
  ['/customers', 'Customers', 'customers:view'],
  ['/quotations', 'Quotations', 'quotations:view'],
  ['/orders', 'Sales orders', 'sales_orders:view'],
  ['/approvals', 'Approvals', 'sales_orders:approve'],
  ['/fulfilment', 'Availability', 'fulfilment:view'],
  ['/suppliers', 'Suppliers', 'suppliers:view'],
  ['/bom', 'BOMs', 'boms:view'],
  ['/purchasing/requisitions', 'Requisitions', 'requisitions:view'],
  ['/purchasing/rfqs', 'RFQs & quotes', 'rfqs:view'],
  ['/purchasing/orders', 'Purchase orders', 'purchase_orders:view'],
  ['/purchasing/approvals', 'Purchase approvals', 'purchase_orders:approve'],
  ['/purchasing/receipts', 'Goods receipts', 'receipts:view'],
  ['/purchasing/inspections', 'Incoming QC', 'inspections:view'],
  ['/purchasing/returns', 'Supplier returns', 'supplier_returns:view'],
  ['/purchasing/invoices', 'Supplier invoices', 'supplier_invoices:view'],
  ['/purchasing/reports', 'Reports', 'stock:view'],
  ['/production', 'Production dashboard', 'work_orders:view'],
  ['/production/work-orders', 'Work orders', 'work_orders:view'],
  ['/production/kanban', 'Production Kanban', 'work_orders:view'],
  ['/production/calendar', 'Production calendar', 'work_orders:view'],
  ['/production/machines', 'Machines & downtime', 'machines:view'],
  ['/production/qc', 'Final QC & release', 'final_qc:view'],
  ['/production/checklists', 'QC checklists', 'qc_checklists:view'],
  ['/inventory', 'Inventory & ledger', 'stock:view'],
  ['/inventory/reorder', 'Reorder alerts', 'stock:view'],
  ['/inventory/transfers', 'Stock transfers', 'stock:view'],
  ['/inventory/adjustments', 'Adjustments & counts', 'stock:view'],
  ['/dispatch', 'Packing & dispatch', 'packing:view'],
  ['/dispatch/returns', 'Sales returns', 'sales_returns:view'],
  ['/finance', 'Finance & reports', 'reports_fin:view'],
  ['/finance/invoices', 'Sales billing', 'sales_invoices:view'],
  ['/finance/receipts', 'Collections (AR)', 'receipts_ar:view'],
  ['/finance/payables', 'Payables (AP)', 'payables:view'],
  ['/finance/accounting', 'Accounting & GL', 'accounting:view'],
  ['/hr', 'Employees (HR)', 'hr_employees:view'],
  ['/hr/attendance', 'Attendance & shifts', 'hr_attendance:view'],
  ['/hr/leave', 'Leave', 'hr_leave:view'],
  ['/hr/payroll', 'Payroll & statutory', 'hr_payroll:view'],
  ['/hr/recruitment', 'Recruitment', 'hr_recruitment:view'],
  ['/hr/self-service', 'My HR self-service'],
  ['/cms', 'CMS & publishing', 'cms:view'],
  ['/support', 'Support tickets', 'support:view'],
  ['/portals', 'Portal access', 'portals:view'],
  ['/portal/customer', 'Customer portal'],
  ['/portal/dealer', 'Dealer portal'],
  ['/portal/supplier', 'Supplier portal'],
  ['/site', 'Public website'],
  ['/products', 'Products & tax', 'masters:view'],
  ['/admin', 'Administration', 'admin:view'],
  ['/audit', 'Audit trail', 'audit:view'],
  ['/account', 'My account'],
];

function Search() {
  const [q, setQ] = useState('');
  const results = useData<any[]>(q.trim().length >= 2 ? `/search?q=${encodeURIComponent(q.trim())}` : null);
  return (
    <div className="relative min-w-0 flex-1 md:max-w-md">
      <label htmlFor="global-search" className="sr-only">Search records</label>
      <input id="global-search" className="input" placeholder="Search customers, orders, PO numbers…" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      {q.trim().length >= 2 && results.data && (
        <ul className="absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {results.data.map((r) => (
            <li key={r.href}>
              <Link href={r.href} onClick={() => setQ('')} className="block px-3 py-2 text-sm hover:bg-slate-100">
                <span className="text-slate-500">{r.type}</span> <strong>{r.ref}</strong> {r.label}
              </Link>
            </li>
          ))}
          {!results.data.length && <li className="px-3 py-2 text-sm text-slate-500">No matches.</li>}
        </ul>
      )}
    </div>
  );
}

function Notifications() {
  const state = useData<any[]>('/notifications');
  const unread = state.data?.filter((n) => !n.read_at).length ?? 0;
  return (
    <details className="relative">
      <summary className="btn-secondary cursor-pointer list-none" onClick={state.reload}>Alerts{unread ? ` (${unread})` : ''}</summary>
      <ul className="absolute right-0 z-20 mt-1 max-h-80 w-72 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg">
        {state.data?.map((n) => (
          <li key={n.id} className="border-b border-slate-100">
            <Link href={n.link ?? '/'} className={`block px-3 py-2 text-sm hover:bg-slate-100 ${n.read_at ? 'text-slate-500' : 'font-semibold'}`}
              onClick={() => api(`/notifications/${n.id}/read`, { method: 'POST' }).then(state.reload)}>{n.title}</Link>
          </li>
        ))}
        {!state.data?.length && <li className="px-3 py-2 text-sm text-slate-500">No notifications.</li>}
      </ul>
    </details>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const me = useData<Me>('/auth/me');
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const restricted = me.data && (me.data.mfaSetupRequired || me.data.mustChangePassword);

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => { if (restricted && path !== '/account') router.replace('/account'); }, [restricted, path, router]);

  const crumbs = path.split('/').filter(Boolean);
  return (
    <Loaded state={me}>
      {(user) => (
        <MeContext.Provider value={user}>
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-white focus:p-2">Skip to content</a>
          <div className="min-h-screen md:flex">
            <nav id="main-nav" aria-label="Main" className={`${open ? 'block' : 'hidden'} shrink-0 bg-navy p-3 text-white ${collapsed ? 'md:hidden' : 'md:block md:w-56'}`}>
              <Link href="/" className="mb-3 block px-3 py-2">
                <Image src="/logo-light.png" alt="Trendz Comfortz – home" width={1557} height={768} className="h-auto w-40" loading="eager" />
              </Link>
              <ul>
                {NAV.filter(([, , permission]) => !permission || user.permissions[permission]).map(([href, label]) => {
                  const active = href === '/' ? path === '/' : path.startsWith(href);
                  return (
                    <li key={href}>
                      <Link href={href} aria-current={active ? 'page' : undefined} className={`block rounded-md px-3 py-2 text-sm ${active ? 'bg-teal font-semibold' : 'hover:bg-white/10'}`}>{label}</Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <div className="min-w-0 flex-1">
              <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white p-3">
                <button type="button" className="btn-secondary" aria-controls="main-nav"
                  onClick={() => (window.matchMedia('(min-width: 48rem)').matches ? setCollapsed(!collapsed) : setOpen(!open))}>Menu</button>
                {!restricted && <Search />}
                <div className="ml-auto flex items-center gap-2">
                  {!restricted && <Notifications />}
                  <span className="hidden text-sm lg:inline">{user.fullName}</span>
                  <button type="button" className="btn-secondary" onClick={() => api('/auth/logout', { method: 'POST' }).then(() => window.location.assign('/login'))}>Sign out</button>
                </div>
              </header>
              <main id="main" className="p-4">
                {!!crumbs.length && (
                  <nav aria-label="Breadcrumb" className="mb-2 text-xs text-slate-500">
                    <Link href="/" className="link">Home</Link>
                    {crumbs.map((part, i) => (
                      <span key={part}> / {i < crumbs.length - 1
                        ? <Link className="link" href={`/${crumbs.slice(0, i + 1).join('/')}`}>{words(part)}</Link>
                        : part.length > 20 ? 'Details' : words(part)}</span>
                    ))}
                  </nav>
                )}
                {/* Keyed by route so moving between records never keeps the previous record's form state. */}
                <div key={path}>{restricted && path !== '/account' ? null : children}</div>
              </main>
            </div>
          </div>
        </MeContext.Provider>
      )}
    </Loaded>
  );
}
