# TrendzOne ERP — Client UAT Checklist (Phases 1–6)

> **Status**: Ready for client UAT. **Not client-approved.** Each item must be executed and signed off by the business owner before production launch.

## Phase 1 — Foundation, CRM & Sales Orders
- [ ] Verify all 6 sales channels, channel price lists, and decimal tax calculations (`SAL-01`).
- [ ] Confirm accountant-validated HSN/GST rates and enable `REQUIRE_VALIDATED_TAX=true` (`MD-03`).
- [ ] Approve multi-level sales order limits, discount limits, credit limits, and maker-checker (`SAL-02`).
- [ ] Verify lead → customer → quotation → order → PO attachment → timeline → audit (`CRM-01`, `CRM-02`, `SAL-03`).

## Phase 2 — Purchasing & Inventory
- [ ] Approve supplier master records, credit days, lead times, and catalogues (`PUR-08`).
- [ ] Run approved BOM shortage calculation → PR → multi-supplier RFQ → split PO approval (`PUR-01..04`).
- [ ] Verify partial GRN quarantine → incoming QC accept/reject → supplier return & replacement (`PUR-05`, `PUR-06`).
- [ ] Verify 3-way PO–GRN–invoice matching tolerances & exception approval (`PUR-07`).
- [ ] Verify immutable stock ledger, transfers, cycle counts, reorder alerts, barcode/QR labels (`INV-01..03`).

## Phase 3 — Manufacturing & Final QC
- [ ] Review actual product BOMs, waste allowances, and routing stages (`MD-02`).
- [ ] Create/approve work order, reserve/issue/return/wastage materials, track stages & downtime (`PRO-01..04`).
- [ ] Run product-specific QC checklist, attach photo, route rework, repeat QC, release only accepted qty (`QC-01..04`).

## Phase 4 — Dispatch & Finance
- [ ] Verify packing gate blocks unapproved/excess quantities; ship partially with POD uploads (`DSP-01..05`).
- [ ] Confirm proforma/tax/exempt invoices, credit notes, receipts, allocations & AR balances (`FIN-01..03`).
- [ ] Confirm AP payments, debit notes, balanced double-entry journals, Trial Balance & P&L (`FIN-04..07`).
- [ ] Confirm e-invoice / e-way bill provider applicability and credentials (`FIN-08`).

## Phase 5 — HRMS & Payroll
- [ ] Confirm organizational hierarchy, shifts, leave policies, biometric device needs (`HR-01..04`).
- [ ] Validate live statutory rules (PF, ESI, PT, TDS) with HR & accountant before enabling (`HR-06`).
- [ ] Verify payroll approval, finalization, settlement, and private self-service payslip access (`HR-05`, `HR-07..09`).

## Phase 6 — CMS, Portals & Support
- [ ] Review & approve website content, media, SEO fields, and `trendzcomfortz.in` integration plan (`CMS-01`, `CMS-02`).
- [ ] Verify customer, supplier, and dealer portal org isolation and support ticket privacy (`EXT-01..03`, `SVC-01`).
- [ ] Configure SMTP and optional WhatsApp Business credentials (`NTF-01`).

**Client UAT Sign-off:** ___________________________  **Date:** _______________
