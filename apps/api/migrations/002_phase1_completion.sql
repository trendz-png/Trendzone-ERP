-- Phase 1 completion. Additive only: no existing column or row is removed.

-- Account recovery
CREATE TABLE password_reset_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens (user_id, created_at);

-- Only encrypted (compact JWE) authenticator secrets may be written from now on.
-- Existing values are encrypted by the data step that runs in this same transaction.
ALTER TABLE users ADD CONSTRAINT users_mfa_secret_encrypted
  CHECK (mfa_secret IS NULL OR mfa_secret LIKE '%.%.%.%.%') NOT VALID;

-- Staff details and administrable roles and branches
ALTER TABLE users ADD COLUMN employee_code text UNIQUE, ADD COLUMN designation text, ADD COLUMN phone text;
ALTER TABLE roles ADD COLUMN is_system boolean NOT NULL DEFAULT false;
UPDATE roles SET is_system = true;
ALTER TABLE channels ADD COLUMN is_active boolean NOT NULL DEFAULT true;
ALTER TABLE warehouses ADD COLUMN is_active boolean NOT NULL DEFAULT true;
ALTER TABLE tax_categories ADD COLUMN is_active boolean NOT NULL DEFAULT true;

-- Product master
CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  gstin text,
  contact_person text,
  phone text,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE products
  ADD COLUMN variant_group text,
  ADD COLUMN supplier_id uuid REFERENCES suppliers,
  ADD COLUMN supplier_sku text;

CREATE TABLE product_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL,
  storage_key text NOT NULL UNIQUE,
  uploaded_by uuid NOT NULL REFERENCES users,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);

CREATE TABLE product_price_history (
  id bigserial PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES products,
  changed_at timestamptz NOT NULL DEFAULT now(),
  retail_price numeric(14,2) NOT NULL,
  wholesale_price numeric(14,2) NOT NULL,
  dealer_price numeric(14,2) NOT NULL,
  tax_category_id uuid NOT NULL REFERENCES tax_categories
);
CREATE TRIGGER product_price_history_immutable BEFORE UPDATE OR DELETE ON product_price_history
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE FUNCTION keep_price_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.retail_price, OLD.wholesale_price, OLD.dealer_price, OLD.tax_category_id)
     IS DISTINCT FROM (NEW.retail_price, NEW.wholesale_price, NEW.dealer_price, NEW.tax_category_id) THEN
    INSERT INTO product_price_history (product_id, retail_price, wholesale_price, dealer_price, tax_category_id)
    VALUES (OLD.id, OLD.retail_price, OLD.wholesale_price, OLD.dealer_price, OLD.tax_category_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER products_price_history AFTER UPDATE ON products FOR EACH ROW EXECUTE FUNCTION keep_price_history();

-- CRM
CREATE TABLE customer_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers,
  name text NOT NULL,
  designation text,
  phone text,
  email text
);
CREATE TABLE customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers,
  kind text NOT NULL CHECK (kind IN ('billing','shipping')),
  label text NOT NULL,
  address text NOT NULL,
  gstin text
);
CREATE TABLE customer_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers,
  kind text NOT NULL CHECK (kind IN ('note','call','email','meeting','follow_up')),
  body text NOT NULL,
  due_on date,
  done_at timestamptz,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Quotation revisions
ALTER TABLE quotations ADD COLUMN revision int NOT NULL DEFAULT 1;
CREATE TABLE quotation_revisions (
  quotation_id uuid NOT NULL REFERENCES quotations,
  revision int NOT NULL,
  snapshot jsonb NOT NULL,
  saved_by uuid NOT NULL REFERENCES users,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quotation_id, revision)
);
CREATE TRIGGER quotation_revisions_immutable BEFORE UPDATE OR DELETE ON quotation_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Sales order revisions, multi-step approval, assignments, comments and fulfilment handoff
ALTER TABLE sales_orders
  ADD COLUMN revision int NOT NULL DEFAULT 1,
  ADD COLUMN revised_by uuid REFERENCES users,
  ADD COLUMN approval_steps jsonb,
  ADD COLUMN quotation_revision int;
UPDATE sales_orders o SET quotation_revision = q.revision FROM quotations q WHERE q.id = o.quotation_id;

CREATE TABLE order_revisions (
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  revision int NOT NULL,
  snapshot jsonb NOT NULL,
  saved_by uuid NOT NULL REFERENCES users,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sales_order_id, revision)
);
CREATE TRIGGER order_revisions_immutable BEFORE UPDATE OR DELETE ON order_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Optional extra approval steps. With no rows, one independent approval is required.
CREATE TABLE approval_steps (
  doc_type text NOT NULL,
  step_no int NOT NULL CHECK (step_no BETWEEN 1 AND 9),
  name text NOT NULL,
  role_code text REFERENCES roles,
  min_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_amount >= 0),
  min_discount_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (min_discount_pct BETWEEN 0 AND 100),
  requires_full_authority boolean NOT NULL DEFAULT true,
  PRIMARY KEY (doc_type, step_no)
);

CREATE TABLE order_approvals (
  id bigserial PRIMARY KEY,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  revision int NOT NULL,
  step_no int NOT NULL,
  step_name text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  remarks text,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sales_order_id, revision, step_no),
  UNIQUE (sales_order_id, revision, actor_id)
);
CREATE TRIGGER order_approvals_immutable BEFORE UPDATE OR DELETE ON order_approvals
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE order_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  user_id uuid NOT NULL REFERENCES users,
  duty text NOT NULL,
  assigned_by uuid NOT NULL REFERENCES users,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX order_assignments_active_key ON order_assignments (sales_order_id, user_id) WHERE removed_at IS NULL;

CREATE TABLE order_comments (
  id bigserial PRIMARY KEY,
  sales_order_id uuid NOT NULL REFERENCES sales_orders,
  author_id uuid NOT NULL REFERENCES users,
  body text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER order_comments_immutable BEFORE UPDATE OR DELETE ON order_comments
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- One record per approved order for the later stock availability check. No stock is reserved.
CREATE TABLE fulfilment_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_order_id uuid NOT NULL UNIQUE REFERENCES sales_orders,
  status text NOT NULL DEFAULT 'awaiting_availability_check' CHECK (status IN ('awaiting_availability_check','cancelled')),
  lines jsonb NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO fulfilment_handoffs (sales_order_id, lines, created_by, created_at)
SELECT o.id,
       (SELECT jsonb_agg(jsonb_build_object('lineId', l.id, 'productId', l.product_id, 'quantity', l.quantity::text) ORDER BY l.line_no)
          FROM sales_order_lines l WHERE l.sales_order_id = o.id),
       o.approved_by, coalesce(o.approved_at, now())
  FROM sales_orders o WHERE o.status = 'approved';

INSERT INTO role_permissions (role_code, module, action, scope) VALUES ('sales_manager','customers','delete','branch')
  ON CONFLICT DO NOTHING;
