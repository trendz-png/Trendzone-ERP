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

/* Neat & Clean Solid Red & Light Brown Palette */
const PALETTE = ['#9b1c1c', '#a47551', '#c2410c', '#c49a76', '#b45309', '#b91c1c', '#8c6244', '#dc2626'];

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
    const duration = 700;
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
  label, value, href, icon: Icon, color, isMoney = false, delay = 0,
}: {
  label: string;
  value: number;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  isMoney?: boolean;
  delay?: number;
}) {
  const inner = (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -3 }}
      className="group rounded-xl border border-[#e5d7ca] bg-white p-5 shadow-sm transition-shadow hover:border-[#9b1c1c]/40 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#6b442a]">{label}</p>
          <p className="mt-2 text-3xl font-extrabold tracking-tight text-[#2f1b14] tabular-nums">
            <CountUp value={value} prefix={isMoney ? '₹' : ''} />
          </p>
        </div>
        <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${color} text-white transition-transform duration-200 group-hover:scale-110`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      {href && (
        <div className="mt-3 flex items-center gap-1 text-xs font-semibold text-[#9b1c1c]">
          <span>View details</span>
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
        </div>
      )}
    </motion.div>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

/** Clean animated flat Order-to-Cash Flow Map using live /dashboard counts. */
function LiveOperationsMap({ data }: { data: Record<string, any[]> }) {
  const sum = (arr?: any[]) => (arr ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0);
  const nodes = [
    { id: 'crm', x: 75, y: 115, label: 'CRM & Leads', count: sum(data.leadsByStatus) + sum(data.quotationsByStatus), color: '#9b1c1c' },
    { id: 'sales', x: 225, y: 55, label: 'Sales Orders', count: sum(data.ordersByStatus), color: '#7f1d1d' },
    { id: 'pur', x: 225, y: 175, label: 'Purchasing', count: sum(data.requisitionsByStatus) + sum(data.purchaseOrdersByStatus), color: '#a47551' },
    { id: 'prod', x: 400, y: 115, label: 'Manufacturing', count: sum(data.workOrdersByStatus), color: '#c49a76' },
    { id: 'qc', x: 560, y: 55, label: 'QC & Gate', count: Number(data.pendingInspections?.[0]?.count ?? 0) + Number(data.pendingFinalQc?.[0]?.count ?? 0), color: '#b91c1c' },
    { id: 'inv', x: 560, y: 175, label: 'Inventory', count: sum(data.stockSummary), color: '#8c6244' },
    { id: 'fin', x: 720, y: 115, label: 'Finance & AP', count: sum(data.invoicesByStatus), color: '#9b1c1c' },
  ];
  const edges: [number, number][] = [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [3, 5], [4, 6], [5, 6]];

  return (
    <Card title="Live Order-to-Cash Flow Map">
      <div className="overflow-x-auto rounded-lg border border-[#e5d7ca] bg-[#f5ece3] p-4">
        <svg viewBox="0 0 800 230" className="h-auto w-full min-w-[620px]" role="img" aria-label="Animated live order to cash flow map">
          {edges.map(([a, b], i) => {
            const na = nodes[a];
            const nb = nodes[b];
            const mx = (na.x + nb.x) / 2;
            const d = `M ${na.x} ${na.y} C ${mx} ${na.y}, ${mx} ${nb.y}, ${nb.x} ${nb.y}`;
            return (
              <g key={i}>
                <path d={d} fill="none" stroke="#dccab8" strokeWidth="3" />
                <path d={d} fill="none" stroke="#9b1c1c" strokeWidth="2" className="flow-dash" />
              </g>
            );
          })}
          {nodes.map((n) => (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y} r="28" fill={n.color} opacity="0.22">
                <animate attributeName="r" values="24;36;24" dur="2.8s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.28;0.05;0.28" dur="2.8s" repeatCount="indefinite" />
              </circle>
              <circle cx={n.x} cy={n.y} r="22" fill="#ffffff" stroke={n.color} strokeWidth="3" />
              <text x={n.x} y={n.y + 5} textAnchor="middle" fill="#3e2c20" fontSize="13" fontWeight="800">{n.count}</text>
              <text x={n.x} y={n.y + 42} textAnchor="middle" fill="#5c3d28" fontSize="11" fontWeight="700">{n.label}</text>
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
      {/* Clean Solid Light Brown Hero Banner */}
      <motion.section
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="rounded-xl border border-[#e3d2c0] bg-[#f3e7db] p-6 text-[#3e2c20] md:p-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#7a5438] border border-[#e3d2c0]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#9b1c1c]" />
              <span>TrendzOne Live Command Center</span>
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-[#3e2c20] md:text-3xl">
              Welcome back, {me.fullName || 'Team'}
            </h1>
            <p className="mt-1 text-sm text-[#7a5438]">
              Real-time sales, procurement, manufacturing, quality, inventory &amp; finance analytics.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('sales_orders:create') && (
              <Link href="/orders/new" className="inline-flex items-center gap-1.5 rounded-lg bg-[#9b1c1c] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#7f1d1d]">
                <Plus className="h-4 w-4" /> New Order
              </Link>
            )}
            {can('quotations:create') && (
              <Link href="/quotations/new" className="inline-flex items-center gap-1.5 rounded-lg bg-[#a47551] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#8c6244]">
                <Sparkles className="h-4 w-4" /> New Quote
              </Link>
            )}
            <button
              type="button"
              onClick={() => setShowTables((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#c9b099] bg-white px-4 py-2 text-sm font-semibold text-[#5c3d28] transition-colors hover:bg-[#faf5ef]"
            >
              <Activity className="h-4 w-4" />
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
            return <Card><p className="text-sm text-[#6b442a]">No dashboard figures are available for your role yet.</p></Card>;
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
              {/* Clean Solid KPI Cards */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {data.ordersByStatus && (
                  <KpiCard label="Total sales orders" value={totalOrders} href="/orders" icon={ShoppingCart} color="bg-[#9b1c1c]" delay={0.04} />
                )}
                {data.approvedByChannel && (
                  <KpiCard label="Approved revenue" value={approvedValue} href="/orders" icon={TrendingUp} color="bg-[#a47551]" isMoney delay={0.08} />
                )}
                {data.workOrdersByStatus && (
                  <KpiCard label="Work orders" value={totalWorkOrders} href="/production/work-orders" icon={Factory} color="bg-[#8c6244]" delay={0.12} />
                )}
                {data.purchaseOrdersByStatus && (
                  <KpiCard label="Purchase orders" value={totalPOs} href="/purchasing/orders" icon={Truck} color="bg-[#b45309]" delay={0.16} />
                )}
                {qcCount !== undefined && (
                  <KpiCard label="Pending incoming QC" value={Number(qcCount)} href="/purchasing/inspections" icon={ClipboardCheck} color="bg-[#7c4a2d]" delay={0.2} />
                )}
                {finalQcCount !== undefined && (
                  <KpiCard label="Pending final QC" value={Number(finalQcCount)} href="/production/qc" icon={CheckCircle2} color="bg-[#881337]" delay={0.24} />
                )}
                {reorderCount !== undefined && (
                  <KpiCard
                    label="Reorder alerts"
                    value={Number(reorderCount)}
                    href="/inventory/reorder"
                    icon={reorderCount > 0 ? AlertTriangle : Boxes}
                    color={reorderCount > 0 ? 'bg-[#b91c1c]' : 'bg-[#5c2c18]'}
                    delay={0.28}
                  />
                )}
                {data.invoicesByStatus && (
                  <KpiCard
                    label="Supplier invoices"
                    value={(data.invoicesByStatus ?? []).reduce((s, r) => s + Number(r.count ?? 0), 0)}
                    href="/purchasing/invoices"
                    icon={Wallet}
                    color="bg-[#a47551]"
                    delay={0.32}
                  />
                )}
              </div>

              {/* Clean Animated Order-to-Cash Flow Map */}
              <LiveOperationsMap data={data} />

              {/* Clean Solid Red & Brown Animated Charts */}
              <div className="grid gap-4 lg:grid-cols-2">
                {!!salesChart.length && (
                  <Card title="Sales Orders by Status">
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={salesChart}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe4da" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
                          <Bar dataKey="count" name="Orders" fill="#9b1c1c" radius={[6, 6, 0, 0]} animationDuration={850} />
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
                          <Pie data={channelChart} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={3} animationDuration={900}>
                            {channelChart.map((_, idx) => <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />)}
                          </Pie>
                          <Tooltip formatter={(val) => money(Number(val ?? 0))} contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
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
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe4da" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
                          <Area type="monotone" dataKey="count" name="POs" stroke="#a47551" strokeWidth={2.5} fill="#eddcd0" fillOpacity={0.7} animationDuration={900} />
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
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe4da" />
                          <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
                          <Bar dataKey="count" name="Work Orders" fill="#a47551" radius={[6, 6, 0, 0]} animationDuration={850} />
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
                          <Pie data={stockChart} dataKey="qty" nameKey="name" outerRadius={88} paddingAngle={2} animationDuration={900}>
                            {stockChart.map((_, idx) => <Cell key={idx} fill={PALETTE[(idx + 1) % PALETTE.length]} />)}
                          </Pie>
                          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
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
                          <CartesianGrid strokeDasharray="3 3" stroke="#efe4da" />
                          <XAxis type="number" tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11, fill: '#6b442a' }} />
                          <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e5d7ca' }} />
                          <Bar dataKey="count" name="Records" radius={[0, 6, 6, 0]} animationDuration={850}>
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
