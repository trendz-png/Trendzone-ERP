-- Phase 3: Manufacturing, Production Planning, Work Orders, Final Quality Control, Rework & Release.
-- Additive only: preserves all Phase 1 and Phase 2 tables and records.

-- Extend stock_ledger txn_type for WIP and finished goods release.
ALTER TABLE stock_ledger DROP CONSTRAINT IF EXISTS stock_ledger_txn_type_check;
ALTER TABLE stock_ledger ADD CONSTRAINT stock_ledger_txn_type_check CHECK (txn_type IN (
  'opening','receipt','qc_release','qc_reject','issue','transfer_out','transfer_in',
  'return_supplier','return_to_stock','wastage','adjustment','reconciliation','reversal',
  'wip_in','wip_out','fg_receipt','scrap'
));

-- MD-02: BOM routing & cost estimation columns
ALTER TABLE boms
  ADD COLUMN IF NOT EXISTS estimated_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (estimated_cost >= 0),
  ADD COLUMN IF NOT EXISTS effective_from date;

CREATE TABLE IF NOT EXISTS bom_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bom_id uuid NOT NULL REFERENCES boms ON DELETE CASCADE,
  sequence_no int NOT NULL CHECK (sequence_no > 0),
  stage_code text NOT NULL,
  stage_name text NOT NULL,
  department text,
  estimated_minutes_per_unit numeric(10,2) NOT NULL DEFAULT 0 CHECK (estimated_minutes_per_unit >= 0),
  estimated_labour_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (estimated_labour_cost >= 0),
  estimated_overhead_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (estimated_overhead_cost >= 0),
  qc_required boolean NOT NULL DEFAULT false,
  UNIQUE (bom_id, sequence_no)
);

-- PRO-01 / PRO-04: Machines & workstation capacity
CREATE TABLE IF NOT EXISTS machines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  department text NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches,
  daily_capacity_units numeric(14,3) NOT NULL DEFAULT 0 CHECK (daily_capacity_units >= 0),
  daily_capacity_minutes int NOT NULL DEFAULT 480 CHECK (daily_capacity_minutes > 0),
  status text NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','maintenance','down','retired')),
  last_maintenance_date date,
  next_maintenance_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- PRO-01: Work orders linked to sales order lines or replenishment
CREATE TABLE IF NOT EXISTS work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  source text NOT NULL CHECK (source IN ('sales_order','replenishment')),
  sales_order_id uuid REFERENCES sales_orders,
  sales_order_line_id uuid REFERENCES sales_order_lines,
  product_id uuid NOT NULL REFERENCES products,
  bom_id uuid NOT NULL REFERENCES boms,
  bom_version int NOT NULL,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  batch_no text NOT NULL DEFAULT '',
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  target_qty numeric(14,3) NOT NULL CHECK (target_qty > 0),
  completed_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (completed_qty >= 0),
  accepted_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (accepted_qty >= 0),
  rework_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (rework_qty >= 0),
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  scrap_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
  released_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (released_qty >= 0),
  planned_start date,
  planned_end date,
  actual_start timestamptz,
  actual_end timestamptz,
  labour_cost_total numeric(14,2) NOT NULL DEFAULT 0,
  overhead_cost_total numeric(14,2) NOT NULL DEFAULT 0,
  material_cost_total numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','pending_approval','approved','planned','material_ready','in_progress',
    'qc_pending','rework','passed','rejected','completed','cancelled'
  )),
  notes text,
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  CHECK (released_qty <= accepted_qty)
);
CREATE INDEX IF NOT EXISTS work_orders_branch_status_idx ON work_orders (branch_id, status);
CREATE INDEX IF NOT EXISTS work_orders_so_idx ON work_orders (sales_order_id) WHERE sales_order_id IS NOT NULL;

-- PRO-02: Work order material requirements & consumption tracking
CREATE TABLE IF NOT EXISTS work_order_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES products,
  required_qty numeric(14,3) NOT NULL CHECK (required_qty >= 0),
  reserved_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  issued_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (issued_qty >= 0),
  returned_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  wastage_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (wastage_qty >= 0),
  UNIQUE (work_order_id, component_id)
);

