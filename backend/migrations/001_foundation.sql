-- Phase 1 foundation

CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES branches,
  code text NOT NULL UNIQUE,
  name text NOT NULL
);

CREATE TABLE units (
  code text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  mfa_secret text,
  mfa_enabled boolean NOT NULL DEFAULT false,
  mfa_last_step bigint,
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE roles (
  code text PRIMARY KEY,
  name text NOT NULL,
  is_privileged boolean NOT NULL DEFAULT false
);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role_code text NOT NULL REFERENCES roles,
  PRIMARY KEY (user_id, role_code)
);

CREATE TABLE user_branches (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches,
  PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE role_permissions (
  role_code text NOT NULL REFERENCES roles ON DELETE CASCADE,
  module text NOT NULL,
  action text NOT NULL CHECK (action IN ('view','create','edit','submit','approve','reject','cancel','export','delete')),
  scope text NOT NULL CHECK (scope IN ('own','branch','all')),
  PRIMARY KEY (role_code, module, action)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_label text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  outcome text NOT NULL CHECK (outcome IN ('success','denied','failed')),
  reason text,
  details jsonb
);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% records are immutable', TG_TABLE_NAME;
END $$;

CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE tax_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  hsn_code text,
  gst_rate numeric(6,3) NOT NULL CHECK (gst_rate >= 0 AND gst_rate <= 100),
  validated boolean NOT NULL DEFAULT false,
  validated_by uuid REFERENCES users,
  validated_at timestamptz
);

CREATE TABLE channels (
  code text PRIMARY KEY,
  name text NOT NULL,
  price_list text NOT NULL CHECK (price_list IN ('retail','wholesale','dealer'))
);

CREATE TABLE numbering_rules (
  doc_type text PRIMARY KEY,
  prefix text NOT NULL,
  padding int NOT NULL CHECK (padding BETWEEN 3 AND 10)
);

CREATE TABLE document_sequences (
  doc_type text NOT NULL REFERENCES numbering_rules,
  year int NOT NULL,
  last_value bigint NOT NULL,
  PRIMARY KEY (doc_type, year)
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  category text,
  barcode text UNIQUE,
  dimensions text,
  size text,
  colour text,
  fabric text,
  design text,
  media_url text,
  warranty_months int CHECK (warranty_months >= 0),
  tax_category_id uuid NOT NULL REFERENCES tax_categories,
  unit_code text NOT NULL REFERENCES units,
  retail_price numeric(14,2) NOT NULL CHECK (retail_price >= 0),
  wholesale_price numeric(14,2) NOT NULL CHECK (wholesale_price >= 0),
  dealer_price numeric(14,2) NOT NULL CHECK (dealer_price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  channel text NOT NULL REFERENCES channels,
  gstin text,
  contact_person text,
  phone text,
  email text,
  billing_address text,
  shipping_address text,
  credit_limit numeric(14,2) CHECK (credit_limit >= 0),
  credit_days int NOT NULL DEFAULT 0 CHECK (credit_days >= 0),
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  channel text NOT NULL REFERENCES channels,
  requirement text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','quoted','converted','lost')),
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  customer_id uuid REFERENCES customers,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads,
  kind text NOT NULL CHECK (kind IN ('note','call','email','meeting','follow_up')),
  body text NOT NULL,
  due_on date,
  done_at timestamptz,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  channel text NOT NULL REFERENCES channels,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','converted')),
  valid_until date NOT NULL,
  terms text,
  price_mode text NOT NULL CHECK (price_mode IN ('exclusive','inclusive')),
  subtotal numeric(14,2) NOT NULL,
  tax_total numeric(14,2) NOT NULL,
  total numeric(14,2) NOT NULL,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quotation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES quotations,
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES products,
  description text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  list_price numeric(14,2) NOT NULL,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_pct numeric(6,3) NOT NULL CHECK (discount_pct BETWEEN 0 AND 100),
  tax_category_id uuid NOT NULL REFERENCES tax_categories,
  tax_rate numeric(6,3) NOT NULL,
  net_amount numeric(14,2) NOT NULL,
  tax_amount numeric(14,2) NOT NULL,
  total_amount numeric(14,2) NOT NULL,
  UNIQUE (quotation_id, line_no)
);

CREATE TABLE sales_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  quotation_id uuid UNIQUE REFERENCES quotations,
  customer_id uuid NOT NULL REFERENCES customers,
  branch_id uuid NOT NULL REFERENCES branches,
  owner_id uuid NOT NULL REFERENCES users,
  channel text NOT NULL REFERENCES channels,
  customer_po_number text,
  customer_po_date date,
  due_date date NOT NULL,
  payment_terms text NOT NULL,
  specifications text,
  delivery_address text NOT NULL,
  price_mode text NOT NULL CHECK (price_mode IN ('exclusive','inclusive')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected','cancelled')),
  fulfilment_status text NOT NULL DEFAULT 'not_started',
  delivery_status text NOT NULL DEFAULT 'not_delivered',
  billing_status text NOT NULL DEFAULT 'not_billed',
  financial_status text NOT NULL DEFAULT 'open',
  subtotal numeric(14,2) NOT NULL,
  tax_total numeric(14,2) NOT NULL,
  total numeric(14,2) NOT NULL,
  created_by uuid NOT NULL REFERENCES users,
  submitted_by uuid REFERENCES users,
  submitted_at timestamptz,
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  version int NOT NULL DEFAULT 1,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, idempotency_key),
  CHECK (approved_by IS NULL OR (approved_by <> created_by AND approved_by <> submitted_by))
);
CREATE INDEX sales_orders_customer_idx ON sales_orders (customer_id, status);
CREATE INDEX sales_orders_scope_idx ON sales_orders (branch_id, owner_id, created_at DESC);

