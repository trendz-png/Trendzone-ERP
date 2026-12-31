'use client';

import { motion } from 'framer-motion';
import {
  AlertTriangle, ArrowRight, Boxes, CheckCircle2, ClipboardCheck, ClipboardList,
  Factory, FileText, Plus, ShoppingCart, Sparkles, TrendingUp, Truck, Wallet,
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

/* Trendz Comfortz Official Website Palette (trendzcomfortz.in) */
const PALETTE = ['#c81e2b', '#0f1115', '#d9b693', '#5c626d', '#a51621', '#34a853', '#0284c7'];

const MODULES: { key: string; title: string; href: string }[] = [
  { key: 'ordersByStatus', title: 'Sales orders', href: '/orders' },
  { key: 'approvedByChannel', title: 'Approved order value by channel', href: '/orders' },
  { key: 'quotationsByStatus', title: 'Quotations', href: '/quotations' },
  { key: 'leadsByStatus', title: 'Leads', href: '/leads' },
  { key: 'purchaseOrdersByStatus', title: 'Purchase orders', href: '/purchasing/orders' },
  { key: 'requisitionsByStatus', title: 'Purchase requisitions', href: '/purchasing/requisitions' },
  { key: 'invoicesByStatus', title: 'Supplier invoices', href: '/purchasing/invoices' },
  { key: 'workOrdersByStatus', title: 'Work orders', href: '/production/work-orders' },
  { key: 'stockSummary', title: 'Stock balances', href: '/inventory' },
];

function CountUp({ value, prefix = '' }: { value: number; prefix?: string }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const duration = 650;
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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      whileHover={{ y: -2 }}
      className="group rounded-[14px] border border-[#e6e4dd] bg-white p-4 transition-all hover:border-[#c81e2b]/45 hover:shadow-md"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold uppercase tracking-wider text-[#5c626d]">{label}</p>
          <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#14161a] tabular-nums">
            <CountUp value={value} prefix={isMoney ? '₹' : ''} />
          </p>
        </div>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] ${color} text-white transition-transform duration-200 group-hover:scale-105`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      {href && (
        <div className="mt-2.5 flex items-center gap-1 text-xs font-semibold text-[#c81e2b]">
          <span>Open</span>
          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
        </div>
      )}
    </motion.div>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

export default function Dashboard() {
  const me = useMe();
  const can = useCan();
  const state = useData<Record<string, any[]>>('/dashboard');

  return (
    <div className="space-y-5">
      {/* Clean Editorial Header */}
      <motion.section
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="rounded-[16px] border border-[#1f2229] bg-[#0d0b0a] px-6 py-5 text-[#f8f5f0]"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#e6cfb8]">
              Trendz Comfortz · Overview Dashboard
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Welcome back, {me.fullName || 'Team'}
            </h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('sales_orders:create') && (
              <Link href="/orders/new" className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#c81e2b] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#a51621]">
                <Plus className="h-4 w-4" /> New Order
              </Link>
            )}
            {can('quotations:create') && (
              <Link href="/quotations/new" className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#2f333c] bg-[#181b21] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#242830]">
                <FileText className="h-4 w-4 text-[#e6cfb8]" /> New Quotation
              </Link>
            )}
          </div>
        </div>
      </motion.section>

      <Loaded state={state}>
        {(data) => {
          const sum = (arr?: any[], field = 'count') => (arr ?? []).reduce((s, r) => s + Number(r[field] ?? 0), 0);
          const qcCount = data.pendingInspections?.[0]?.count;
          const reorderCount = data.reorderAlerts?.[0]?.count;
          const finalQcCount = data.pendingFinalQc?.[0]?.count;

          const visibleModules = MODULES.filter((m) => data[m.key]);
          if (!visibleModules.length && qcCount === undefined && reorderCount === undefined && finalQcCount === undefined) {
            return <Card><p className="text-sm text-[#5c626d]">No dashboard figures are available for your role yet.</p></Card>;
          }

          const salesChart = (data.ordersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0), value: Number(r.value ?? 0) }));
          const channelChart = (data.approvedByChannel ?? []).map((r: any) => ({ name: words(r.label), value: Number(r.value ?? 0) }));
          const poChart = (data.purchaseOrdersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0) }));
          const woChart = (data.workOrdersByStatus ?? []).map((r: any) => ({ name: words(r.label), count: Number(r.count ?? 0) }));
          const stockChart = (data.stockSummary ?? []).map((r: any) => ({ name: words(r.label), qty: Number(r.quantity ?? 0) }));
          const hasCharts = salesChart.length > 0 || channelChart.length > 0 || poChart.length > 0 || woChart.length > 0 || stockChart.length > 0;

          // Unified overview rows covering EVERY module returned by /dashboard.
          const summaryRows = visibleModules.map((m) => {
            const arr = data[m.key] ?? [];
            const records = arr.some((r: any) => r.count !== undefined) ? sum(arr, 'count') : arr.length;
            const qty = arr.some((r: any) => r.quantity !== undefined) ? sum(arr, 'quantity') : null;
            const value = arr.some((r: any) => r.value !== undefined) ? sum(arr, 'value') : null;
            return { id: m.key, module: m.title, href: m.href, records, qty, value };
          });

          return (
            <>
              {/* Complete KPI Summary Grid — All Live Metrics */}
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                {data.ordersByStatus && (
                  <KpiCard label="Sales orders" value={sum(data.ordersByStatus)} href="/orders" icon={ShoppingCart} color="bg-[#c81e2b]" delay={0.02} />
                )}
                {data.approvedByChannel && (
                  <KpiCard label="Approved revenue" value={sum(data.approvedByChannel, 'value')} href="/orders" icon={TrendingUp} color="bg-[#0f1115]" isMoney delay={0.05} />
                )}
                {data.quotationsByStatus && (
                  <KpiCard label="Quotations" value={sum(data.quotationsByStatus)} href="/quotations" icon={FileText} color="bg-[#5c626d]" delay={0.08} />
                )}
                {data.leadsByStatus && (
                  <KpiCard label="Leads" value={sum(data.leadsByStatus)} href="/leads" icon={Sparkles} color="bg-[#a51621]" delay={0.11} />
                )}
                {data.purchaseOrdersByStatus && (
                  <KpiCard label="Purchase orders" value={sum(data.purchaseOrdersByStatus)} href="/purchasing/orders" icon={Truck} color="bg-[#0f1115]" delay={0.14} />
                )}
                {data.requisitionsByStatus && (
                  <KpiCard label="Requisitions" value={sum(data.requisitionsByStatus)} href="/purchasing/requisitions" icon={ClipboardList} color="bg-[#5c626d]" delay={0.17} />
                )}
                {data.workOrdersByStatus && (
                  <KpiCard label="Work orders" value={sum(data.workOrdersByStatus)} href="/production/work-orders" icon={Factory} color="bg-[#c81e2b]" delay={0.2} />
                )}
                {data.invoicesByStatus && (
                  <KpiCard label="Supplier invoices" value={sum(data.invoicesByStatus)} href="/purchasing/invoices" icon={Wallet} color="bg-[#181b21]" delay={0.23} />
                )}
                {qcCount !== undefined && (
                  <KpiCard label="Pending incoming QC" value={Number(qcCount)} href="/purchasing/inspections" icon={ClipboardCheck} color="bg-[#5c626d]" delay={0.26} />
                )}
                {finalQcCount !== undefined && (
                  <KpiCard label="Pending final QC" value={Number(finalQcCount)} href="/production/qc" icon={CheckCircle2} color="bg-[#a51621]" delay={0.29} />
                )}
                {reorderCount !== undefined && (
                  <KpiCard
                    label="Reorder alerts"
                    value={Number(reorderCount)}
                    href="/inventory/reorder"
                    icon={reorderCount > 0 ? AlertTriangle : Boxes}
                    color={reorderCount > 0 ? 'bg-[#c81e2b]' : 'bg-[#34a853]'}
                    delay={0.32}
                  />
                )}
              </div>

              {/* Clean Animated Charts (Only Shown When Data Exists) */}
              {hasCharts && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {!!salesChart.length && (
                    <Card title="Sales Orders by Status">
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={salesChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                            <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <YAxis tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e6e4dd' }} />
                            <Bar dataKey="count" name="Orders" fill="#c81e2b" radius={[6, 6, 0, 0]} animationDuration={800} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </Card>
                  )}
                  {!!channelChart.length && (
                    <Card title="Approved Revenue by Channel">
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={channelChart} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={3} animationDuration={850}>
                              {channelChart.map((_, idx) => <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />)}
                            </Pie>
                            <Tooltip formatter={(val) => money(Number(val ?? 0))} contentStyle={{ borderRadius: 8, border: '1px solid #e6e4dd' }} />
                            <Legend />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    </Card>
                  )}
                  {!!poChart.length && (
                    <Card title="Purchase Order Pipeline">
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={poChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                            <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <YAxis tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e6e4dd' }} />
                            <Area type="monotone" dataKey="count" name="POs" stroke="#0f1115" strokeWidth={2} fill="#e6cfb8" fillOpacity={0.75} animationDuration={850} />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </Card>
                  )}
                  {!!woChart.length && (
                    <Card title="Manufacturing Work Orders">
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={woChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#eceae4" />
                            <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <YAxis tick={{ fontSize: 11, fill: '#5c626d' }} />
                            <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e6e4dd' }} />
                            <Bar dataKey="count" name="Work Orders" fill="#0f1115" radius={[6, 6, 0, 0]} animationDuration={800} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </Card>
                  )}
                  {!!stockChart.length && (
                    <Card title="Stock Balances Distribution">
                      <div className="h-60 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={stockChart} dataKey="qty" nameKey="name" outerRadius={84} paddingAngle={2} animationDuration={850}>
                              {stockChart.map((_, idx) => <Cell key={idx} fill={PALETTE[idx % PALETTE.length]} />)}
                            </Pie>
                            <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #e6e4dd' }} />
                            <Legend />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    </Card>
                  )}
                </div>
              )}

              {/* Unified All-Modules Record Summary Cards */}
              <section className="space-y-3">
                <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-[#14161a]">
                  <span className="h-2 w-2 rounded-full bg-[#c81e2b]" aria-hidden="true" />
                  All Modules Record Summary
                </h2>
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {summaryRows.map((r, idx) => (
                    <motion.div
                      key={r.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: idx * 0.03, duration: 0.28 }}
                      whileHover={{ y: -2 }}
                    >
                      <Link
                        href={r.href}
                        className="group flex h-full flex-col justify-between rounded-[14px] border border-[#e6e4dd] bg-white p-4 transition-all hover:border-[#c81e2b]/50 hover:shadow-md"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-[#14161a] group-hover:text-[#c81e2b]">{r.module}</h3>
                          <ArrowRight className="h-4 w-4 shrink-0 text-[#5c626d] transition-transform group-hover:translate-x-0.5 group-hover:text-[#c81e2b]" />
                        </div>
                        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#f0eee9] pt-3">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5c626d]">Records</p>
                            <p className="mt-0.5 text-lg font-extrabold text-[#14161a] tabular-nums">{r.records.toLocaleString('en-IN')}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5c626d]">Total Qty</p>
                            <p className="mt-0.5 text-lg font-extrabold text-[#14161a] tabular-nums">{r.qty !== null ? r.qty.toLocaleString('en-IN') : '—'}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5c626d]">Value</p>
                            <p className="mt-0.5 truncate text-sm font-extrabold text-[#c81e2b] tabular-nums">{r.value !== null ? money(r.value) : '—'}</p>
                          </div>
                        </div>
                      </Link>
                    </motion.div>
                  ))}
                </div>
              </section>

              {/* Detailed Breakdown Tables (Only for modules that have records) */}
              {visibleModules.some((m) => (data[m.key] ?? []).length > 0) && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {visibleModules.filter((m) => (data[m.key] ?? []).length > 0).map((m) => (
                    <Card key={m.key} title={m.title}>
                      <DataTable caption={m.title} rows={data[m.key]} empty="No records yet." columns={[
                        { label: 'Status / Group', value: (r: any) => words(r.label) },
                        ...(data[m.key].some((r: any) => r.count !== undefined) ? [{ label: 'Count', value: (r: any) => r.count, numeric: true }] : []),
                        ...(data[m.key].some((r: any) => r.quantity !== undefined) ? [{ label: 'Qty', value: (r: any) => r.quantity, numeric: true }] : []),
                        ...(data[m.key].some((r: any) => r.value !== undefined) ? [{ label: 'Value', value: (r: any) => r.value, render: (r: any) => money(r.value), numeric: true }] : []),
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
