-- Phase 6: Corporate CMS, Customer/Supplier/Dealer Portals, Support Tickets & Notifications.
-- Requirements: CMS-01, CMS-02, EXT-01, EXT-02, EXT-03, SVC-01, NTF-01.
-- Additive only: preserves all Phase 1–5 tables, permissions, accounts, and records.

-- CMS-01 & CMS-02: Pages, publishing workflow, revisions, media library & public catalogue flags
CREATE TABLE IF NOT EXISTS cms_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  page_type text NOT NULL DEFAULT 'page' CHECK (page_type IN ('home','banner','page','franchise','testimonial','promotion')),
  title text NOT NULL,
  summary text,
  body text NOT NULL DEFAULT '',
  seo_title text,
  seo_description text,
  display_order int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved','published','unpublished')),
  current_version int NOT NULL DEFAULT 1,
  published_version int,
  published_title text,
  published_body text,
  published_at timestamptz,
  created_by uuid NOT NULL REFERENCES users,
  submitted_by uuid REFERENCES users,
  reviewed_by uuid REFERENCES users,
  review_remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reviewed_by IS NULL OR reviewed_by <> created_by)
);

CREATE TABLE IF NOT EXISTS cms_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid NOT NULL REFERENCES cms_pages ON DELETE CASCADE,
  version int NOT NULL,
  title text NOT NULL,
  summary text,
  body text NOT NULL,
  seo_title text,
  seo_description text,
  status text NOT NULL,
  actor_id uuid NOT NULL REFERENCES users,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page_id, version)
);
CREATE TRIGGER cms_revisions_immutable BEFORE UPDATE OR DELETE ON cms_revisions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE IF NOT EXISTS cms_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  alt_text text,
  storage_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  is_public boolean NOT NULL DEFAULT false,
  uploaded_by uuid NOT NULL REFERENCES users,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

-- Explicitly approved public catalogue flags (internal costs/stock stay private)
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS public_description text;

-- EXT-01, EXT-02, EXT-03: External portal memberships (strict org isolation!)
CREATE TABLE IF NOT EXISTS portal_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  portal_type text NOT NULL CHECK (portal_type IN ('customer','supplier','dealer')),
  customer_id uuid REFERENCES customers,
  supplier_id uuid REFERENCES suppliers,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended','revoked')),
  invited_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (portal_type IN ('customer','dealer') AND customer_id IS NOT NULL AND supplier_id IS NULL) OR
    (portal_type = 'supplier' AND supplier_id IS NOT NULL AND customer_id IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_memberships_cust_key ON portal_memberships (user_id, portal_type, customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS portal_memberships_supp_key ON portal_memberships (user_id, portal_type, supplier_id) WHERE supplier_id IS NOT NULL;

-- SVC-01: Support tickets, warranty claims & private/public replies
CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  customer_id uuid REFERENCES customers,
  sales_order_id uuid REFERENCES sales_orders,
  sales_invoice_id uuid REFERENCES sales_invoices,
  product_id uuid REFERENCES products,
  affected_qty numeric(14,3) DEFAULT 1 CHECK (affected_qty IS NULL OR affected_qty > 0),
  category text NOT NULL CHECK (category IN ('complaint','warranty','return','replacement','billing','delivery','general')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  subject text NOT NULL,
  description text NOT NULL,
  warranty_eligible boolean,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','awaiting_customer','in_progress','resolved','closed','reopened')),
  assigned_to uuid REFERENCES users,
  created_by uuid NOT NULL REFERENCES users,
  resolved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_messages (
  id bigserial PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES support_tickets ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users,
  is_internal boolean NOT NULL DEFAULT false,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER support_messages_immutable BEFORE UPDATE OR DELETE ON support_messages
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- NTF-01: Notification delivery queue & logs (deduplicated per event/recipient/channel)
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL,
  recipient_user_id uuid NOT NULL REFERENCES users,
  channel text NOT NULL CHECK (channel IN ('in_app','email','whatsapp')),
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','captured_local','sent','failed','suppressed')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_key, recipient_user_id, channel)
);

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('support_ticket','TKT',6)
ON CONFLICT (doc_type) DO NOTHING;

-- Seed Phase 6 roles (if not already present) & permissions
INSERT INTO roles (code, name, is_privileged) VALUES
  ('cms_admin','CMS Administrator',false),
  ('cms_reviewer','CMS Reviewer',true),
  ('support_agent','Support Agent',false),
  ('portal_customer','Customer Portal User',false),
  ('portal_supplier','Supplier Portal User',false),
  ('portal_dealer','Dealer Portal User',false)
ON CONFLICT (code) DO NOTHING;

CREATE TEMP TABLE p6_grants (role_code text, module text, action text, scope text);
INSERT INTO p6_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['cms','portals','support','notifications_admin']) m,
       unnest(ARRAY['view','approve','reject','export']) a;

INSERT INTO p6_grants
SELECT 'cms_admin', 'cms', a, 'all' FROM unnest(ARRAY['view','create','edit','submit']) a;
INSERT INTO p6_grants
SELECT 'cms_reviewer', 'cms', a, 'all' FROM unnest(ARRAY['view','approve','reject','cancel']) a;
INSERT INTO p6_grants
SELECT 'support_agent', 'support', a, 'all' FROM unnest(ARRAY['view','create','edit','approve','export']) a;
INSERT INTO p6_grants
SELECT 'super_admin', m, a, 'all' FROM unnest(ARRAY['portals','notifications_admin']) m, unnest(ARRAY['view','create','edit','approve','cancel']) a;

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT role_code, module, action, scope FROM p6_grants
ON CONFLICT (role_code, module, action) DO NOTHING;
DROP TABLE p6_grants;
