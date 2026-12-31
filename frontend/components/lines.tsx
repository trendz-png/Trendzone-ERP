'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { money } from '@/lib/api';

export interface DraftLine {
  key: number;
  id?: string;
  productId: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
}

export const emptyLine = (): DraftLine => ({ key: Math.random(), productId: '', quantity: '1', unitPrice: '', discountPct: '' });

export const toPayload = (lines: DraftLine[]) => lines.map(({ key: _key, id, productId, quantity, unitPrice, discountPct }) => ({
  id, productId, quantity, unitPrice: unitPrice || undefined, discountPct: discountPct || undefined,
}));

export function useLines(initial?: DraftLine[]) {
  return useState<DraftLine[]>(initial ?? [emptyLine()]);
}

/** Prices and tax are calculated by the server when the document is saved. */
export function LinesEditor({ lines, onChange, products, priceList }: {
  lines: DraftLine[]; onChange: (lines: DraftLine[]) => void; products: any[]; priceList?: string;
}) {
  const set = (key: number, patch: Partial<DraftLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <fieldset className="rounded-2xl border border-[#e6d6c8] bg-[#fcf8f4] p-4">
      <legend className="px-2 text-xs font-bold uppercase tracking-[0.08em] text-[#7f1d1d]">Line Items</legend>
      <div className="space-y-3">
        {lines.map((line, index) => {
          const product = products.find((p) => p.id === line.productId);
          const listPrice = product && priceList ? product[`${priceList}_price`] : undefined;
          return (
            <div
              key={line.key}
              className="grid grid-cols-2 items-end gap-3 rounded-xl border border-[#e6d6c8] bg-white p-3.5 shadow-sm md:grid-cols-[3fr_1fr_1fr_1fr_auto]"
            >
              <label className="col-span-2 block md:col-span-1">
                <span className="form-label">Product (line {index + 1}) *</span>
                <select className="input" required value={line.productId} onChange={(e) => set(line.key, { productId: e.target.value })}>
                  <option value="">Select…</option>
                  {products.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="form-label">Quantity *</span>
                <input className="input" required inputMode="decimal" value={line.quantity} onChange={(e) => set(line.key, { quantity: e.target.value })} />
              </label>
              <label className="block">
                <span className="form-label">Unit price</span>
                <input className="input" inputMode="decimal" placeholder={listPrice ? `List ${money(listPrice)}` : 'List price'} value={line.unitPrice} onChange={(e) => set(line.key, { unitPrice: e.target.value })} />
              </label>
              <label className="block">
                <span className="form-label">Discount %</span>
                <input className="input" inputMode="decimal" placeholder="0" value={line.discountPct} onChange={(e) => set(line.key, { discountPct: e.target.value })} />
              </label>
              <button
                type="button"
                className="btn-secondary min-h-[42px] text-[#9b1c1c]"
                disabled={lines.length === 1}
                onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
              >
                <Trash2 className="h-4 w-4" />
                <span>Remove</span>
                <span className="sr-only"> line {index + 1}</span>
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className="btn-secondary mt-3" onClick={() => onChange([...lines, emptyLine()])}>
        <Plus className="h-4 w-4 text-[#9b1c1c]" />
        <span>Add line</span>
      </button>
    </fieldset>
  );
}
