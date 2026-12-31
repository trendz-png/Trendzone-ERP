-- Phase 4: Packing, Dispatch, Delivery, Returns, Sales Billing, GST Config,
-- Collections, Payables, Double-Entry Accounting, Costing, Reports & Integrations.
-- Additive only: preserves all Phase 1–3 tables and data.

-- Extend stock_ledger txn_type for outbound dispatch and customer returns.
ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_txn_type_check;
ALTER TABLE stock_ledger ADD CONSTRAINT stock_ledger_txn_type_check CHECK (txn_type IN (
  'opening','receipt','qc_release','qc_reject','issue','transfer_out','transfer_in',
  'return_supplier','return_to_stock','wastage','adjustment','reconciliation','reversal',
  'wip_in','wip_out','fg_receipt','scrap','dispatch','sales_return'
));

-- FIN-02: Extend tax_categories with CGST/SGST/IGST & effective dates (no hardcoded live rates)
ALTER TABLE tax_categories
  ADD COLUMN IF NOT EXISTS cgst_rate numeric(6,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_rate numeric(6,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_rate numeric(6,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_exempt boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS effective_from date;

-- Phase 3 follow-up: Private file uploads for Final QC inspection photos
CREATE TABLE IF NOT EXISTS qc_inspection_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inspection_id uuid NOT NULL REFERENCES final_inspections,
  storage_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  uploaded_by uuid NOT NULL REFERENCES users,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER qc_inspection_files_immutable BEFORE UPDATE OR DELETE ON qc_inspection_files
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- DSP-01: Packing lists, cartons & lines
CREATE TABLE IF NOT EXISTS packing_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  packed_by uuid REFERENCES users,
  status text NOT NULL DEFAULT 'packed' CHECK (status IN ('draft','packed','dispatched','unpacked')),
  notes text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS packing_cartons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  packing_list_id uuid NOT NULL REFERENCES packing_lists ON DELETE CASCADE,
  carton_no int NOT NULL,
  barcode text NOT NULL UNIQUE,
  weight_kg numeric(10,3),
  dimensions text,
  status text NOT NULL DEFAULT 'packed' CHECK (status IN ('packed','shipped','unpacked')),
  UNIQUE (packing_list_id, carton_no)
);
CREATE TABLE IF NOT EXISTS packing_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  packing_list_id uuid NOT NULL REFERENCES packing_lists ON DELETE CASCADE,
  carton_id uuid REFERENCES packing_cartons ON DELETE SET NULL,
  sales_order_line_id uuid NOT NULL REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  bin_id uuid REFERENCES bins,
  batch_no text NOT NULL DEFAULT '',
  qc_release_id uuid REFERENCES qc_releases,
  packed_qty numeric(14,3) NOT NULL CHECK (packed_qty > 0)
);

-- FIN-05: Chart of accounts & balanced immutable double-entry journals
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  account_type text NOT NULL CHECK (account_type IN ('asset','liability','equity','income','expense')),
  parent_id uuid REFERENCES accounts,
  is_system boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true
);
INSERT INTO accounts (code, name, account_type, is_system) VALUES
  ('1000','Cash on Hand','asset',true),
  ('1100','Bank Account','asset',true),
  ('1200','Accounts Receivable','asset',true),
  ('1300','Inventory','asset',true),
  ('1400','Work in Progress','asset',true),
  ('1500','Input GST','asset',true),
  ('2000','Accounts Payable','liability',true),
  ('2100','Customer Advances','liability',true),
  ('2200','Output GST','liability',true),
  ('3000','Owner Equity','equity',true),
  ('4000','Sales Revenue','income',true),
  ('5000','Cost of Goods Sold','expense',true),
  ('5100','Freight & Logistics','expense',true),
  ('5200','Operating Expenses','expense',true),
  ('5300','Scrap & Wastage','expense',true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS journal_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  entry_date date NOT NULL DEFAULT current_date,
  reference_type text NOT NULL,
  reference_id uuid,
  memo text,
  total_debit numeric(16,2) NOT NULL CHECK (total_debit >= 0),
  total_credit numeric(16,2) NOT NULL CHECK (total_credit >= 0),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reverses_id uuid REFERENCES journal_entries,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (total_debit = total_credit)
);
CREATE TABLE IF NOT EXISTS journal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id uuid NOT NULL REFERENCES journal_entries,
  line_no int NOT NULL,
  account_id uuid NOT NULL REFERENCES accounts,
  debit numeric(16,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(16,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  branch_id uuid REFERENCES branches,
  party_type text,
  party_id uuid,
  description text,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- DSP-02..DSP-05: Shipments, delivery attempts, POD, returns & transport docs
CREATE TABLE IF NOT EXISTS shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  packing_list_id uuid REFERENCES packing_lists,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  transporter text,
  vehicle_no text,
  courier_name text,
  tracking_no text,
  lr_no text,
  dispatch_date date,
  estimated_delivery date,
  freight_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (freight_cost >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','released','in_transit','delivered','failed_delivery','returned','cancelled')),
  delivered_at timestamptz,
  recipient_name text,
  delivery_notes text,
  ledger_group_id uuid,
  created_by uuid NOT NULL REFERENCES users,
  released_by uuid REFERENCES users,
  released_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shipment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments ON DELETE CASCADE,
  packing_line_id uuid REFERENCES packing_lines,
  sales_order_line_id uuid NOT NULL REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  batch_no text NOT NULL DEFAULT '',
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0,
  ledger_group_id uuid
);
CREATE TABLE IF NOT EXISTS delivery_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments,
  attempt_no int NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('in_transit','delivered','failed','returned')),
  recipient_name text,
  reason text,
  pod_storage_key text,
  pod_filename text,
  pod_mime text,
  notes text,
  recorded_by uuid NOT NULL REFERENCES users,
  UNIQUE (shipment_id, attempt_no)
);

