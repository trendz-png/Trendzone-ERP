-- Phase 2: purchasing and inventory. Additive only: no existing column or row is removed.

-- Business parameters an administrator can change. The values here are structural defaults, not business decisions.
CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (key, value) VALUES
  ('po_requires_rfq', 'false'),
  ('over_receipt_pct', '0'),
  ('invoice_price_tolerance_pct', '0'),
  ('invoice_qty_tolerance_pct', '0');

-- Retries of a command return the first result instead of posting twice.
CREATE TABLE idempotency_keys (
  actor_id uuid NOT NULL REFERENCES users,
  key text NOT NULL,
  scope text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_id, key)
);

-- Immutable timeline for purchasing and stock documents.
CREATE TABLE document_events (
  id bigserial PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES users,
  stage text NOT NULL,
  remarks text,
  details jsonb
);
CREATE INDEX document_events_entity_idx ON document_events (entity_type, entity_id, id);
CREATE TRIGGER document_events_immutable BEFORE UPDATE OR DELETE ON document_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Item classification. Existing products stay finished goods that are made.
ALTER TABLE products
  ADD COLUMN item_type text NOT NULL DEFAULT 'finished_goods' CHECK (item_type IN ('raw_material','wip','finished_goods','consumable')),
  ADD COLUMN make_or_buy text NOT NULL DEFAULT 'make' CHECK (make_or_buy IN ('make','buy')),
  ADD COLUMN track_batches boolean NOT NULL DEFAULT false,
  ADD COLUMN standard_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (standard_cost >= 0);

-- Supplier master (PUR-08). Existing suppliers need approval before they can be used.
ALTER TABLE suppliers
  ADD COLUMN approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','blocked')),
  ADD COLUMN approved_by uuid REFERENCES users,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN created_by uuid REFERENCES users,
  ADD COLUMN pan text,
  ADD COLUMN address text,
  ADD COLUMN state text,
  ADD COLUMN credit_days int NOT NULL DEFAULT 0 CHECK (credit_days BETWEEN 0 AND 365),
  ADD COLUMN lead_time_days int NOT NULL DEFAULT 0 CHECK (lead_time_days BETWEEN 0 AND 365),
  ADD COLUMN payment_terms text,
  ADD COLUMN notes text,
  ADD CONSTRAINT suppliers_maker_checker CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by);

CREATE TABLE supplier_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers ON DELETE CASCADE,
  name text NOT NULL,
  designation text,
  phone text,
  email text,
  is_primary boolean NOT NULL DEFAULT false
);

CREATE TABLE supplier_catalogue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES suppliers,
  product_id uuid NOT NULL REFERENCES products,
  supplier_sku text,
  rate numeric(14,2) NOT NULL CHECK (rate >= 0),
  min_order_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (min_order_qty >= 0),
  lead_time_days int CHECK (lead_time_days >= 0),
  valid_from date NOT NULL DEFAULT current_date,
  valid_to date,
  quality_grade text,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (supplier_id, product_id, valid_from)
);

-- Locations and reorder settings
CREATE TABLE bins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  code text NOT NULL,
  name text,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (warehouse_id, code)
);

CREATE TABLE reorder_levels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  min_qty numeric(14,3) NOT NULL CHECK (min_qty >= 0),
  reorder_qty numeric(14,3) NOT NULL CHECK (reorder_qty > 0),
  UNIQUE (product_id, warehouse_id)
);

-- Versioned bill of materials: the part of MD-02 that shortage calculation depends on.
CREATE TABLE boms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  version int NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','retired')),
  notes text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  UNIQUE (product_id, version),
  CHECK (approved_by IS NULL OR approved_by <> created_by)
);
CREATE TABLE bom_components (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id uuid NOT NULL REFERENCES boms ON DELETE CASCADE,
  line_no int NOT NULL,
  component_id uuid NOT NULL REFERENCES products,
  quantity_per numeric(14,4) NOT NULL CHECK (quantity_per > 0),
  waste_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (waste_pct BETWEEN 0 AND 100),
  UNIQUE (bom_id, line_no),
  UNIQUE (bom_id, component_id)
);

