'use client';

import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell, Boxes, Building2, CalendarDays, CheckCircle2, ClipboardCheck, ClipboardList,
  Compass, Factory, FileSpreadsheet, FileText, Globe, Handshake, Headphones,
  KanbanSquare, LayoutDashboard, LogOut, Menu, PackageCheck, PanelLeftClose, Plus, Receipt,
  Search as SearchIcon, Shield, ShoppingCart, Sparkles, Store, Truck, UserCheck,
  UserCircle2, Users, Wallet, Wrench, X,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from 'react';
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

type NavItem = [string, string, React.ComponentType<{ className?: string }>, string?];

const NAV: NavItem[] = [
  ['/', 'Dashboard', LayoutDashboard],
  ['/leads', 'Leads', Sparkles, 'leads:view'],
  ['/customers', 'Customers', Users, 'customers:view'],
  ['/quotations', 'Quotations', FileText, 'quotations:view'],
  ['/orders', 'Sales orders', ShoppingCart, 'sales_orders:view'],
  ['/approvals', 'Approvals', CheckCircle2, 'sales_orders:approve'],
  ['/fulfilment', 'Availability', Boxes, 'fulfilment:view'],
  ['/suppliers', 'Suppliers', Handshake, 'suppliers:view'],
  ['/bom', 'BOMs', FileSpreadsheet, 'boms:view'],
  ['/purchasing/requisitions', 'Requisitions', ClipboardList, 'requisitions:view'],
  ['/purchasing/rfqs', 'RFQs & quotes', Compass, 'rfqs:view'],
  ['/purchasing/orders', 'Purchase orders', ShoppingCart, 'purchase_orders:view'],
  ['/purchasing/approvals', 'Purchase approvals', CheckCircle2, 'purchase_orders:approve'],
  ['/purchasing/receipts', 'Goods receipts', PackageCheck, 'receipts:view'],
  ['/purchasing/inspections', 'Incoming QC', ClipboardCheck, 'inspections:view'],
  ['/purchasing/returns', 'Supplier returns', Truck, 'supplier_returns:view'],
  ['/purchasing/invoices', 'Supplier invoices', Receipt, 'supplier_invoices:view'],
  ['/purchasing/reports', 'Reports', FileSpreadsheet, 'stock:view'],
  ['/production', 'Production dashboard', Factory, 'work_orders:view'],
  ['/production/work-orders', 'Work orders', ClipboardList, 'work_orders:view'],
  ['/production/kanban', 'Production Kanban', KanbanSquare, 'work_orders:view'],
  ['/production/calendar', 'Production calendar', CalendarDays, 'work_orders:view'],
  ['/production/machines', 'Machines & downtime', Wrench, 'machines:view'],
  ['/production/qc', 'Final QC & release', ClipboardCheck, 'final_qc:view'],
  ['/production/checklists', 'QC checklists', CheckCircle2, 'qc_checklists:view'],
  ['/inventory', 'Inventory & ledger', Boxes, 'stock:view'],
  ['/inventory/reorder', 'Reorder alerts', Bell, 'stock:view'],
  ['/inventory/transfers', 'Stock transfers', Truck, 'stock:view'],
  ['/inventory/adjustments', 'Adjustments & counts', ClipboardCheck, 'stock:view'],
  ['/dispatch', 'Packing & dispatch', Truck, 'packing:view'],
  ['/dispatch/returns', 'Sales returns', PackageCheck, 'sales_returns:view'],
  ['/finance', 'Finance & reports', Wallet, 'reports_fin:view'],
  ['/finance/invoices', 'Sales billing', Receipt, 'sales_invoices:view'],
  ['/finance/receipts', 'Collections (AR)', Wallet, 'receipts_ar:view'],
  ['/finance/payables', 'Payables (AP)', FileSpreadsheet, 'payables:view'],
  ['/finance/accounting', 'Accounting & GL', Building2, 'accounting:view'],
  ['/hr', 'Employees (HR)', Users, 'hr_employees:view'],
  ['/hr/attendance', 'Attendance & shifts', CalendarDays, 'hr_attendance:view'],
  ['/hr/leave', 'Leave', UserCheck, 'hr_leave:view'],
  ['/hr/payroll', 'Payroll & statutory', Wallet, 'hr_payroll:view'],
  ['/hr/recruitment', 'Recruitment', Sparkles, 'hr_recruitment:view'],
  ['/hr/self-service', 'My HR self-service', UserCircle2],
  ['/cms', 'CMS & publishing', Globe, 'cms:view'],
  ['/support', 'Support tickets', Headphones, 'support:view'],
  ['/portals', 'Portal access', Shield, 'portals:view'],
  ['/portal/customer', 'Customer portal', Store],
  ['/portal/dealer', 'Dealer portal', Handshake],
  ['/portal/supplier', 'Supplier portal', Truck],
  ['/site', 'Public website', Globe],
  ['/products', 'Products & tax', Boxes, 'masters:view'],
  ['/admin', 'Administration', Shield, 'admin:view'],
  ['/audit', 'Audit trail', Shield, 'audit:view'],
  ['/account', 'My account', UserCircle2],
];