-- FIN-01: Sales invoices & credit notes
CREATE TABLE IF NOT EXISTS sales_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  invoice_type text NOT NULL DEFAULT 'tax_invoice' CHECK (invoice_type IN ('proforma','tax_invoice','exempt','non_gst')),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  customer_id uuid NOT NULL REFERENCES customers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  invoice_date date NOT NULL DEFAULT current_date,
  due_date date NOT NULL,
  price_mode text NOT NULL DEFAULT 'exclusive' CHECK (price_mode IN ('exclusive','inclusive')),
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  cgst_total numeric(14,2) NOT NULL DEFAULT 0,
  sgst_total numeric(14,2) NOT NULL DEFAULT 0,
  igst_total numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  rounding numeric(8,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  credited_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (credited_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','partially_paid','paid','cancelled')),
  notes text,
  tax_snapshot jsonb NOT NULL DEFAULT '{}',
  journal_entry_id uuid REFERENCES journal_entries,
  created_by uuid NOT NULL REFERENCES users,
  issued_by uuid REFERENCES users,
  issued_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sales_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES sales_invoices ON DELETE CASCADE,
  line_no int NOT NULL,
  sales_order_line_id uuid NOT NULL REFERENCES sales_order_lines,
  shipment_line_id uuid REFERENCES shipment_lines,
  product_id uuid NOT NULL REFERENCES products,
  sku text NOT NULL,
  description text NOT NULL,
  hsn_code text,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_pct numeric(6,3) NOT NULL DEFAULT 0,
  net_amount numeric(14,2) NOT NULL,
  cgst_rate numeric(6,3) NOT NULL DEFAULT 0,
  sgst_rate numeric(6,3) NOT NULL DEFAULT 0,
  igst_rate numeric(6,3) NOT NULL DEFAULT 0,
  cgst_amount numeric(14,2) NOT NULL DEFAULT 0,
  sgst_amount numeric(14,2) NOT NULL DEFAULT 0,
  igst_amount numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  total_amount numeric(14,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  invoice_id uuid NOT NULL REFERENCES sales_invoices,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  customer_id uuid NOT NULL REFERENCES customers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  reason text NOT NULL,
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  refunded_amount numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','refunded','cancelled')),
  journal_entry_id uuid REFERENCES journal_entries,
  created_by uuid NOT NULL REFERENCES users,
  issued_by uuid REFERENCES users,
  issued_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sales_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  shipment_id uuid REFERENCES shipments,
  sales_order_line_id uuid NOT NULL REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending_inspection' CHECK (status IN ('pending_inspection','accepted_to_stock','rejected_scrap','cancelled')),
  credit_note_id uuid REFERENCES credit_notes,
  created_by uuid NOT NULL REFERENCES users,
  inspected_by uuid REFERENCES users,
  inspected_at timestamptz,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transport_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  doc_type text NOT NULL CHECK (doc_type IN ('packing_list','delivery_challan','eway_bill_info','proforma')),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  shipment_id uuid REFERENCES shipments,
  invoice_id uuid REFERENCES sales_invoices,
  version int NOT NULL DEFAULT 1,
  snapshot jsonb NOT NULL DEFAULT '{}',
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER transport_documents_immutable BEFORE UPDATE OR DELETE ON transport_documents
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- FIN-03: Customer receipts & allocations
CREATE TABLE IF NOT EXISTS customer_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  receipt_date date NOT NULL DEFAULT current_date,
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','bank_transfer','upi','cheque','card')),
  reference_no text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  allocated_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
  unapplied_amount numeric(14,2) NOT NULL CHECK (unapplied_amount >= 0),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  notes text,
  journal_entry_id uuid REFERENCES journal_entries,
  created_by uuid NOT NULL REFERENCES users,
  reversed_by uuid REFERENCES users,
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (allocated_amount + unapplied_amount = amount)
);
CREATE TABLE IF NOT EXISTS receipt_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL REFERENCES customer_receipts,
  sales_invoice_id uuid NOT NULL REFERENCES sales_invoices,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','reversed')),
  allocated_by uuid NOT NULL REFERENCES users,
  allocated_at timestamptz NOT NULL DEFAULT now()
);

-- FIN-04: Supplier debit notes & payments
CREATE TABLE IF NOT EXISTS debit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  supplier_invoice_id uuid REFERENCES supplier_invoices,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  reason text NOT NULL,
  total numeric(14,2) NOT NULL CHECK (total > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','applied','cancelled')),
  journal_entry_id uuid REFERENCES journal_entries,
  created_by uuid NOT NULL REFERENCES users,
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> created_by)
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  payment_date date NOT NULL DEFAULT current_date,
  payment_mode text NOT NULL CHECK (payment_mode IN ('bank_transfer','upi','cheque','cash')),
  reference_no text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  allocated_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','paid','rejected','cancelled')),
  journal_entry_id uuid REFERENCES journal_entries,
  notes text,
  created_by uuid NOT NULL REFERENCES users,
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> created_by)
);
CREATE TABLE IF NOT EXISTS supplier_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES supplier_payments ON DELETE CASCADE,
  supplier_invoice_id uuid NOT NULL REFERENCES supplier_invoices,
  amount numeric(14,2) NOT NULL CHECK (amount > 0)
);