-- Stock ledger: every stock quantity is the sum of its rows. Rows cannot be changed or removed.
CREATE TABLE stock_ledger (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  txn_type text NOT NULL CHECK (txn_type IN
    ('opening','receipt','qc_release','qc_reject','issue','transfer_out','transfer_in','return_supplier','return_to_stock','wastage','adjustment','reconciliation','reversal')),
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  bin_id uuid REFERENCES bins,
  batch_no text NOT NULL DEFAULT '',
  stock_status text NOT NULL CHECK (stock_status IN ('available','quarantine','rejected')),
  quantity numeric(14,3) NOT NULL CHECK (quantity <> 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  value numeric(16,2) NOT NULL DEFAULT 0,
  group_id uuid NOT NULL DEFAULT gen_random_uuid(),
  reference_type text NOT NULL,
  reference_id uuid,
  reference_line_id uuid,
  sales_order_id uuid REFERENCES sales_orders,
  sales_order_line_id uuid REFERENCES sales_order_lines,
  reverses_id bigint UNIQUE REFERENCES stock_ledger,
  actor_id uuid NOT NULL REFERENCES users,
  remarks text
);
CREATE INDEX stock_ledger_product_idx ON stock_ledger (product_id, warehouse_id, id);
CREATE INDEX stock_ledger_reference_idx ON stock_ledger (reference_type, reference_id);
CREATE INDEX stock_ledger_order_idx ON stock_ledger (sales_order_id) WHERE sales_order_id IS NOT NULL;
CREATE TRIGGER stock_ledger_immutable BEFORE UPDATE OR DELETE ON stock_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_ledger_no_truncate BEFORE TRUNCATE ON stock_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- Balances are maintained only by the ledger trigger below. A balance can never go negative.
CREATE TABLE stock_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  bin_id uuid REFERENCES bins,
  bin_key uuid GENERATED ALWAYS AS (coalesce(bin_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED,
  batch_no text NOT NULL DEFAULT '',
  stock_status text NOT NULL CHECK (stock_status IN ('available','quarantine','rejected')),
  quantity numeric(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  value numeric(16,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  first_in_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, warehouse_id, bin_key, batch_no, stock_status)
);
CREATE INDEX stock_balances_product_idx ON stock_balances (product_id, warehouse_id, stock_status);

CREATE FUNCTION apply_stock_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  b stock_balances%ROWTYPE;
  average numeric;
BEGIN
  INSERT INTO stock_balances (product_id, warehouse_id, bin_id, batch_no, stock_status)
  VALUES (NEW.product_id, NEW.warehouse_id, NEW.bin_id, NEW.batch_no, NEW.stock_status)
  ON CONFLICT (product_id, warehouse_id, bin_key, batch_no, stock_status) DO NOTHING;

  SELECT * INTO b FROM stock_balances
   WHERE product_id = NEW.product_id AND warehouse_id = NEW.warehouse_id
     AND bin_key = coalesce(NEW.bin_id, '00000000-0000-0000-0000-000000000000'::uuid)
     AND batch_no = NEW.batch_no AND stock_status = NEW.stock_status
   FOR UPDATE;

  IF b.quantity + NEW.quantity < 0 THEN
    RAISE EXCEPTION 'Not enough stock' USING ERRCODE = '23514';
  END IF;

  IF NEW.quantity > 0 THEN
    NEW.value := round(NEW.quantity * NEW.unit_cost, 2);
  ELSE
    average := CASE WHEN b.quantity > 0 THEN b.value / b.quantity ELSE 0 END;
    NEW.unit_cost := round(average, 4);
    IF b.quantity + NEW.quantity = 0 THEN
      NEW.value := -b.value;
    ELSE
      NEW.value := greatest(round(NEW.quantity * average, 2), -b.value);
    END IF;
  END IF;

  UPDATE stock_balances
     SET quantity = quantity + NEW.quantity,
         value = value + NEW.value,
         first_in_at = CASE WHEN b.quantity = 0 AND NEW.quantity > 0 THEN NEW.at ELSE first_in_at END,
         updated_at = now()
   WHERE id = b.id;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_ledger_apply BEFORE INSERT ON stock_ledger FOR EACH ROW EXECUTE FUNCTION apply_stock_ledger();

-- Requirements calculated from an approved BOM (or the item itself when it is bought in) for a sales order line.
CREATE TABLE material_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  sales_order_line_id uuid NOT NULL REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  bom_id uuid REFERENCES boms,
  bom_version int,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  required_qty numeric(14,3) NOT NULL CHECK (required_qty >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sales_order_line_id, product_id)
);

CREATE TABLE fulfilment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  sales_order_line_id uuid NOT NULL UNIQUE REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  status text NOT NULL CHECK (status IN ('covered','materials_reserved','shortage','blocked_no_bom','cancelled')),
  ordered_qty numeric(14,3) NOT NULL,
  reserved_qty numeric(14,3) NOT NULL DEFAULT 0,
  uncovered_qty numeric(14,3) NOT NULL DEFAULT 0,
  bom_id uuid REFERENCES boms,
  bom_version int,
  check_count int NOT NULL DEFAULT 1,
  checked_by uuid NOT NULL REFERENCES users,
  checked_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE fulfilment_handoffs DROP CONSTRAINT fulfilment_handoffs_status_check;
ALTER TABLE fulfilment_handoffs ADD CONSTRAINT fulfilment_handoffs_status_check
  CHECK (status IN ('awaiting_availability_check','availability_checked','cancelled'));

-- Reservations and their complete history
CREATE TABLE stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  kind text NOT NULL CHECK (kind IN ('finished','material')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  issued_qty numeric(14,3) NOT NULL DEFAULT 0,
  released_qty numeric(14,3) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  sales_order_id uuid REFERENCES sales_orders,
  sales_order_line_id uuid REFERENCES sales_order_lines,
  requirement_id uuid REFERENCES material_requirements,
  po_line_id uuid,
  grn_line_id uuid,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (issued_qty >= 0 AND released_qty >= 0 AND issued_qty + released_qty <= quantity)
);
CREATE INDEX stock_reservations_active_idx ON stock_reservations (product_id, warehouse_id) WHERE status = 'active';
CREATE INDEX stock_reservations_order_idx ON stock_reservations (sales_order_id);

CREATE TABLE reservation_events (
  id bigserial PRIMARY KEY,
  reservation_id uuid NOT NULL REFERENCES stock_reservations,
  at timestamptz NOT NULL DEFAULT now(),
  event text NOT NULL CHECK (event IN ('reserved','issued','released','returned')),
  quantity numeric(14,3) NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  remarks text,
  ledger_group_id uuid
);
CREATE TRIGGER reservation_events_immutable BEFORE UPDATE OR DELETE ON reservation_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Purchase requisitions (PUR-01)
CREATE TABLE purchase_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ordered','closed','cancelled')),
  source text NOT NULL CHECK (source IN ('shortage','replenishment','manual')),
  required_by date NOT NULL,
  notes text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);
CREATE TABLE purchase_requisition_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requisition_id uuid NOT NULL REFERENCES purchase_requisitions,
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES products,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  cancelled_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0 AND cancelled_qty <= quantity),
  UNIQUE (requisition_id, line_no)
);
-- One requisition line can serve several sales orders; every share is recorded.
CREATE TABLE requisition_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requisition_line_id uuid NOT NULL REFERENCES purchase_requisition_lines,
  requirement_id uuid REFERENCES material_requirements,
  sales_order_id uuid REFERENCES sales_orders,
  sales_order_line_id uuid REFERENCES sales_order_lines,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  fulfilled_qty numeric(14,3) NOT NULL DEFAULT 0,
  cancelled_qty numeric(14,3) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (fulfilled_qty >= 0 AND cancelled_qty >= 0 AND fulfilled_qty + cancelled_qty <= quantity)
);
CREATE INDEX requisition_sources_requirement_idx ON requisition_sources (requirement_id);