CREATE TABLE sales_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  line_no int NOT NULL,
  product_id uuid NOT NULL REFERENCES products,
  description text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  list_price numeric(14,2) NOT NULL,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  discount_pct numeric(6,3) NOT NULL CHECK (discount_pct BETWEEN 0 AND 100),
  tax_category_id uuid NOT NULL REFERENCES tax_categories,
  tax_rate numeric(6,3) NOT NULL,
  net_amount numeric(14,2) NOT NULL,
  tax_amount numeric(14,2) NOT NULL,
  total_amount numeric(14,2) NOT NULL,
  UNIQUE (sales_order_id, line_no)
);

CREATE TABLE approval_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type text NOT NULL,
  role_code text NOT NULL REFERENCES roles,
  max_amount numeric(14,2) CHECK (max_amount >= 0),
  max_discount_pct numeric(6,3) NOT NULL CHECK (max_discount_pct BETWEEN 0 AND 100),
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (doc_type, role_code)
);

CREATE TABLE order_events (
  id bigserial PRIMARY KEY,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL REFERENCES users,
  department text NOT NULL,
  stage text NOT NULL,
  remarks text,
  pending_quantity numeric(14,3),
  customer_visible boolean NOT NULL DEFAULT false,
  source_type text NOT NULL,
  source_id uuid NOT NULL
);
CREATE TRIGGER order_events_immutable BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  kind text NOT NULL CHECK (kind IN ('customer_po','supporting')),
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL,
  sha256 text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  uploaded_by uuid NOT NULL REFERENCES users,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

-- Structural reference data only. Business values (rates, limits, branches) are not seeded here.
INSERT INTO roles (code, name, is_privileged) VALUES
  ('super_admin','Super Admin',true),
  ('ceo','CEO',true),
  ('general_manager','General Manager',true),
  ('sales_manager','Sales Manager',true),
  ('sales_executive','Sales Executive',false),
  ('purchase_manager','Purchase Manager',true),
  ('purchase_executive','Purchase Executive',false),
  ('production_manager','Production Manager',false),
  ('production_worker','Production Worker',false),
  ('warehouse_manager','Warehouse Manager',false),
  ('storekeeper','Storekeeper',false),
  ('quality_officer','Quality Officer',false),
  ('dispatch_manager','Dispatch Manager',false),
  ('finance_manager','Finance Manager',true),
  ('accountant','Accountant',true),
  ('hr_manager','HR Manager',true),
  ('employee','Employee',false),
  ('cms_admin','CMS Administrator',false),
  ('customer','Customer (portal)',false),
  ('supplier','Supplier (portal)',false),
  ('dealer','Dealer / Distributor / Franchisee (portal)',false);

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT 'super_admin', m, a, 'all'
  FROM unnest(ARRAY['admin','audit','masters']) m, unnest(ARRAY['view','create','edit','delete','export']) a;

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['customers','leads','quotations','sales_orders','masters']) m,
       unnest(ARRAY['view','export']) a;
INSERT INTO role_permissions (role_code, module, action, scope)
SELECT r, 'sales_orders', a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r, unnest(ARRAY['approve','reject','cancel']) a;

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT 'sales_manager', m, a, 'branch'
  FROM unnest(ARRAY['customers','leads','quotations','sales_orders']) m,
       unnest(ARRAY['view','create','edit','submit','cancel','export']) a;
INSERT INTO role_permissions (role_code, module, action, scope) VALUES
  ('sales_manager','sales_orders','approve','branch'),
  ('sales_manager','sales_orders','reject','branch'),
  ('sales_manager','masters','view','all');

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT 'sales_executive', m, a, 'own'
  FROM unnest(ARRAY['customers','leads','quotations','sales_orders']) m,
       unnest(ARRAY['view','create','edit','submit']) a;
INSERT INTO role_permissions (role_code, module, action, scope) VALUES
  ('sales_executive','masters','view','all');

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT r, m, 'view', 'all'
  FROM unnest(ARRAY['finance_manager','accountant']) r, unnest(ARRAY['customers','sales_orders','masters']) m;
INSERT INTO role_permissions (role_code, module, action, scope)
SELECT r, 'masters', a, 'all'
  FROM unnest(ARRAY['finance_manager','accountant']) r, unnest(ARRAY['create','edit']) a;

INSERT INTO channels (code, name, price_list) VALUES
  ('retail','Retail / Store','retail'),
  ('online','Online','retail'),
  ('corporate','Corporate','wholesale'),
  ('distributor','Distributor','wholesale'),
  ('dealer','Dealer','dealer'),
  ('franchise','Franchise','dealer');

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('sales_order','SO',6),
  ('quotation','QT',6),
  ('lead','LD',6),
  ('customer','CUS',6);