-- FIN-05: Operating expenses & bank reconciliation
CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  expense_date date NOT NULL DEFAULT current_date,
  category_account_id uuid NOT NULL REFERENCES accounts,
  pay_account_id uuid NOT NULL REFERENCES accounts,
  vendor_name text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  tax_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total numeric(14,2) NOT NULL CHECK (total > 0),
  notes text,
  journal_entry_id uuid REFERENCES journal_entries,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','rejected')),
  created_by uuid NOT NULL REFERENCES users,
  approved_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bank_statement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_date date NOT NULL,
  reference text,
  description text NOT NULL,
  amount numeric(14,2) NOT NULL,
  status text NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched','matched','ignored')),
  matched_journal_id uuid REFERENCES journal_entries,
  matched_by uuid REFERENCES users,
  matched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- FIN-08: External integration logs (e-invoice, e-way bill, accounting export)
CREATE TABLE IF NOT EXISTS integration_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('einvoice','eway_bill','accounting_export')),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','pending','submitted','accepted','failed','cancelled')),
  external_ref text,
  payload jsonb NOT NULL DEFAULT '{}',
  response jsonb NOT NULL DEFAULT '{}',
  retry_count int NOT NULL DEFAULT 0,
  last_error text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('packing_list','PL',6),
  ('shipment','SHP',6),
  ('sales_return','SRN',6),
  ('delivery_challan','DC',6),
  ('sales_invoice','INV',6),
  ('proforma','PRO',6),
  ('credit_note','CN',6),
  ('customer_receipt','RCT',6),
  ('debit_note','DN',6),
  ('supplier_payment','PAY',6),
  ('journal_entry','JRN',6),
  ('expense','EXP',6)
