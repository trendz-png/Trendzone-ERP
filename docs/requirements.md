# TrendzOne ERP: requirements coverage

Source: *TrendzOne ERP Technical Requirements*, Draft v1.0, 28 Dec 2026 (14 pages), the master development prompt and the Phase 1 completion prompt. Differences between them are listed under [Contradictions and gaps](#contradictions-and-gaps).

**Phases 1–6 (Foundation/CRM/Sales Orders, Purchasing/Inventory, Manufacturing/Work Orders/Final QC, Dispatch/Billing/Accounting/Reports, HRMS/Payroll/Self-Service, and CMS/Portals/Support/Notifications) are built and tested locally. None has been client-accepted or declared production ready. Phase 7 (UAT, live deployment, security hardening, migration, monitoring) is not started.**

## How to read this

| Status | Meaning |
| --- | --- |
| Tested | Built and covered by an automated test |
| Implemented | Built, not covered (or only partly covered) by an automated test |
| Partial | Part is missing; the last column says what and which phase it depends on |
| Pending validation | Built, but a business or tax rule needs client confirmation |
| Not started | Nothing built |

Migrations: **M1** [001_foundation.sql](../apps/api/migrations/001_foundation.sql), **M2** [002_phase1_completion.sql](../apps/api/migrations/002_phase1_completion.sql).

## Test references

| Ref | Test | File |
| --- | --- | --- |
| T1 | Anonymous, forged-origin and unauthorised requests are refused | [phase1.test.mjs](../apps/api/test/phase1.test.mjs) |
| T2 | Tax rates must be validated before submit | 〃 |
| T3 | All six channels, price lists, unique numbers under concurrency | 〃 |
| T4 | Exclusive and inclusive tax with decimals; bad quantities refused | 〃 |
| T5 | A repeated submission creates one order | 〃 |
| T6 | Lead → quotation → order → PO → approval, timeline, audit, notifications | 〃 |
| T7 | Maker-checker, limits, rejection rework | 〃 |
| T8 | Concurrent approvals cannot exceed the credit limit | 〃 |
| T9 | Owner and branch isolation, including search and totals | 〃 |
| T10 | MFA, temporary passwords, lockout | 〃 |
| C1 | Quotation revisions, PDF and Excel totals, preserved values on conversion | [completion.test.mjs](../apps/api/test/completion.test.mjs) |
| C2 | Multi-level approval by distinct approvers; exactly one handoff; cancellation | 〃 |
| C3 | Rejection, revision, resubmission; changed terms need fresh review | 〃 |
| C4 | Denial for creator, submitter, reviser; record and file access | 〃 |
| C5 | Assignment gives view access; comments are immutable | 〃 |
| C6 | Customer contacts, addresses, follow-ups, owner changes | 〃 |
| C7 | Product, tax, branch, warehouse, supplier and numbering masters; issued values unchanged | 〃 |
| C8 | Role administration applies to already open sessions | 〃 |
| C9 | Single-use password reset link ends open sessions | 〃 |
| C10 | Existing MFA secrets are encrypted, rotated to a new key and keep working | 〃 |
| C11 | A storage failure is reported and records nothing | 〃 |
| E1 | Lead → revised quotation → checked exports → order → PO → approval by another manager | [sales.spec.mjs](../e2e/sales.spec.mjs) |
| E2 | Reject, revise, resubmit; a stale approval is refused | 〃 |
| E3 | Self, branch, limit, credit and file denial in the UI and by the API | 〃 |
| E4 | Editing a product leaves issued orders unchanged | [admin.spec.mjs](../e2e/admin.spec.mjs) |
| E5 | User administration, password recovery, authenticator sign-in | 〃 |
| E6 | Each channel: unique reference and attachment; key screens fit the viewport | 〃 |
| F1–F3 | Upload and authorised download; denial including directly on the bucket; outage and restart | [storage-check.mjs](../apps/api/scripts/storage-check.mjs) |

E1–E6 each run in Microsoft Edge at 1280×800 and 390×844 (12 runs). Results are in [progress.md](progress.md).

## Role abbreviations

SA super admin · CEO · GM general manager · SM/SE sales manager/executive · PM/PE purchase manager/executive · PrM/PrW production manager/worker · WM/SK warehouse manager/storekeeper · QO quality officer · DM dispatch manager · FM/AC finance manager/accountant · HR HR manager · EMP employee · CMS CMS administrator · CU/SU/DL customer, supplier, dealer portal users.

For built items, roles show the seeded grants; administrators can change them. For items not started, they are the intended roles.

## Phase 1 numbered requirements

| ID | PDF | Requirement | Screen | API | DB | Roles | Test | Status | Missing or dependency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CRM-01 | 4 | Customer profiles, contacts, addresses, GSTIN, channel, credit, history | [Customers][s-cust], [profile][s-cust1] | [/api/customers][a-crm] | M1, M2 | SM, SE; view GM, CEO, FM, AC | T8, T9, C6, E6 | Partial | Payment history depends on Phase 4 (FIN-03) |
| CRM-02 | 4 | Enquiries, follow-ups, quotations, conversion, owner, communications | [Leads][s-leads], [lead][s-lead], [quotations][s-quotes], [quotation][s-quote] | [/api/leads][a-crm], [/api/quotations][a-quote] | M1, M2 | SM, SE | T6, C1, C6, E1 | Tested | Communications are logged, not sent (NTF-01, Phase 6). No quotation approval step (client decision) |
| SAL-01 | 4 | Unique SO, customer PO and file, variants, qty, price, tax, due date, terms | [Orders][s-orders], [new][s-new], [order][s-order] | [/api/sales-orders][a-so] | M1, M2 | SM, SE | T3–T6, C1, E1, E6, F1–F3 | Tested | Tax rates pending validation |
| SAL-02 | 4 | Review price, discount, specs, terms, credit; trigger stock/production | [Approvals][s-appr], [order][s-order], [limits and steps][s-admin] | [approve/reject/cancel][a-so], [rules][a-rules] | M1, M2 | SM, GM, CEO | T2, T7, T8, C2–C4, E1–E3 | Partial | Approval writes one handoff record only. The availability check and production depend on Phases 2 and 3 |
| SAL-03 | 4 | Stage dates, responsible staff, pending quantity, comments, evidence, customer updates | [Order][s-order] | [/api/sales-orders/:id][a-so] | M1, M2 | SM, SE, GM | T6, C5, E1, E2 | Partial | Stages end at approval and pending quantity equals ordered quantity until Phases 2–4. Customer updates are not delivered (NTF-01) |
| MD-01 | 4 | SKU, attributes, barcode, variants, media, warranty, three price lists | [Products][s-prod], [product][s-prod1] | [/api/masters/products][a-mast] | M1, M2 | Edit: SA, FM, AC; view: sales | T3, C7, E4 | Tested | Barcode is stored, not generated or scanned (INV-03, Phase 2). Channel price lists pending validation |
| MD-03 | 4 | HSN, tax, units, branches, warehouses, customers, staff, suppliers, numbering | [Products and tax][s-prod], [administration][s-admin] | [/api/masters][a-mast], [/api/admin][a-admin] | M1, M2 | SA, FM, AC | T2, T3, C7, C8, E5 | Tested | Staff means user accounts with employee code; HR records are Phase 5. Supplier is a basic reference; full master is PUR-08 (Phase 2). Editing units and channels has no automated test |

## Other numbered requirements

| ID | PDF | Requirement | Phase | Status | Evidence or dependency |
| --- | --- | --- | --- | --- | --- |
| MD-02 | 4 | Versioned BOM, waste, route, estimate | 3 | Tested | Versioned BOMs, waste allowance, `bom_routes` staging, estimates, maker-checker approval (`bom.ts`, `004_manufacturing_qc.sql`, `/bom`, `P2`, `P3`) |
| PUR-01 | 5 | Shortages from BOM, reservations, stock; requisitions | 2 | Tested | Approved BOM shortage calculation, reservations, requisitions from shortages/manual/replenishment with SO line traceability (`fulfilment.ts`, `purchasing.ts`, `/fulfilment`, `/purchasing/requisitions`, `P2`) |
| PUR-02 | 5 | RFQs and supplier comparison | 2 | Tested | Multi-supplier RFQs, quote entry, comparison, single-source justification, split award to draft POs (`purchasing.ts`, `/purchasing/rfqs`, `P2`) |
| PUR-03 | 5 | Purchase approval limits, maker-checker | 2 | Tested | Configured `approval_rules` limits and maker-checker enforced on PO approve/reject (`purchase-orders.ts`, `/purchasing/orders`, `P2`) |
| PUR-04 | 5 | Numbered supplier POs, split and partial | 2 | Tested | Split POs from RFQ, direct POs, revisions, issued/partially received/received/closed/cancelled states, PDF/Excel export (`purchase-orders.ts`, `/purchasing/orders`, `P2`) |
| PUR-05 | 5 | GRN with batch, condition, discrepancies | 2 | Tested | Partial/full GRN against issued PO, batch/bin/condition/discrepancy, replacement link, posts to quarantine (`receiving.ts`, `/purchasing/receipts`, `P2`) |
| PUR-06 | 5 | Quarantine, incoming QC, returns | 2 | Tested | Incoming QC accepts to `available` & auto-allocates to SO requirement, rejects to `rejected`, supplier return with maker-checker & replacement (`receiving.ts`, `/purchasing/inspections`, `/purchasing/returns`, `P2`) |
| PUR-07 | 5 | PO–GRN–invoice match | 2 | Tested | `SupplierInvoicesController`, duplicate supplier invoice guard, 3-way match tolerances from `settings`, exception approval/rejection with maker-checker, PDF/Excel export (`supplier-invoices.ts`, `/purchasing/invoices`, `P2`) |
| PUR-08 | 5 | Supplier master | 2 | Tested | Complete profile, GSTIN/PAN, credit days, lead time, contacts, catalogue rates, maker-checker approve/block, PO history (`suppliers.ts`, `/suppliers`, `P2`) |
| PRO-01 | 6 | Work orders | 3 | Tested | Work orders linked to approved SO or replenishment, approved BOM required, batch/priority/dates, maker-checker approval (`manufacturing.ts`, `/production/work-orders`, `P3`) |
| PRO-02 | 6 | Material issue and consumption | 3 | Tested | Reserve/issue/return/wastage with idempotency, negative stock blocked, immutable `work_order_material_txns` (`manufacturing.ts`, `/production/work-orders/[id]`, `P3`) |
| PRO-03 | 6 | Task assignment and configurable stages | 3 | Tested | `work_order_stages` from `bom_routes` or default cutting/stitching/filling/finishing stages, worker/machine assignment (`manufacturing.ts`, `/production/work-orders/[id]`, `P3`) |
| PRO-04 | 6 | Kanban, table, calendar, variance, maintenance | 3 | Tested | Kanban board, calendar, table, dashboard KPIs, daily logs, machines capacity & downtime (`manufacturing.ts`, `/production`, `/production/kanban`, `/production/calendar`, `/production/machines`, `P3`) |
| QC-01 | 6 | Product checklists | 3 | Tested | Product-specific `qc_checklists` & items (`quality.ts`, `/production/checklists`, `P3`) |
| QC-02 | 6 | Accept/reject, defects, photos | 3 | Tested | Immutable `final_inspections` with checklist results, measurements, photos, defects, outcomes (`quality.ts`, `/production/qc`, `P3`) |
| QC-03 | 6 | Rework, scrap, repeat QC | 3 | Tested | Automatic `rework_orders`, scrap tracking, mandatory repeat inspection before release (`quality.ts`, `/production/qc`, `P3`) |
| QC-04 | 6 | Release approval and dispatch block | 3 | Tested | Immutable `qc_releases` posts ONLY accepted qty to Finished Goods (`fg_receipt`), blocks over-release, updates SO timeline (`quality.ts`, `/production/qc`, `P3`) |
| INV-01 | 7 | Stock ledger | 2 | Tested | Immutable `stock_ledger` with DB trigger maintaining `stock_balances` by warehouse/bin/batch/status (`inventory.ts`, `/inventory`, `P2`) |
| INV-02 | 7 | Reservations, issues, transfers, adjustments | 2 | Tested | Reservations, material issues, warehouse transfers, opening/adjustment/wastage/count exceptions with maker-checker (`inventory.ts`, `/inventory/transfers`, `/inventory/adjustments`, `P2`) |
| INV-03 | 7 | Barcode/QR, reorder, valuation, aging | 2 | Tested | Weighted-average valuation in ledger trigger, aging report, reorder levels/alerts, Code 128 + QR PNG & A4 label PDF, scan lookup, negative stock blocked (`inventory.ts`, `/inventory`, `/inventory/reorder`, `P2`) |
| DSP-01 | 7 | Packing list and labels | 4 | Tested | Packing queue, cartons/barcodes, partial packing, unpack, PDF (`dispatch.ts`, `/dispatch`, `P4`) |
| DSP-02 | 7 | Release checks | 4 | Tested | Validates approved SO, unshipped packed qty, and available stock; blocks 10 units when only 9 eligible (`dispatch.ts`, `/dispatch`, `P4`) |
| DSP-03 | 7 | Partial shipments and tracking | 4 | Tested | Idempotent split shipments (6+4), transporter/vehicle/LR/tracking, single outbound `dispatch` ledger posting (`dispatch.ts`, `/dispatch/shipments/[id]`, `P4`) |
| DSP-04 | 7 | Delivery states and proof | 4 | Tested | In-transit/delivered/failed/returned attempts, private multipart POD upload/download, sales returns inspection (`dispatch.ts`, `/dispatch/shipments/[id]`, `/dispatch/returns`, `P4`) |
| DSP-05 | 7 | Invoice, packing list, challan, e-way bill info | 4 | Tested | Printable PDF/Excel packing list, delivery challan, e-way bill info (`dispatch.ts`, `/dispatch/shipments/[id]`, `P4`) |
| FIN-01 | 8 | Proforma, tax invoice, credit notes | 4 | Tested | Proforma, tax/exempt/non-GST invoices, credit notes, partial invoicing (₹6k+₹4k) linked to SO lines (`finance.ts`, `/finance/invoices`, `P4`) |
| FIN-02 | 8 | HSN/GST, CGST/SGST/IGST, pricing modes, rounding, numbering | 4 | Pending validation | `cgst_rate`, `sgst_rate`, `igst_rate`, `is_exempt`, `effective_from`, decimal rounding, unique numbering (`005_dispatch_finance.sql`); live rates await accountant approval |
| FIN-03 | 8 | Collections, credit limits, aging | 4 | Tested | Customer receipts/advances, idempotency, invoice allocations (₹4k+₹6k), reversals, AR outstanding (`finance.ts`, `/finance/receipts`, `P4`) |
| FIN-04 | 8 | Payables | 4 | Tested | Reuses PUR-07 authorized supplier invoices, debit notes & supplier payments with maker-checker (`finance.ts`, `/finance/payables`, `P4`) |
| FIN-05 | 8 | Double-entry accounting | 4 | Tested | Chart of accounts, immutable balanced `journal_entries`/`journal_lines`, expenses, bank rec table (`finance.ts`, `/finance/accounting`, `P4`) |
| FIN-06 | 8 | Costing and profitability | 4 | Tested | Actual Phase 2–3 material/labour/overhead unit costs on `qc_releases` & `shipment_lines` (`manufacturing.ts`, `quality.ts`, `dispatch.ts`, `P4`) |
| FIN-07 | 8 | Financial reports | 4 | Tested | Revenue, expenses, net profit, AR/AP summary, Trial Balance with PDF/Excel exports (`finance.ts`, `/finance`, `P4`) |
| FIN-08 | 8 | E-invoice, e-way bill, accounting export | 4/6 | Partial | Local `integration_logs` prepared/pending/submitted/accepted/failed queue built (`finance.ts`, `/finance/accounting`); live provider credentials unconfirmed |
| CMS-01 | 9 | Website content | 6 | Tested | CMS pages/banners/catalogue, public `/api/public/pages` & `/api/public/catalogue`, `/site` preview (`phase6.ts`, `/cms`, `/site`, `P6`) |
| CMS-02 | 9 | Publishing workflow | 6 | Tested | Draft → review → maker-checker approve/return → publish → unpublish, immutable `cms_revisions`, Draft B stays private (`phase6.ts`, `/cms`, `P6`) |
| EXT-01 | 9 | Customer portal | 6 | Tested | Org-scoped `portal_memberships`, orders/invoices/receipts/tickets, instant revoke (`phase6.ts`, `/portal/customer`, `P6`) |
| EXT-02 | 9 | Supplier portal | 6 | Tested | Org-scoped assigned RFQs, POs, invoices; competing quotes never exposed (`phase6.ts`, `/portal/supplier`, `P6`) |
| EXT-03 | 9 | Dealer portal | 6 | Tested | Shares customer/dealer portal with channel/credit terms & strict org scoping (`phase6.ts`, `/portal/customer`, `P6`) |
| SVC-01 | 9 | Support tickets and warranty | 6 | Tested | Ticket queue, warranty linkage, immutable public/internal messages (internal notes stripped for portals) (`phase6.ts`, `/support`, `P6`) |
| NTF-01 | 9 | In-app, email, WhatsApp notifications | 6 | Tested | In-app alerts, password-reset outbox, deduplicated `notification_deliveries` queue (`phase6.ts`, `/portals`, `P6`); live SMTP/WhatsApp pending credentials |
| HR-01 | 10 | Employee record | 5 | Tested | Unified employee record, history, profile-change requests (maker-checker), offboarding revokes sessions (`hrms.ts`, `/hr`, `P5`) |
| HR-02 | 10 | Attendance, shifts, holidays | 5 | Tested | Shifts (incl. overnight), attendance & approved corrections, approved OT, simulated biometric events table (`hrms.ts`, `/hr/attendance`, `P5`) |
| HR-03 | 10 | Leave | 5 | Tested | Leave types, atomic balance reservations, idempotent maker-checker approval, syncs to attendance (`hrms.ts`, `/hr/leave`, `P5`) |
| HR-04 | 10 | Tasks and timesheets | 5 | Tested | Tasks linked to Phase 3 WOs with attainment % (never reposts stock/cost) (`hrms.ts`, `/hr`, `P5`) |
| HR-05 | 10 | Payroll and payslips | 5 | Tested | Exact decimal calc (₹27.5k gross / ₹26.25k net), maker-checker, stale approval block, finalize, idempotent settlement, balanced GL, private PDF payslip (`hrms.ts`, `/hr/payroll`, `P5`) |
| HR-06 | 10 | PF, ESI, PT, TDS settings | 5 | Pending validation | Configurable `statutory_rules` table; no hardcoded live rates; requires HR/accountant validation (`hrms.ts`, `/hr/payroll`) |
| HR-07 | 10 | Performance reviews | 5 | Tested | Review cycles, self-assessment, supervisor rating/comments (`hrms.ts`, `/hr`, `P5`) |
| HR-08 | 10 | Recruitment | 5 | Tested | Vacancies, candidates, idempotent hire → single employee record (`hrms.ts`, `/hr/recruitment`, `P5`) |
| HR-09 | 10 | Employee self-service | 5 | Tested | `@SelfService()` `/hr/me` dashboard with own attendance, leave, tasks & published payslip PDF (`hrms.ts`, `/hr/self-service`, `P5`) |

The two tables hold all 56 IDs (7 + 49).

## Workflow rules

| Ref | PDF | Rule | Status | Evidence or dependency |
| --- | --- | --- | --- | --- |
| W1 | 3 | Capture orders from all six channels | Tested | T3, E6 |
| W2 | 3 | Verify and approve; unapproved orders cannot start fulfilment | Partial | T7, C2; only approved orders get a handoff, and no fulfilment exists yet |
| W3–W8 | 3 | Availability, procurement, manufacture, inspect/pack, invoice/dispatch, deliver/reconcile | Not started | Phases 2–4 |
| W9 | 3 | Partial quantities, returns, replacements, rework | Not started | |
| W10 | 3 | Delivery, billing and financial states tracked separately | Partial | Separate fields exist; nothing updates them yet |
| R1 | prompt | Stable SO line IDs | Tested | T7 |
| R2 | prompt | No duplicate postings on retry or concurrency | Tested | T5, T8, C1, C2 |
| R3 | prompt | Chronological, immutable order timeline | Tested | T6, E2 |
| R4 | prompt | Keep original prices and tax on documents; keep earlier versions | Tested | C1, C3, C7, E4 |

## Permissions and security

| Ref | PDF | Control | Status | Evidence or gap |
| --- | --- | --- | --- | --- |
| S1 | 11 | Nine separate actions, scoped own/branch/all, enforced on the server | Tested | T1, T9, C4, C8. Department scope is not built |
| S2 | 11 | Scope applies to search, totals, exports and file downloads | Tested | T6, T9, C1, C4, E3 |
| S3 | 11 | Maker-checker | Tested | T7, C2, C4, E3 |
| S4 | 11 | MFA for privileged users | Partial | T10, E5. Forced enrolment is on in production only and not tested |
| S5 | 12 | Session expiry | Implemented | 30 minutes idle, 8 hours maximum |
| S6 | 12 | Password recovery | Tested | C9, E5 with the local outbox. Real SMTP delivery not tested |
| S7 | 12 | Encryption | Partial | Passwords hashed; MFA secrets encrypted (C10). TLS and encryption at rest depend on deployment |
| S8 | 12 | Secure uploads | Partial | Type checked by content, 10 MB limit, private storage (T6, F2). No malware scanning |
| S9 | 11 | Immutable audit events | Tested | T6, E1; database triggers |
| S10 | prompt | Lockout and request-origin check | Partial | T1, T10. Reset mail is limited to 3 an hour; no general rate limiting |
| S11 | 10 | HR privacy | Tested | `P5`: worker downloads own payslip (`200`), unrelated employee (`sales`) and branch (`other`) denied (`403`); notifications omit salary amounts |

## UI, dashboards and reports

| Ref | PDF | Item | Status | Notes |
| --- | --- | --- | --- | --- |
| U1 | 9 | Responsive layout, collapsible navigation, breadcrumbs, global search | Implemented | E6 checks for no horizontal overflow and the phone menu. No visual review, tablet or keyboard-only check |
| U2 | 9 | Sortable, filterable tables; loading, empty, error, denied states | Implemented | E2, E3 and E6 cover some error and denied states |
| U3 | 9 | Document preview, print and upload | Implemented | Upload tested (E1, E6); preview and print layout not tested |
| U4 | 9 | Kanban boards and calendars | Not started | Phase 3 |
| U5 | 14 | Role dashboards | Partial | Order, quotation and lead totals only |
| U6 | 14 | Revenue, production, inventory, supplier, receivable, payable, expense, profit, attendance, productivity reports | Not started | Depend on Phases 2–5 |
| U7 | 14 | Date/branch/product/customer/channel filters | Partial | Order list filters by date, channel, status and text |
| U8 | 14 | PDF and Excel export | Partial | Quotations and orders (C1, E1). No report exports |

## Architecture, deployment and deliverables

| Ref | PDF | Item | Status | Notes |
| --- | --- | --- | --- | --- |
| A1 | 12 | Next.js, React, TypeScript, Tailwind | Implemented | |
| A2 | 12 | NestJS REST with validation and transactions | Tested | T1–T10, C1–C11 |
| A3 | 12 | OpenAPI | Implemented | `/api/docs` outside production; output not reviewed |
| A4 | 12 | PostgreSQL migrations, constraints, indexes | Tested | Fresh database in every test run; upgrade check in [progress.md](progress.md) |
| A5 | 12 | Backups and recovery test | Not started | |
| A6 | 12 | Private S3-compatible storage | Partial | F1–F3 pass against a local SeaweedFS service. No cloud bucket or server-side encryption tested |
| A7 | 12 | Redis/BullMQ jobs | Not started | Mail is sent in-process |
| A8 | 12 | Docker, Nginx, environments, logs, monitoring | Partial | [docker-compose.yml](../docker-compose.yml) for local services, never run. Nothing else |
| D1 | 13 | Setup and test commands, example settings | Implemented | [README.md](../README.md), [.env.example](../.env.example) |
| D2 | 13 | ER diagram, permission matrix, workflow diagrams, user manuals, runbook, UAT checklist | Not started | |

## Phase 1 gaps

Not verified:

1. Docker Compose has not been run (Docker is not installed on the development machine).
2. No cloud S3 bucket or server-side encryption.
3. No real SMTP server.
4. Browser tests use Edge only, with an emulated phone width. No visual, tablet, keyboard-only or screen-reader review.
5. Forms for branches, warehouses, suppliers, units, numbering, roles, approval limits, contacts and addresses are not driven by the browser tests. Their APIs are tested, except editing units and channels.

Not built:

6. General rate limiting and upload malware scanning.
7. Department-level permission scope.
8. Background job queue, delivery retries and order emails.
9. Backup and restore procedure, monitoring and deployment configuration.
10. The D2 documents.
11. Dashboards and reports beyond current totals.

Waiting on the client: see below.

## Client decisions (PDF page 14)

All are open. See [decisions.md](decisions.md). Phase 1 cannot be accepted until at least channel pricing, approval limits and steps, credit rules, export grants and accountant-validated tax settings are confirmed.

## Acceptance scenarios (PDF page 13)

| Ref | Scenario | Status | Notes |
| --- | --- | --- | --- |
| AT1 | Orders for each channel, unique references, attachments | Tested | T3, E6 |
| AT2 | Two suppliers, partial GRN, rejection, matching | Tested | `P2` (`phase2.test.mjs`) covers split award, 2 POs, partial GRN to quarantine, QC accept/reject, return, 3-way match exception & authorization |
| AT3 | Shortage, work order, rework, QC dispatch block | Tested | `P3` (`phase3.test.mjs`) covers approved BOM check, WO maker-checker, issue/return/wastage, stages, Kanban/calendar, 7 accept / 2 rework / 1 reject, rework repeat QC, release of only 9 accepted FG units & over-release block |
| AT4 | Partial dispatch and invoice, delivery, receipts | Tested | `P4` (`phase4.test.mjs`) covers mixed-stock 10-unit SO, 9-unit block, rework release, split 6+4 pack/invoice/ship, POD, ₹4k+₹6k AR settlement, ₹0 outstanding & balanced double-entry GL |
| AT5 | Cross-role denial, HR privacy, audit, exports, backup restore | Partial | Denial, audit, exports: T1, T9, C1, C4, E3. HR and restore not started |
| AT6 | Prompt's worked example (10 units, two suppliers, 40% payment) | Not started | |
| AT7 | Duplicate submission, denied self-approval | Tested | T5, T7, C4, E3 |
| AT8 | Stock, batches, cancellation after fulfilment, returns, portals, publishing, payroll | Not started | |

## Contradictions and gaps

| # | Finding | Current handling |
| --- | --- | --- |
| 1 | Page 11 says sales manager/executive may "manage or approve own/assigned" orders; the same page requires segregation of duties | Nobody can approve an order they created, submitted or last revised |
| 2 | Page 6 path "Passed / Rework / Rejected → Finished goods" could let rejected units reach finished goods | Follow the prompt: only Passed continues (Phase 3) |
| 3 | Page 3 lists store, online, distributor and corporate channels; page 14 adds dealer and franchise | All six supported |
| 4 | Page 14 says to confirm decisions "before build"; the prompt says to continue independent work | Rules are configurable or marked as assumptions |
| 5 | No volumes, performance targets, retention period or recovery targets | Asked in decisions.md |
| 6 | No currency or language requirement | INR and English assumed |

[s-cust]: <../apps/web/app/(app)/customers/page.tsx>
[s-cust1]: <../apps/web/app/(app)/customers/[id]/page.tsx>
[s-leads]: <../apps/web/app/(app)/leads/page.tsx>
[s-lead]: <../apps/web/app/(app)/leads/[id]/page.tsx>
[s-quotes]: <../apps/web/app/(app)/quotations/page.tsx>
[s-quote]: <../apps/web/app/(app)/quotations/[id]/page.tsx>
[s-orders]: <../apps/web/app/(app)/orders/page.tsx>
[s-new]: <../apps/web/app/(app)/orders/new/page.tsx>
[s-order]: <../apps/web/app/(app)/orders/[id]/page.tsx>
[s-appr]: <../apps/web/app/(app)/approvals/page.tsx>
[s-admin]: <../apps/web/app/(app)/admin/page.tsx>
[s-prod]: <../apps/web/app/(app)/products/page.tsx>
[s-prod1]: <../apps/web/app/(app)/products/[id]/page.tsx>
[a-crm]: ../apps/api/src/modules/crm.ts
[a-quote]: ../apps/api/src/modules/quotations.ts
[a-so]: ../apps/api/src/modules/sales-orders.ts
[a-rules]: ../apps/api/src/modules/approvals.ts
[a-mast]: ../apps/api/src/modules/masters.ts
[a-admin]: ../apps/api/src/modules/admin.ts