-- Requests for quotation and supplier quotes (PUR-02)
CREATE TABLE rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  requisition_id uuid NOT NULL REFERENCES purchase_requisitions,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','partially_awarded','awarded','cancelled')),
  due_date date NOT NULL,
  notes text,
  single_source_reason text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);
CREATE TABLE rfq_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL REFERENCES rfqs,
  line_no int NOT NULL,
  requisition_line_id uuid NOT NULL REFERENCES purchase_requisition_lines,
  product_id uuid NOT NULL REFERENCES products,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (rfq_id, line_no)
);
CREATE TABLE rfq_suppliers (
  rfq_id uuid NOT NULL REFERENCES rfqs,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','quoted','declined')),
  invited_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rfq_id, supplier_id)
);
CREATE TABLE supplier_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL REFERENCES rfqs,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  quote_ref text,
  valid_until date,
  payment_terms text,
  credit_days int NOT NULL DEFAULT 0 CHECK (credit_days >= 0),
  lead_time_days int NOT NULL DEFAULT 0 CHECK (lead_time_days >= 0),
  freight numeric(14,2) NOT NULL DEFAULT 0 CHECK (freight >= 0),
  other_charges numeric(14,2) NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
  quality_note text,
  notes text,
  entered_by uuid NOT NULL REFERENCES users,
  entered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rfq_id, supplier_id)
);
CREATE TABLE supplier_quote_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES supplier_quotes ON DELETE CASCADE,
  rfq_line_id uuid NOT NULL REFERENCES rfq_lines,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  available_qty numeric(14,3) CHECK (available_qty >= 0),
  delivery_days int CHECK (delivery_days >= 0),
  quality_grade text,
  UNIQUE (quote_id, rfq_line_id)
);