ON CONFLICT (doc_type) DO NOTHING;

-- Seed Phase 4 permissions
CREATE TEMP TABLE p4_grants (role_code text, module text, action text, scope text);
INSERT INTO p4_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['packing','shipments','sales_returns','sales_invoices','credit_notes','receipts_ar','payables','accounting','reports_fin','integrations']) m,
       unnest(ARRAY['view','export','approve','reject','cancel']) a;

INSERT INTO p4_grants
SELECT 'dispatch_manager', m, a, 'branch'
  FROM (VALUES
    ('packing','view'),('packing','create'),('packing','edit'),('packing','cancel'),('packing','export'),
    ('shipments','view'),('shipments','create'),('shipments','edit'),('shipments','submit'),('shipments','approve'),('shipments','cancel'),('shipments','export'),
    ('sales_returns','view'),('sales_returns','create'),('sales_returns','edit'),('sales_returns','export'),
    ('sales_orders','view'),('stock','view'),('qc_releases','view')
  ) v(m,a);

INSERT INTO p4_grants
SELECT 'warehouse_manager', m, a, 'branch'
  FROM (VALUES
    ('packing','view'),('packing','create'),('packing','edit'),('packing','export'),
    ('shipments','view'),('sales_returns','view'),('sales_returns','approve')
  ) v(m,a);

INSERT INTO p4_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['finance_manager','accountant']) r,
       (VALUES
         ('sales_invoices','view'),('sales_invoices','create'),('sales_invoices','edit'),('sales_invoices','submit'),('sales_invoices','export'),
         ('credit_notes','view'),('credit_notes','create'),('credit_notes','export'),
         ('receipts_ar','view'),('receipts_ar','create'),('receipts_ar','edit'),('receipts_ar','export'),
         ('payables','view'),('payables','create'),('payables','edit'),('payables','export'),
         ('accounting','view'),('accounting','create'),('accounting','edit'),('accounting','export'),
         ('reports_fin','view'),('reports_fin','export'),
         ('integrations','view'),('integrations','create'),('integrations','edit'),('integrations','export'),
         ('shipments','view'),('packing','view'),('sales_returns','view')
       ) v(m,a);
INSERT INTO p4_grants
SELECT 'finance_manager', m, a, 'all'
  FROM unnest(ARRAY['sales_invoices','credit_notes','receipts_ar','payables','accounting']) m,
       unnest(ARRAY['approve','reject','cancel']) a;

INSERT INTO p4_grants
SELECT r, m, 'view', CASE WHEN r = 'sales_manager' THEN 'branch' ELSE 'own' END
  FROM unnest(ARRAY['sales_manager','sales_executive']) r,
       unnest(ARRAY['shipments','sales_invoices','receipts_ar']) m;

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT role_code, module, action, scope FROM p4_grants
ON CONFLICT (role_code, module, action) DO NOTHING;
DROP TABLE p4_grants;