CREATE TABLE IF NOT EXISTS work_order_material_txns (
  id bigserial PRIMARY KEY,
  work_order_id uuid NOT NULL REFERENCES work_orders,
  component_id uuid NOT NULL REFERENCES products,
  txn_type text NOT NULL CHECK (txn_type IN ('issue','return','wastage')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  value numeric(16,2) NOT NULL DEFAULT 0,
  ledger_group_id uuid,
  remarks text,
  actor_id uuid NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER wo_material_txns_immutable BEFORE UPDATE OR DELETE ON work_order_material_txns
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- PRO-03 / PRO-04: Configurable stages, task assignments, daily logs & downtime
CREATE TABLE IF NOT EXISTS work_order_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders ON DELETE CASCADE,
  sequence_no int NOT NULL CHECK (sequence_no > 0),
  stage_code text NOT NULL,
  stage_name text NOT NULL,
  department text,
  assigned_to uuid REFERENCES users,
  machine_id uuid REFERENCES machines,
  target_qty numeric(14,3) NOT NULL DEFAULT 0,
  output_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (output_qty >= 0),
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  elapsed_minutes int NOT NULL DEFAULT 0 CHECK (elapsed_minutes >= 0),
  labour_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (labour_cost >= 0),
  overhead_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (overhead_cost >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','paused','completed')),
  started_at timestamptz,
  completed_at timestamptz,
  remarks text,
  UNIQUE (work_order_id, sequence_no)
);

CREATE TABLE IF NOT EXISTS production_daily_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_order_id uuid NOT NULL REFERENCES work_orders,
  stage_id uuid REFERENCES work_order_stages,
  log_date date NOT NULL,
  worker_id uuid REFERENCES users,
  machine_id uuid REFERENCES machines,
  target_qty numeric(14,3) NOT NULL DEFAULT 0,
  actual_qty numeric(14,3) NOT NULL DEFAULT 0,
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0,
  elapsed_minutes int NOT NULL DEFAULT 0,
  labour_cost numeric(14,2) NOT NULL DEFAULT 0,
  overhead_cost numeric(14,2) NOT NULL DEFAULT 0,
  remarks text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS machine_downtimes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  machine_id uuid NOT NULL REFERENCES machines,
  work_order_id uuid REFERENCES work_orders,
  kind text NOT NULL CHECK (kind IN ('maintenance','breakdown','changeover','power','material_wait','other')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  downtime_minutes int NOT NULL DEFAULT 0 CHECK (downtime_minutes >= 0),
  remarks text,
  recorded_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- QC-01: Product-specific final inspection checklists
CREATE TABLE IF NOT EXISTS qc_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES products,
  name text NOT NULL,
  category text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS qc_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES qc_checklists ON DELETE CASCADE,
  sequence_no int NOT NULL,
  parameter_name text NOT NULL,
  specification text,
  is_mandatory boolean NOT NULL DEFAULT true,
  UNIQUE (checklist_id, sequence_no)
);

-- QC-02: Immutable final inspection outcomes, measurements and photographs
CREATE TABLE IF NOT EXISTS final_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  work_order_id uuid NOT NULL REFERENCES work_orders,
  checklist_id uuid REFERENCES qc_checklists,
  batch_no text NOT NULL DEFAULT '',
  rework_of_id uuid REFERENCES final_inspections,
  inspector_id uuid NOT NULL REFERENCES users,
  inspected_at timestamptz NOT NULL DEFAULT now(),
  inspected_qty numeric(14,3) NOT NULL CHECK (inspected_qty > 0),
  accepted_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (accepted_qty >= 0),
  rework_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (rework_qty >= 0),
  rejected_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  scrap_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
  outcome text NOT NULL CHECK (outcome IN ('passed','rework','rejected')),
  checklist_results jsonb NOT NULL DEFAULT '[]',
  measurements jsonb NOT NULL DEFAULT '{}',
  photos jsonb NOT NULL DEFAULT '[]',
  defect_summary text,
  remarks text,
  CHECK (accepted_qty + rework_qty + rejected_qty + scrap_qty = inspected_qty)
);
CREATE TRIGGER final_inspections_immutable BEFORE UPDATE OR DELETE ON final_inspections
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- QC-03: Rework routing (failed units must pass repeat QC before release)
CREATE TABLE IF NOT EXISTS rework_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  work_order_id uuid NOT NULL REFERENCES work_orders,
  inspection_id uuid NOT NULL REFERENCES final_inspections,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  reason text NOT NULL,
  assigned_to uuid REFERENCES users,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','qc_pending','closed','scrapped')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  reinspection_id uuid REFERENCES final_inspections
);

