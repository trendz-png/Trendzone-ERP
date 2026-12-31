'use client';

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
    <fieldset>
      <legend className="mb-2 font-semibold text-navy">Lines</legend>
      {lines.map((line, index) => {
        const product = products.find((p) => p.id === line.productId);
        const listPrice = product && priceList ? product[`${priceList}_price`] : undefined;
        return (
          <div key={line.key} className="mb-2 grid grid-cols-2 items-end gap-2 rounded-md border border-slate-200 p-2 md:grid-cols-[3fr_1fr_1fr_1fr_auto]">
            <label className="col-span-2 text-xs font-medium md:col-span-1">Product (line {index + 1})
              <select className="input" required value={line.productId} onChange={(e) => set(line.key, { productId: e.target.value })}>
                <option value="">Select…</option>
                {products.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">Quantity
              <input className="input" required inputMode="decimal" value={line.quantity} onChange={(e) => set(line.key, { quantity: e.target.value })} />
            </label>
            <label className="text-xs font-medium">Unit price
              <input className="input" inputMode="decimal" placeholder={listPrice ? `List ${money(listPrice)}` : 'List price'} value={line.unitPrice} onChange={(e) => set(line.key, { unitPrice: e.target.value })} />
            </label>
            <label className="text-xs font-medium">Discount %
              <input className="input" inputMode="decimal" placeholder="0" value={line.discountPct} onChange={(e) => set(line.key, { discountPct: e.target.value })} />
            </label>
            <button type="button" className="btn-secondary" disabled={lines.length === 1} onClick={() => onChange(lines.filter((l) => l.key !== line.key))}>
              Remove<span className="sr-only"> line {index + 1}</span>
            </button>
          </div>
        );
      })}
      <button type="button" className="btn-secondary" onClick={() => onChange([...lines, emptyLine()])}>Add line</button>
    </fieldset>
  );
}