const QUICK_ACTIONS: { href: string; label: string; color: string; permission?: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { href: '/orders/new', label: 'New sales order', color: 'bg-[#c81e2b] hover:bg-[#a51621]', permission: 'sales_orders:create', icon: ShoppingCart },
  { href: '/quotations/new', label: 'New quotation', color: 'bg-[#0f1115] hover:bg-[#22262f]', permission: 'quotations:create', icon: FileText },
  { href: '/leads', label: 'Leads & enquiries', color: 'bg-[#181b21] hover:bg-[#2a2e37]', permission: 'leads:view', icon: Sparkles },
  { href: '/purchasing/requisitions', label: 'Requisitions', color: 'bg-[#5c626d] hover:bg-[#464b54]', permission: 'requisitions:view', icon: ClipboardList },
  { href: '/production/work-orders', label: 'Work orders', color: 'bg-[#0f1115] hover:bg-[#22262f]', permission: 'work_orders:view', icon: Factory },
  { href: '/support', label: 'Support ticket', color: 'bg-[#a51621] hover:bg-[#88121b]', permission: 'support:view', icon: Headphones },
];

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useData<any[]>(q.trim().length >= 2 ? `/search?q=${encodeURIComponent(q.trim())}` : null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="relative min-w-0 flex-1 md:mx-auto md:max-w-lg">
      <label htmlFor="global-search" className="sr-only">Search records</label>
      <div className={`relative flex items-center rounded-full border bg-[#f7f6f2] transition-colors duration-150 ${focused ? 'border-[#c81e2b] bg-white ring-2 ring-[#c81e2b]/15' : 'border-[#dfddd6] hover:border-[#b7b4ac]'}`}>
        <SearchIcon className={`ml-3.5 h-4 w-4 shrink-0 transition-colors ${focused ? 'text-[#c81e2b]' : 'text-[#5c626d]'}`} />
        <input
          ref={inputRef}
          id="global-search"
          data-pill-search
          className="w-full rounded-full bg-transparent px-3 py-2 text-sm text-[#14161a] placeholder:text-[#8b909a] outline-none focus:outline-none focus-visible:outline-none"
          placeholder="Search orders, customers, PO numbers, suppliers…"
          value={q}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 180)}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
        />
        {q ? (
          <button type="button" onClick={() => setQ('')} className="mr-2 rounded-full p-1 text-[#8b6f5c] hover:bg-[#efe2d7] hover:text-[#7f1d1d]" aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="mr-3 hidden rounded-md border border-[#e3d3c6] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#7c4a2d] sm:inline">Ctrl+K</kbd>
        )}
      </div>
      <AnimatePresence>
        {q.trim().length >= 2 && results.data && (
          <motion.ul
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="absolute z-30 mt-2 max-h-80 w-full overflow-auto rounded-xl border border-[#dfd0c2] bg-white p-1.5 shadow-lg"
          >
            {results.data.map((r) => (
              <li key={r.href}>
                <Link href={r.href} onClick={() => setQ('')} className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-[#fdf3ec]">
                  <span>
                    <span className="mr-2 rounded-md bg-[#f5e7de] px-1.5 py-0.5 text-[11px] font-semibold text-[#9b1c1c]">{r.type}</span>
                    <strong className="text-[#2a140f]">{r.ref}</strong>{' '}
                    <span className="text-[#7c4a2d]">{r.label}</span>
                  </span>
                </Link>
              </li>
            ))}
            {!results.data.length && <li className="px-3 py-3 text-center text-sm text-[#8b6f5c]">No matches found.</li>}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

function Notifications() {
  const state = useData<any[]>('/notifications');
  const unread = state.data?.filter((n) => !n.read_at).length ?? 0;
  return (
    <details className="relative">
      <summary className="btn-secondary relative cursor-pointer list-none" onClick={state.reload}>
        <Bell className="h-4 w-4 text-[#9b1c1c]" />
        <span>Alerts{unread ? ` (${unread})` : ''}</span>
        {unread > 0 && <span className="pulse-ring absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#b91c1c]" />}
      </summary>
      <ul className="animate-fade-up absolute right-0 z-30 mt-2 max-h-80 w-72 overflow-auto rounded-xl border border-[#dfd0c2] bg-white p-1.5 shadow-lg">
        {state.data?.map((n) => (
          <li key={n.id} className="border-b border-[#f2e6dc] last:border-0">
            <Link href={n.link ?? '/'} className={`block rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-[#fdf3ec] ${n.read_at ? 'text-[#8b6f5c]' : 'font-semibold text-[#2a140f]'}`}
              onClick={() => api(`/notifications/${n.id}/read`, { method: 'POST' }).then(state.reload)}>{n.title}</Link>
          </li>
        ))}
        {!state.data?.length && <li className="px-3 py-3 text-center text-sm text-[#8b6f5c]">No notifications.</li>}
      </ul>
    </details>
  );
}

function QuickAddFab({ user }: { user: Me }) {
  const [open, setOpen] = useState(false);
  const actions = QUICK_ACTIONS.filter((a) => !a.permission || user.permissions[a.permission]);
  if (!actions.length) return null;

  return (
    <div className="no-print fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2.5">
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="flex flex-col items-end gap-2"
          >
            {actions.map((action, idx) => {
              const Icon = action.icon;
              return (
                <motion.div
                  key={action.href}
                  initial={{ opacity: 0, x: 24, scale: 0.85 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 16, scale: 0.85 }}
                  transition={{ delay: idx * 0.04, type: 'spring', stiffness: 360, damping: 24 }}
                >
                  <Link
                    href={action.href}
                    onClick={() => setOpen(false)}
                    className={`flex items-center gap-2.5 rounded-lg ${action.color} px-4 py-2 text-sm font-semibold text-white shadow-md transition-transform hover:scale-105`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{action.label}</span>
                  </Link>
                </motion.div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
      <motion.button
        type="button"
        whileHover={{ scale: 1.08 }}
        whileTap={{ scale: 0.94 }}
        onClick={() => setOpen((v) => !v)}
        aria-label="Quick create new record"
        aria-expanded={open}
        className="pulse-ring relative flex h-14 w-14 items-center justify-center rounded-full bg-[#c81e2b] text-white shadow-lg transition-colors hover:bg-[#a51621]"
      >
        <motion.span animate={{ rotate: open ? 45 : 0 }} transition={{ duration: 0.2 }}>
          <Plus className="h-6 w-6" />
        </motion.span>
      </motion.button>
    </div>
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
      {(user) => {
        const initials = (user.fullName || user.email || 'U').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();
        return (
          <MeContext.Provider value={user}>
            <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-white focus:p-2">Skip to content</a>
            <div className="min-h-screen md:flex">
              <nav
                id="main-nav"
                aria-label="Main"
                className={`${open ? 'flex flex-col' : 'hidden'} shrink-0 border-r border-[#1f2229] bg-[#0f1115] p-3 text-[#f8f5f0] ${collapsed ? 'md:hidden' : 'md:sticky md:top-0 md:flex md:h-screen md:w-64 md:flex-col'}`}
              >
                <div className="mb-3 flex items-center justify-between gap-2 rounded-[12px] bg-[#181b21] px-2.5 py-2">
                  <Link href="/" className="min-w-0 flex-1">
                    <Image src="/logo-light.png" alt="Trendz Comfortz – home" width={1557} height={768} className="h-auto w-32" loading="eager" />
                  </Link>
                  <button
                    type="button"
                    aria-label="Collapse sidebar"
                    aria-controls="main-nav"
                    onClick={() => (window.matchMedia('(min-width: 48rem)').matches ? setCollapsed(true) : setOpen(false))}
                    className="rounded-lg p-1.5 text-[#e6cfb8] transition-colors hover:bg-[#242830] hover:text-white"
                  >
                    <PanelLeftClose className="h-4 w-4" />
                  </button>
                </div>
                <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
                  {NAV.filter(([, , , permission]) => !permission || user.permissions[permission]).map(([href, label, Icon]) => {
                    const active = href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          aria-current={active ? 'page' : undefined}
                          className={`group flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm transition-colors duration-150 ${active
                            ? 'bg-[#c81e2b] font-semibold text-white'
                            : 'text-[#e6e3dd] hover:bg-[#181b21] hover:text-white'}`}
                        >
                          <Icon className={`h-4 w-4 shrink-0 transition-transform duration-200 ${active ? 'scale-110 text-white' : 'text-[#e6cfb8] group-hover:text-[#fda4af]'}`} />
                          <span className="truncate">{label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-3 border-t border-[#1f2229] pt-2.5">
                  <button
                    type="button"
                    onClick={() => api('/auth/logout', { method: 'POST' }).then(() => window.location.assign('/login'))}
                    className="flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm font-medium text-[#fda4af] transition-colors hover:bg-[#181b21] hover:text-white"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>Sign out</span>
                  </button>
                </div>
              </nav>
              <div className="min-w-0 flex-1">
                <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-[#e6e4dd] bg-white px-4 py-3">
                  <button
                    type="button"
                    className={`btn-secondary ${collapsed ? 'inline-flex' : 'md:hidden'}`}
                    aria-controls="main-nav"
                    aria-label="Open menu"
                    onClick={() => (window.matchMedia('(min-width: 48rem)').matches ? setCollapsed(false) : setOpen(!open))}
                  >
                    <Menu className="h-4 w-4 text-[#14161a]" />
                    <span>Menu</span>
                  </button>
                  {!restricted && <GlobalSearch />}
                  <div className="ml-auto flex items-center gap-2.5">
                    {!restricted && user.permissions['sales_orders:create'] && (
                      <Link href="/orders/new" className="btn hidden sm:inline-flex">
                        <Plus className="h-4 w-4" />
                        <span>New order</span>
                      </Link>
                    )}
                    {!restricted && <Notifications />}
                    <Link
                      href="/account"
                      className="flex items-center gap-2 rounded-full border border-[#dfddd6] bg-[#f7f6f2] py-1 pl-1 pr-3 text-sm font-semibold text-[#14161a] transition-colors hover:border-[#c81e2b] hover:bg-white"
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#c81e2b] text-xs font-bold text-white">
                        {initials}
                      </span>
                      <span className="hidden sm:inline">{user.fullName}</span>
                    </Link>
                  </div>
                </header>
                <main id="main" className="p-4 md:p-6">
                  {!!crumbs.length && (
                    <nav aria-label="Breadcrumb" className="animate-fade-up mb-3 flex flex-wrap items-center gap-1 text-xs font-medium text-[#8b6f5c]">
                      <Link href="/" className="link">Home</Link>
                      {crumbs.map((part, i) => (
                        <span key={`${part}-${i}`}> / {i < crumbs.length - 1
                          ? <Link className="link" href={`/${crumbs.slice(0, i + 1).join('/')}`}>{words(part)}</Link>
                          : <span className="font-semibold text-[#2a140f]">{part.length > 20 ? 'Details' : words(part)}</span>}</span>
                      ))}
                    </nav>
                  )}
                  <motion.div
                    key={path}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {restricted && path !== '/account' ? null : children}
                  </motion.div>
                </main>
              </div>
              {!restricted && <QuickAddFab user={user} />}
            </div>
          </MeContext.Provider>
        );
      }}
    </Loaded>
  );
}
