# TrendzOne ERP — Entity-Relationship Diagram (Phases 1 & 2)

Database: PostgreSQL 18 (`trendzone`), 79 public tables after migrations `001_foundation.sql`, `002_phase1_completion.sql`, and `003_purchasing_inventory.sql`.

```mermaid
erDiagram
  BRANCHES ||--o{ WAREHOUSES : contains
  BRANCHES ||--o{ CUSTOMERS : owns
  BRANCHES ||--o{ SALES_ORDERS : scopes
  WAREHOUSES ||--o{ BINS : contains

  CUSTOMERS ||--o{ CUSTOMER_CONTACTS : has
  CUSTOMERS ||--o{ CUSTOMER_ADDRESSES : has
  CUSTOMERS ||--o{ SALES_ORDERS : places
  LEADS ||--o{ QUOTATIONS : converts_to
  QUOTATIONS ||--o{ QUOTATION_LINES : has
  QUOTATIONS ||--o| SALES_ORDERS : converts_to

  SALES_ORDERS ||--o{ SALES_ORDER_LINES : has
  SALES_ORDERS ||--o{ ORDER_EVENTS : timeline
  SALES_ORDERS ||--o{ ATTACHMENTS : stores
  SALES_ORDERS ||--o| FULFILMENT_HANDOFFS : hands_off
  SALES_ORDERS ||--o{ FULFILMENT_LINES : checks
  SALES_ORDERS ||--o{ MATERIAL_REQUIREMENTS : needs

  PRODUCTS ||--o{ BOMS : defines
  BOMS ||--o{ BOM_COMPONENTS : uses
  PRODUCTS ||--o{ STOCK_LEDGER : tracks
  PRODUCTS ||--o{ STOCK_BALANCES : summarizes
  PRODUCTS ||--o{ REORDER_LEVELS : alerts

  MATERIAL_REQUIREMENTS ||--o{ STOCK_RESERVATIONS : allocates
  STOCK_RESERVATIONS ||--o{ RESERVATION_EVENTS : logs
  MATERIAL_REQUIREMENTS ||--o{ REQUISITION_SOURCES : sources
  PURCHASE_REQUISITIONS ||--o{ PURCHASE_REQUISITION_LINES : has
  PURCHASE_REQUISITION_LINES ||--o{ REQUISITION_SOURCES : links

  PURCHASE_REQUISITIONS ||--o{ RFQS : requests
  RFQS ||--o{ RFQ_LINES : has
  RFQS ||--o{ RFQ_SUPPLIERS : invites
  RFQS ||--o{ SUPPLIER_QUOTES : receives
  SUPPLIER_QUOTES ||--o{ SUPPLIER_QUOTE_LINES : prices
  RFQ_LINES ||--o{ RFQ_AWARDS : awards

  SUPPLIERS ||--o{ SUPPLIER_CONTACTS : has
  SUPPLIERS ||--o{ SUPPLIER_CATALOGUE : offers
  SUPPLIERS ||--o{ PURCHASE_ORDERS : receives
  PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_LINES : has
  PURCHASE_ORDER_LINES ||--o{ PO_LINE_ALLOCATIONS : allocates
  PURCHASE_ORDERS ||--o{ PO_REVISIONS : snapshots

  PURCHASE_ORDERS ||--o{ GRNS : receives
  GRNS ||--o{ GRN_LINES : has
  GRN_LINES ||--o{ INCOMING_INSPECTIONS : inspects
  GRN_LINES ||--o{ SUPPLIER_RETURNS : returns

  PURCHASE_ORDERS ||--o{ SUPPLIER_INVOICES : bills
  SUPPLIER_INVOICES ||--o{ SUPPLIER_INVOICE_LINES : has

  WAREHOUSES ||--o{ STOCK_ADJUSTMENTS : adjusts
  STOCK_ADJUSTMENTS ||--o{ STOCK_ADJUSTMENT_LINES : has
  WAREHOUSES ||--o{ STOCK_TRANSFERS : moves
  STOCK_TRANSFERS ||--o{ STOCK_TRANSFER_LINES : has
```

## Immutable Tables (Protected by PostgreSQL Triggers)
- `audit_events`
- `order_events`
- `document_events`
- `stock_ledger` (plus `BEFORE TRUNCATE` trigger; `stock_balances` maintained solely by `apply_stock_ledger()`)
- `reservation_events`
- `po_revisions`
- `incoming_inspections`