-- Supplier purchase orders (PUR-03, PUR-04)
CREATE TABLE purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  rfq_id uuid REFERENCES rfqs,
  source text NOT NULL CHECK (source IN ('rfq','direct')),
  direct_reason text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','submitted','approved','rejected','issued','partially_received','received','closed','cancelled')),
  payment_terms text,
  credit_days int NOT NULL DEFAULT 0 CHECK (credit_days >= 0),
  delivery_terms text,
  notes text,
  freight_charges numeric(14,2) NOT NULL DEFAULT 0 CHECK (freight_charges >= 0),
  other_charges numeric(14,2) NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  revision int NOT NULL DEFAULT 1,
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid REFERENCES users,
  submitted_at timestamptz,
  revised_by uuid REFERENCES users,
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  issued_by uuid REFERENCES users,
  issued_at timestamptz,
  CHECK (approved_by IS NULL OR (approved_by IS DISTINCT FROM created_by AND approved_by IS DISTINCT FROM submitted_by AND approved_by IS DISTINCT FROM revised_by))
);
CREATE INDEX purchase_orders_scope_idx ON purchase_orders (branch_id, status);
CREATE TABLE purchase_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders,
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES products,
  description text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  tax_category_id uuid NOT NULL REFERENCES tax_categories,
  tax_rate numeric(6,3) NOT NULL,
  net_amount numeric(14,2) NOT NULL,
  tax_amount numeric(14,2) NOT NULL,
  total_amount numeric(14,2) NOT NULL,
  delivery_date date,
  received_qty numeric(14,3) NOT NULL DEFAULT 0,
  accepted_qty numeric(14,3) NOT NULL DEFAULT 0,
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0,
  returned_qty numeric(14,3) NOT NULL DEFAULT 0,
  cancelled_qty numeric(14,3) NOT NULL DEFAULT 0,
  UNIQUE (purchase_order_id, line_no),
  CHECK (received_qty >= 0 AND accepted_qty >= 0 AND rejected_qty >= 0 AND returned_qty >= 0 AND cancelled_qty >= 0),
  CHECK (accepted_qty + rejected_qty <= received_qty),
  CHECK (returned_qty <= rejected_qty),
  CHECK (cancelled_qty <= quantity)
);
CREATE TABLE po_line_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_line_id uuid NOT NULL REFERENCES purchase_order_lines ON DELETE CASCADE,
  requisition_line_id uuid NOT NULL REFERENCES purchase_requisition_lines,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  cancelled_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0 AND cancelled_qty <= quantity),
  reserved_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0 AND reserved_qty + cancelled_qty <= quantity)
);
CREATE TABLE rfq_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id uuid NOT NULL REFERENCES rfqs,
  rfq_line_id uuid NOT NULL REFERENCES rfq_lines,
  quote_line_id uuid NOT NULL REFERENCES supplier_quote_lines,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  reason text,
  po_line_id uuid REFERENCES purchase_order_lines ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE po_revisions (
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders,
  revision int NOT NULL,
  snapshot jsonb NOT NULL,
  saved_by uuid NOT NULL REFERENCES users,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (purchase_order_id, revision)
);
CREATE TRIGGER po_revisions_immutable BEFORE UPDATE OR DELETE ON po_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Goods receipt, incoming inspection and returns (PUR-05, PUR-06)
CREATE TABLE grns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  received_on date NOT NULL,
  delivery_note_no text,
  notes text,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','cancelled')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX grns_po_idx ON grns (purchase_order_id);
