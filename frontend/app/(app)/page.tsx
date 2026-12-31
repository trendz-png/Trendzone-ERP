'use client';

import { motion } from 'framer-motion';
import {
  Activity, AlertTriangle, ArrowRight, Boxes, CheckCircle2, ClipboardCheck,
  Factory, Plus, ShoppingCart, Sparkles, TrendingUp, Truck, Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { useCan, useMe } from '@/components/shell';
import { Card, DataTable, Loaded } from '@/components/ui';
import { money, useData, words } from '@/lib/api';

/* Luxury Red & Brown Palette */
const PALETTE = ['#9b1c1c', '#7c4a2d', '#c93b2b', '#b45309', '#5c2c18', '#dc2626', '#9a5b32', '#7f1d1d'];

const PANELS = [
  ['ordersByStatus', 'Sales orders by status'],
  ['approvedByChannel', 'Approved order value by channel'],
  ['quotationsByStatus', 'Quotations by status'],
  ['leadsByStatus', 'Leads by status'],
  ['purchaseOrdersByStatus', 'Purchase orders by status'],
  ['requisitionsByStatus', 'Purchase requisitions by status'],
  ['invoicesByStatus', 'Supplier invoices by status'],
  ['workOrdersByStatus', 'Work orders by status'],
  ['stockSummary', 'Stock balances by status'],
];

function CountUp({ value, prefix = '' }: { value: number; prefix?: string }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const duration = 750;
    let raf = 0;
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(value * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{prefix}{display.toLocaleString('en-IN')}</>;
}

function KpiCard({
  label, value, href, icon: Icon, gradient, isMoney = false, delay = 0,
}: {
  label: string;
  value: number;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  gradient: string;
  isMoney?: boolean;
  delay?: number;
}) {
  const inner = (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -5, scale: 1.02 }}
      className="group relative overflow-hidden rounded-2xl border border-[#eadcd0] bg-white/95 p-5 shadow-md shadow-[#43231a]/10 backdrop-blur-md transition-shadow hover:border-[#c99573] hover:shadow-xl hover:shadow-[#7f1d1d]/15"
    >
      <div className={`absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br ${gradient} opacity-15 blur-xl transition-transform duration-500 group-hover:scale-150`} />
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#7c4a2d]">{label}</p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-[#2a140f] tabular-nums">
            <CountUp value={value} prefix={isMoney ? '₹' : ''} />
          </p>
        </div>
        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${gradient} text-white shadow-lg shadow-[#43231a]/20 transition-transform duration-300 group-hover:rotate-6 group-hover:scale-110`}>
          <Icon className="h-6 w-6" />
        </div>
      </div>
      {href && (
        <div className="relative mt-3 flex items-center gap-1 text-xs font-semibold text-[#9b1c1c] opacity-85 transition-opacity group-hover:opacity-100">
          <span>View details</span>
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
        </div>
      )}
    </motion.div>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

/** Animated live operations flow map summarizing actual module counts from /dashboard. */
function LiveOperationsMap({ data }: { data: Record<string, any[]> }) {
  const sum = (arr?: any[]) => (arr ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0);
  const nodes = [
    { id: 'crm', x: 75, y: 115, label: 'CRM & Leads', count: sum(data.leadsByStatus) + sum(data.quotationsByStatus), color: '#c93b2b' },
    { id: 'sales', x: 225, y: 55, label: 'Sales Orders', count: sum(data.ordersByStatus), color: '#9b1c1c' },
    { id: 'pur', x: 225, y: 175, label: 'Purchasing', count: sum(data.requisitionsByStatus) + sum(data.purchaseOrdersByStatus), color: '#b45309' },
    { id: 'prod', x: 400, y: 115, label: 'Manufacturing', count: sum(data.workOrdersByStatus), color: '#d97706' },
    { id: 'qc', x: 560, y: 55, label: 'QC & Gate', count: Number(data.pendingInspections?.[0]?.count ?? 0) + Number(data.pendingFinalQc?.[0]?.count ?? 0), color: '#dc2626' },
    { id: 'inv', x: 560, y: 175, label: 'Inventory', count: sum(data.stockSummary), color: '#9a5b32' },
    { id: 'fin', x: 720, y: 115, label: 'Finance & AP', count: sum(data.invoicesByStatus), color: '#ea580c' },
  ];
  const edges: [number, number][] = [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [3, 5], [4, 6], [5, 6]];

  return (
    <Card title="Live Order-to-Cash Flow Map">
      <div className="overflow-x-auto rounded-xl bg-gradient-to-br from-[#2a140f] via-[#3c1d15] to-[#1f0e0a] p-4 shadow-inner">
        <svg viewBox="0 0 800 230" className="h-auto w-full min-w-[620px]" role="img" aria-label="Animated live order to cash flow map">
          <defs>
            <linearGradient id="edgeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#ef4444" stopOpacity="0.95" />
              <stop offset="50%" stopColor="#d97706" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#c27849" stopOpacity="0.95" />
            </linearGradient>
          </defs>
          {edges.map(([a, b], i) => {
            const na = nodes[a];
            const nb = nodes[b];
            const mx = (na.x + nb.x) / 2;
            const d = `M ${na.x} ${na.y} C ${mx} ${na.y}, ${mx} ${nb.y}, ${nb.x} ${nb.y}`;
            return (
              <g key={i}>
                <path d={d} fill="none" stroke="rgba(255,235,220,0.14)" strokeWidth="4" />
                <path d={d} fill="none" stroke="url(#edgeGrad)" strokeWidth="2.5" className="flow-dash" />
              </g>
            );
          })}
          {nodes.map((n) => (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y} r="30" fill={n.color} opacity="0.2">
                <animate attributeName="r" values="26;38;26" dur="2.8s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.28;0.05;0.28" dur="2.8s" repeatCount="indefinite" />
              </circle>
              <circle cx={n.x} cy={n.y} r="22" fill="#2a140f" stroke={n.color} strokeWidth="3" />
              <text x={n.x} y={n.y + 5} textAnchor="middle" fill="#ffffff" fontSize="13" fontWeight="800">{n.count}</text>
              <text x={n.x} y={n.y + 42} textAnchor="middle" fill="#f3e5d8" fontSize="11" fontWeight="600">{n.label}</text>
            </g>
          ))}
        </svg>
      </div>
    </Card>
  );
}

export default function Dashboard() {
  const me = useMe();
  const can = useCan();
  const state = useData<Record<string, any[]>>('/dashboard');
  const [showTables, setShowTables] = useState(false);

  return (
    <div className="space-y-5">
      {/* Animated Hero Command Banner */}
      <motion.section
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="hero-aurora relative overflow-hidden rounded-3xl p-6 text-white shadow-xl shadow-[#2a140f]/25 md:p-7"
      >
        <div className="pointer-events-none absolute -right-12 -top-12 h-52 w-52 rounded-full bg-[#dc2626]/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-12 left-1/3 h-48 w-48 rounded-full bg-[#b45309]/25 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#fbbf24]" />
              <span>TrendzOne Live Command Center</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">
              Welcome back, {me.fullName || 'Team'}
            </h1>
            <p className="mt-1 text-sm text-[#f7e3d4]/90">
              Real-time sales, procurement, manufacturing, quality, inventory &amp; finance analytics.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('sales_orders:create') && (
              <Link href="/orders/new" className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold text-[#7f1d1d] shadow-lg transition-transform hover:-translate-y-0.5 hover:shadow-xl">
                <Plus className="h-4 w-4 text-[#9b1c1c]" /> New Order
              </Link>
            )}
            {can('quotations:create') && (
              <Link href="/quotations/new" className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/25 backdrop-blur transition-all hover:bg-white/25">
                <Sparkles className="h-4 w-4 text-[#fcd34d]" /> New Quote
              </Link>
            )}
            <button
              type="button"
              onClick={() => setShowTables((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/25 backdrop-blur transition-all hover:bg-white/25"
            >
              <Activity className="h-4 w-4 text-[#fca5a5]" />
              {showTables ? 'Hide Tables' : 'Show Tables'}
            </button>
          </div>
        </div>
      </motion.section>

      <Loaded state={state}>
        {(data) => {
          const panels = PANELS.filter(([key]) => data[key]);
          const qcCount = data.pendingInspections?.[0]?.count;
          const reorderCount = data.reorderAlerts?.[0]?.count;
          const finalQcCount = data.pendingFinalQc?.[0]?.count;

          const totalOrders = (data.ordersByStatus ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0);
          const approvedValue = (data.approvedByChannel ?? []).reduce((s, r) => s + Number(r.value ?? 0), 0);
          const totalWorkOrders = (data.workOrdersByStatus ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0);
          const totalPOs = (data.purchaseOrdersByStatus ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0);

          if (!panels.length && qcCount === undefined && reorderCount === undefined && finalQcCount === undefined) {
            return <Card><p className="text-sm text-[#7c4a2d]">No dashboard figures are available for your role yet.</p></Card>;
          }

          const salesChart = (data.ordersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0), value: Number(r.value ?? 0) }));
          const channelChart = (data.approvedByChannel ?? []).map((r: any) => ({ name: words(r.label), value: Number(r.value ?? 0) }));
          const poChart = (data.purchaseOrdersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0), value: Number(r.value ?? 0) }));
          const woChart = (data.workOrdersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0), qty: Number(r.quantity ?? 0) }));
          const stockChart = (data.stockSummary ?? []).map((r: any) => ({ name: words(r.label), qty: Number(r.quantity ?? 0), value: Number(r.value ?? 0) }));
          const funnelChart = [
            ...(data.leadsByStatus ?? []).map((r: any) => ({ name: `Lead: ${words(r.label)}`, count: Number(r.count ?? 0) })),
            ...(data.quotationsByStatus ?? []).map((r: any) => ({ name: `Quote: ${words(r.label)}`, count: Number(r.count ?? 0) })),
          ];

          return (
            <>
              {/* Animated KPI Grid */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {data.ordersByStatus && (
                  <KpiCard label="Total sales orders" value={totalOrders} href="/orders" icon={ShoppingCart} gradient="from-[#7f1d1d] to-[#c93b2b]" delay={0.05} />
                )}
                {data.approvedByChannel && (
                  <KpiCard label="Approved revenue" value={approvedValue} href="/orders" icon={TrendingUp} gradient="from-[#5c2c18] to-[#9a5b32]" isMoney delay={0.1} />
                )}
                {data.workOrdersByStatus && (
                  <KpiCard label="Work orders" value={totalWorkOrders} href="/production/work-orders" icon={Factory} gradient="from-[#9b1c1c] to-[#7c4a2d]" delay={0.15} />
                )}
                {data.purchaseOrdersByStatus && (
                  <KpiCard label="Purchase orders" value={totalPOs} href="/purchasing/orders" icon={Truck} gradient="from-[#78350f] to-[#b45309]" delay={0.2} />
                )}
                {qcCount !== undefined && (
                  <KpiCard label="Pending incoming QC" value={Number(qcCount)} href="/purchasing/inspections" icon={ClipboardCheck} gradient="from-[#6b3e26] to-[#b7795b]" delay={0.25} />
                )}
                {finalQcCount !== undefined && (
                  <KpiCard label="Pending final QC" value={Number(finalQcCount)} href="/production/qc" icon={CheckCircle2} gradient="from-[#881337] to-[#be123c]" delay={0.3} />
                )}
                {reorderCount !== undefined && (
                  <KpiCard
                    label="Reorder alerts"
                    value={Number(reorderCount)}
                    href="/inventory/reorder"
                    icon={reorderCount > 0 ? AlertTriangle : Boxes}
                    gradient={reorderCount > 0 ? 'from-[#991b1b] to-[#dc2626]' : 'from-[#5c2c18] to-[#8c5a2b]'}
                    delay={0.35}
                  />
                )}
                {data.invoicesByStatus && (
                  <KpiCard
                    label="Supplier invoices"
                    value={(data.invoicesByStatus ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0)}
                    href="/purchasing/invoices"
                    icon={Wallet}
                    gradient="from-[#43231a] to-[#7c4a2d]"
                    delay={0.4}
                  />
                )}
              </div>

              {/* Animated Live Order-to-Cash Flow Map */}
              <LiveOperationsMap data={data} />

              {/* Colorful Red & Brown Animated Charts Grid */}
              <div className="grid gap-4 lg:grid-cols-2">
                {!!salesChart.length && (
                  <Card title="Sales Orders by Status">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={salesChart}>
                          <defs>
                            <linearGradient id="salesBar" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#c93b2b" />
                              <stop offset="100%" stopColor="#7f1d1d" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe2d7" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Bar dataKey="count" name="Orders" fill="url(#salesBar)" radius={[10, 10, 0, 0]} animationDuration={900} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}

                {!!channelChart.length && (
                  <Card title="Approved Revenue by Channel">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={channelChart} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={4} animationDuration={1000}>
                            {channelChart.map((_, idx) => <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />)}
                          </Pie>
                          <Tooltip formatter={(val) => money(Number(val ?? 0))} contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}

                {!!poChart.length && (
                  <Card title="Purchasing Order Pipeline">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={poChart}>
                          <defs>
                            <linearGradient id="poArea" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#b45309" stopOpacity={0.65} />
                              <stop offset="95%" stopColor="#b45309" stopOpacity={0.05} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe2d7" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Area type="monotone" dataKey="count" name="POs" stroke="#b45309" strokeWidth={3} fill="url(#poArea)" animationDuration={1000} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}

                {!!woChart.length && (
                  <Card title="Manufacturing Work Orders">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={woChart}>
                          <defs>
                            <linearGradient id="woBar" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#9a5b32" />
                              <stop offset="100%" stopColor="#43231a" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe2d7" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Bar dataKey="count" name="Work Orders" fill="url(#woBar)" radius={[10, 10, 0, 0]} animationDuration={900} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}

                {!!stockChart.length && (
                  <Card title="Stock Balances Distribution">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={stockChart} dataKey="qty" nameKey="name" outerRadius={88} paddingAngle={3} animationDuration={1000}>
                            {stockChart.map((_, idx) => <Cell key={idx} fill={PALETTE[(idx + 2) % PALETTE.length]} />)}
                          </Pie>
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}

                {!!funnelChart.length && (
                  <Card title="Leads & Quotations Activity">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={funnelChart} layout="vertical" margin={{ left: 30 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe2d7" />
                          <XAxis type="number" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e3d3c6', boxShadow: '0 10px 25px rgba(42,20,15,0.12)' }} />
                          <Bar dataKey="count" name="Records" radius={[0, 10, 10, 0]} animationDuration={900}>
                            {funnelChart.map((_, idx) => <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </Card>
                )}
              </div>

              {/* Optional detailed tables */}
              {showTables && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {panels.map(([key, title]) => (
                    <Card key={key} title={title}>
                      <DataTable caption={title} rows={data[key]} empty="No records yet." columns={[
                        { label: 'Group', value: (r: any) => words(r.label) },
                        ...(data[key].some((r) => r.count !== undefined) ? [{ label: 'Count', value: (r: any) => r.count, numeric: true }] : []),
                        ...(data[key].some((r) => r.quantity !== undefined) ? [{ label: 'Qty', value: (r: any) => r.quantity, numeric: true }] : []),
                        ...(data[key].some((r) => r.value !== undefined) ? [{ label: 'Value', value: (r: any) => r.value, render: (r: any) => money(r.value), numeric: true }] : []),
                      ]} />
                    </Card>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}