-- QC-04: Release approval moves ONLY accepted/passed units into Finished Goods stock
CREATE TABLE IF NOT EXISTS qc_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  work_order_id uuid NOT NULL REFERENCES work_orders,
  inspection_id uuid NOT NULL REFERENCES final_inspections,
  product_id uuid NOT NULL REFERENCES products,
  warehouse_id uuid NOT NULL REFERENCES warehouses,
  batch_no text NOT NULL DEFAULT '',
  released_qty numeric(14,3) NOT NULL CHECK (released_qty > 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  sales_order_id uuid REFERENCES sales_orders,
  sales_order_line_id uuid REFERENCES sales_order_lines,
  ledger_group_id uuid,
  approved_by uuid NOT NULL REFERENCES users,
  approved_at timestamptz NOT NULL DEFAULT now(),
  remarks text
);
CREATE TRIGGER qc_releases_immutable BEFORE UPDATE OR DELETE ON qc_releases
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('work_order','WO',6),
  ('final_inspection','FQC',6),
  ('rework_order','RWK',6),
  ('qc_release','QCR',6)
ON CONFLICT (doc_type) DO NOTHING;

-- Seed Phase 3 permissions
CREATE TEMP TABLE p3_grants (role_code text, module text, action text, scope text);
INSERT INTO p3_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['work_orders','production','machines','qc_checklists','final_qc','qc_releases']) m,
       unnest(ARRAY['view','export']) a;
INSERT INTO p3_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       (VALUES ('work_orders','approve'),('work_orders','reject'),('work_orders','cancel'),('qc_releases','approve')) v(m,a);

INSERT INTO p3_grants
SELECT 'production_manager', m, a, 'all'
  FROM (VALUES
    ('work_orders','view'),('work_orders','create'),('work_orders','edit'),('work_orders','submit'),('work_orders','approve'),('work_orders','reject'),('work_orders','cancel'),('work_orders','export'),
    ('production','view'),('production','create'),('production','edit'),('production','export'),
    ('machines','view'),('machines','create'),('machines','edit'),('machines','export'),
    ('qc_checklists','view'),('final_qc','view'),('qc_releases','view'),('stock','create'),('stock','edit')
  ) v(m,a);

INSERT INTO p3_grants
SELECT 'production_worker', m, a, 'branch'
  FROM (VALUES ('work_orders','view'),('production','view'),('production','edit'),('machines','view')) v(m,a);

INSERT INTO p3_grants
SELECT 'quality_officer', m, a, 'branch'
  FROM (VALUES
    ('work_orders','view'),('qc_checklists','view'),('qc_checklists','create'),('qc_checklists','edit'),
    ('final_qc','view'),('final_qc','create'),('final_qc','export'),
    ('qc_releases','view'),('qc_releases','create'),('qc_releases','approve'),('qc_releases','export')
  ) v(m,a);

INSERT INTO p3_grants
SELECT r, 'work_orders', 'view', CASE WHEN r = 'sales_manager' THEN 'branch' ELSE 'own' END
  FROM unnest(ARRAY['sales_manager','sales_executive']) r;

INSERT INTO p3_grants
SELECT 'warehouse_manager', m, a, 'branch'
  FROM (VALUES ('work_orders','view'),('qc_releases','view'),('final_qc','view')) v(m,a);

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT role_code, module, action, scope FROM p3_grants
ON CONFLICT (role_code, module, action) DO NOTHING;
DROP TABLE p3_grants;