CREATE TABLE grn_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_id uuid NOT NULL REFERENCES grns,
  line_no int NOT NULL,
  po_line_id uuid NOT NULL REFERENCES purchase_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  bin_id uuid REFERENCES bins,
  batch_no text NOT NULL DEFAULT '',
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  condition text NOT NULL DEFAULT 'good' CHECK (condition IN ('good','damaged','short','wrong_item')),
  discrepancy_note text,
  replaces_return_id uuid,
  accepted_qty numeric(14,3) NOT NULL DEFAULT 0,
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0,
  UNIQUE (grn_id, line_no),
  CHECK (accepted_qty >= 0 AND rejected_qty >= 0 AND accepted_qty + rejected_qty <= quantity)
);
CREATE TABLE incoming_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grn_line_id uuid NOT NULL REFERENCES grn_lines,
  inspector_id uuid NOT NULL REFERENCES users,
  inspected_at timestamptz NOT NULL DEFAULT now(),
  accepted_qty numeric(14,3) NOT NULL CHECK (accepted_qty >= 0),
  rejected_qty numeric(14,3) NOT NULL CHECK (rejected_qty >= 0),
  defect_type text,
  remarks text,
  measurements jsonb,
  CHECK (accepted_qty + rejected_qty > 0)
);
CREATE TRIGGER incoming_inspections_immutable BEFORE UPDATE OR DELETE ON incoming_inspections
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TABLE supplier_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  grn_line_id uuid NOT NULL REFERENCES grn_lines,
  po_line_id uuid NOT NULL REFERENCES purchase_order_lines,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  replaced_qty numeric(14,3) NOT NULL DEFAULT 0,
  reason text NOT NULL,
  replacement_required boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected','cancelled')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_remarks text,
  CHECK (replaced_qty >= 0 AND replaced_qty <= quantity),
  CHECK (decided_by IS NULL OR decided_by <> created_by)
);
ALTER TABLE grn_lines ADD FOREIGN KEY (replaces_return_id) REFERENCES supplier_returns;

-- Supplier invoices and three-way match (PUR-07)
CREATE TABLE supplier_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  supplier_id uuid NOT NULL REFERENCES suppliers,
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  supplier_invoice_no text NOT NULL,
  invoice_date date NOT NULL,
  due_date date NOT NULL,
  billed_total numeric(14,2) NOT NULL CHECK (billed_total >= 0),
  subtotal numeric(14,2) NOT NULL DEFAULT 0,
  tax_total numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','matched','exception','authorized','authorized_exception','rejected','cancelled')),
  match_issues jsonb NOT NULL DEFAULT '[]',
  notes text,
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  submitted_by uuid REFERENCES users,
  submitted_at timestamptz,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_remarks text,
  CHECK (decided_by IS NULL OR (decided_by IS DISTINCT FROM created_by AND decided_by IS DISTINCT FROM submitted_by))
);
CREATE UNIQUE INDEX supplier_invoices_supplier_no_idx ON supplier_invoices (supplier_id, lower(supplier_invoice_no));
CREATE TABLE supplier_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES supplier_invoices ON DELETE CASCADE,
  line_no int NOT NULL,
  po_line_id uuid NOT NULL REFERENCES purchase_order_lines,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  net_amount numeric(14,2) NOT NULL,
  tax_amount numeric(14,2) NOT NULL,
  total_amount numeric(14,2) NOT NULL,
  UNIQUE (invoice_id, line_no)
);

