# Decisions and open questions

The requirements are a proposal, not a confirmed description of Trendz Comfortz processes. Record each answer under **Answer** with the date and who gave it.

## Assumptions in the current build

None of these is client-approved.

| # | Assumption | Where to change it |
| --- | --- | --- |
| A1 | Retail and online use retail prices; corporate and distributor use wholesale; dealer and franchise use dealer | Administration → channels |
| A2 | Money rounds half-up to 2 decimals, per line | `apps/api/src/modules/pricing.ts` |
| A3 | Only sales managers, general managers and CEO approve orders, each within a configured value and discount limit; with no limit configured, nobody can approve | Administration screen |
| A4 | A price lowered below list counts towards the discount limit | `apps/api/src/modules/pricing.ts` |
| A5 | Credit exposure is approved, financially open orders; exceeding the limit blocks approval. Credit override is disabled until an authorised policy is provided | `apps/api/src/modules/approvals.ts` |
| A6 | Numbers look like `SO-2026-000001` and restart each calendar year | Administration → numbering; the year basis is in code |
| A7 | Production blocks submit and approve until an accountant confirms each tax rate; changing a rate clears the confirmation | Products and tax screen |
| A8 | Currency is INR and the interface is English | — |
| A9 | Self-approval is disabled: the creator, submitter and last reviser of an order cannot approve or reject it. Reassigning an order keeps the original creator | `apps/api/src/modules/approvals.ts` |
| A10 | Without configured steps, one independent approval is needed. Steps are fixed when the order is submitted; a step applies if it has no thresholds or one is met; each step needs a different person; the final step, and any step marked so, needs full value and discount authority | Administration → approval steps |
| A11 | Changing submitted terms returns the order to draft for a fresh review | `apps/api/src/modules/sales-orders.ts` |
| A12 | Sales executives are not granted export of quotations or orders | Administration → roles |
| A13 | A password reset link lasts 30 minutes and can be used once; at most 3 are sent per account per hour | `RESET_TOKEN_MINUTES` |

## Technical decisions

| Decision | Reason and effect |
| --- | --- |
| MFA secrets are stored as AES-256-GCM JWE using `jose`; keys come from `MFA_ENCRYPTION_KEYS` | A database copy alone cannot reveal them. Losing every key means users must enrol again |
| Development without that variable uses a generated key in `apps/api/.secrets/mfa-keys` | Git-ignored, outside the database folder. Production requires the variable |
| Local S3-compatible service is SeaweedFS, downloaded once with a pinned version and checksum | Runs without Docker. It has no server-side encryption key management, so local use sets `S3_SSE=none` |
| Mail is written to `apps/api/.data/outbox` in development | No mail provider is selected yet |

## Questions by business owner

### Management / business owner

1. What must be in the first launch, and by when?
2. Which branches and warehouses exist, and who belongs to each?
3. Who approves orders and purchases, up to what value and discount? Can an over-limit credit order be approved, and by whom?
4. Who may see cost, margin and salary data?
5. How many users, orders per month and SKUs are expected? How long must records be kept? How much data loss and downtime is acceptable?

**Answer:**

### Sales

1. Which order channels are used, and which price list applies to each?
2. Does a quotation need approval? Please share a sample of the printed format.
3. Who may change credit limits and reassign customers?
4. What should customers be told, at which stages, and by email or WhatsApp?
5. May sales executives export or print quotations and orders for customers?
6. Are more than one approval level needed, and from what value or discount?

**Answer:**

### Production and product

1. Please provide the product catalogue with variants, sizes, colours and fabrics.
2. Please provide BOMs per product, with units and waste allowance.
3. What are the production stages per product family, and which need QC?
4. What are the QC checklists, and when is a unit scrapped rather than reworked?

**Answer:**

### Purchasing and warehouse

1. Who are the approved suppliers, and what credit and lead times apply?
2. What over- or under-receipt and price differences are acceptable at invoice matching?
3. Are bins, batches, barcodes or QR labels used today?
4. Which stock valuation method applies?

**Answer:**

### Accountant

1. Which HSN codes and GST rates apply, and from what dates? Are any supplies exempt or non-GST?
2. Are prices quoted tax-inclusive or exclusive, per channel?
3. What rounding and invoice numbering rules apply? Calendar or financial year?
4. When is the invoice raised relative to dispatch and advance payment?
5. Do e-invoice and e-way bill obligations apply?
6. What chart of accounts is used, and which accounting software should data go to?

**Answer:**

### HR

1. Which salary components, overtime and incentive rules apply?
2. Which statutory deductions apply (PF, ESI, professional tax, TDS), with what settings?
3. What are the shift, holiday and leave policies? Is there a biometric device?

**Answer:**

### Marketing / website

1. Who hosts trendzcomfortz.in and on what platform? Should the ERP replace its content management or connect to it?
2. Who drafts and who publishes content?

**Answer:**

### IT / technical lead

1. Where will this be hosted, and which S3-compatible storage will be used?
2. Which email, WhatsApp, courier and payment providers are selected?
3. What data must be migrated, from where, and who reconciles it?

**Answer:**