-- Stock exceptions that need a second person: adjustments, wastage, opening balances and counts (INV-02)
CREATE TABLE stock_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('adjustment','wastage','opening','count')),
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_remarks text,
  version int NOT NULL DEFAULT 1,
  CHECK (decided_by IS NULL OR decided_by <> created_by)
);
CREATE TABLE stock_adjustment_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_id uuid NOT NULL REFERENCES stock_adjustments,
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES products,
  bin_id uuid REFERENCES bins,
  batch_no text NOT NULL DEFAULT '',
  system_qty numeric(14,3),
  counted_qty numeric(14,3),
  quantity_delta numeric(14,3) NOT NULL CHECK (quantity_delta <> 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  UNIQUE (adjustment_id, line_no)
);
CREATE TABLE stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  from_warehouse_id uuid NOT NULL REFERENCES warehouses,
  to_warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  remarks text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE stock_transfer_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES stock_transfers,
  product_id uuid NOT NULL REFERENCES products,
  from_bin_id uuid REFERENCES bins,
  to_bin_id uuid REFERENCES bins,
  batch_no text NOT NULL DEFAULT '',
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0)
);

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('purchase_requisition','PR',6),
  ('rfq','RFQ',6),
  ('purchase_order','PO',6),
  ('grn','GRN',6),
  ('supplier_return','SRT',6),
  ('supplier_invoice','SPI',6),
  ('stock_adjustment','ADJ',6),
  ('stock_transfer','TRF',6);

-- Default grants for the new modules. Administrators can change every one of them.
CREATE TEMP TABLE grant_seed (role_code text, module text, action text, scope text);
INSERT INTO grant_seed
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['suppliers','boms','fulfilment','requisitions','rfqs','purchase_orders','receipts','inspections','supplier_returns','supplier_invoices','stock']) m,
       unnest(ARRAY['view','export']) a;
INSERT INTO grant_seed
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       (VALUES ('purchase_orders','approve'),('purchase_orders','reject'),('purchase_orders','cancel'),('suppliers','approve'),('boms','approve'),
               ('supplier_invoices','approve'),('supplier_invoices','reject'),('supplier_returns','approve'),('supplier_returns','reject'),
               ('stock','approve'),('stock','reject')) v(m, a);

-- Purchase manager
INSERT INTO grant_seed
SELECT 'purchase_manager', m, a, 'branch'
  FROM (VALUES
    ('suppliers','view'),('suppliers','create'),('suppliers','edit'),('suppliers','approve'),('suppliers','export'),
    ('requisitions','view'),('requisitions','create'),('requisitions','edit'),('requisitions','cancel'),('requisitions','export'),
    ('rfqs','view'),('rfqs','create'),('rfqs','edit'),('rfqs','submit'),('rfqs','cancel'),('rfqs','export'),
    ('purchase_orders','view'),('purchase_orders','create'),('purchase_orders','edit'),('purchase_orders','submit'),
    ('purchase_orders','approve'),('purchase_orders','reject'),('purchase_orders','cancel'),('purchase_orders','export'),
    ('receipts','view'),('receipts','export'),('inspections','view'),
    ('supplier_returns','view'),('supplier_returns','create'),('supplier_returns','approve'),('supplier_returns','reject'),('supplier_returns','cancel'),('supplier_returns','export'),
    ('supplier_invoices','view'),('supplier_invoices','create'),('supplier_invoices','edit'),('supplier_invoices','submit'),('supplier_invoices','export'),
    ('stock','view'),('stock','export'),('fulfilment','view'),('fulfilment','export'),('boms','view')) v(m, a);
-- Purchase executive
INSERT INTO grant_seed
SELECT 'purchase_executive', m, a, 'own'
  FROM (VALUES
    ('suppliers','view'),('suppliers','create'),('suppliers','edit'),
    ('requisitions','view'),('requisitions','create'),('requisitions','edit'),('requisitions','cancel'),
    ('rfqs','view'),('rfqs','create'),('rfqs','edit'),('rfqs','submit'),('rfqs','cancel'),
    ('purchase_orders','view'),('purchase_orders','create'),('purchase_orders','edit'),('purchase_orders','submit'),('purchase_orders','cancel'),
    ('receipts','view'),('supplier_returns','view'),('supplier_returns','create'),
    ('supplier_invoices','view'),('supplier_invoices','create'),('supplier_invoices','edit'),('supplier_invoices','submit'),
    ('stock','view'),('fulfilment','view'),('boms','view')) v(m, a);
-- Warehouse manager and storekeeper
INSERT INTO grant_seed
SELECT 'warehouse_manager', m, a, 'branch'
  FROM (VALUES
    ('stock','view'),('stock','create'),('stock','edit'),('stock','approve'),('stock','reject'),('stock','cancel'),('stock','export'),
    ('receipts','view'),('receipts','create'),('receipts','submit'),('receipts','cancel'),('receipts','export'),
    ('inspections','view'),('supplier_returns','view'),('supplier_returns','create'),('supplier_returns','cancel'),
    ('fulfilment','view'),('fulfilment','edit'),('fulfilment','export'),
    ('requisitions','view'),('requisitions','create'),('purchase_orders','view'),('boms','view'),('suppliers','view')) v(m, a);
INSERT INTO grant_seed
SELECT 'storekeeper', m, a, 'branch'
  FROM (VALUES
    ('stock','view'),('stock','create'),('stock','edit'),('receipts','view'),('receipts','create'),
    ('inspections','view'),('supplier_returns','view'),('supplier_returns','create'),
    ('fulfilment','view'),('purchase_orders','view'),('boms','view'),('suppliers','view')) v(m, a);
-- Quality officer
INSERT INTO grant_seed
SELECT 'quality_officer', m, a, 'branch'
  FROM (VALUES
    ('inspections','view'),('inspections','create'),('inspections','export'),('receipts','view'),
    ('supplier_returns','view'),('supplier_returns','create'),('stock','view'),('purchase_orders','view'),('suppliers','view')) v(m, a);
-- Production manager: BOM maintenance and visibility of material availability
INSERT INTO grant_seed
SELECT 'production_manager', m, a, 'all'
  FROM (VALUES ('boms','view'),('boms','create'),('boms','edit'),('boms','export'),('stock','view'),('fulfilment','view')) v(m, a);
-- Finance
INSERT INTO grant_seed
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['finance_manager','accountant']) r,
       (VALUES ('purchase_orders','view'),('purchase_orders','export'),('receipts','view'),('suppliers','view'),('suppliers','export'),
               ('supplier_invoices','view'),('supplier_invoices','create'),('supplier_invoices','edit'),('supplier_invoices','submit'),('supplier_invoices','export'),
               ('stock','view'),('stock','export'),('fulfilment','view')) v(m, a);
INSERT INTO grant_seed VALUES
  ('finance_manager','supplier_invoices','approve','all'),
  ('finance_manager','supplier_invoices','reject','all');
-- Sales sees the availability of its own orders
INSERT INTO grant_seed VALUES
  ('sales_manager','fulfilment','view','branch'),
  ('sales_executive','fulfilment','view','own');
-- Everyone who buys, stores or inspects needs product and supplier lists
INSERT INTO grant_seed
SELECT r, 'masters', 'view', 'all'
  FROM unnest(ARRAY['purchase_manager','purchase_executive','warehouse_manager','storekeeper','quality_officer','production_manager']) r;

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT role_code, module, action, scope FROM grant_seed
ON CONFLICT (role_code, module, action) DO NOTHING;
DROP TABLE grant_seed;
