-- Phase 5: HRMS, Attendance, Leave, Tasks/Timesheets, Payroll, Statutory Settings,
-- Performance, Recruitment & Employee Self-Service (HR-01..HR-09).
-- Additive only: preserves all Phase 1–4 tables, accounts, and records.

-- HR-01: Unified Employee record for office staff, production teams & factory workers
CREATE TABLE IF NOT EXISTS employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code text NOT NULL UNIQUE,
  user_id uuid UNIQUE REFERENCES users,
  full_name text NOT NULL,
  email text,
  phone text,
  emergency_contact text,
  date_of_joining date NOT NULL,
  date_of_exit date,
  branch_id uuid NOT NULL REFERENCES branches,
  department text NOT NULL,
  designation text NOT NULL,
  reporting_manager_id uuid REFERENCES employees,
  employment_status text NOT NULL DEFAULT 'active' CHECK (employment_status IN ('onboarding','active','notice','offboarded','suspended')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reporting_manager_id IS NULL OR reporting_manager_id <> id)
);
CREATE INDEX IF NOT EXISTS employees_branch_idx ON employees (branch_id, employment_status);

CREATE TABLE IF NOT EXISTS employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  doc_type text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes int NOT NULL CHECK (size_bytes > 0),
  uploaded_by uuid NOT NULL REFERENCES users,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER employee_documents_immutable BEFORE UPDATE OR DELETE ON employee_documents
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE IF NOT EXISTS employee_profile_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  field_name text NOT NULL,
  old_value text,
  new_value text NOT NULL,
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

CREATE TABLE IF NOT EXISTS employee_history (
  id bigserial PRIMARY KEY,
  employee_id uuid NOT NULL REFERENCES employees,
  event_type text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  actor_id uuid NOT NULL REFERENCES users,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER employee_history_immutable BEFORE UPDATE OR DELETE ON employee_history
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- HR-02: Shifts, Attendance, Corrections, Overtime & Biometric Import Events
CREATE TABLE IF NOT EXISTS shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  start_time text NOT NULL,
  end_time text NOT NULL,
  is_overnight boolean NOT NULL DEFAULT false,
  break_minutes int NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  paid_minutes int NOT NULL DEFAULT 480 CHECK (paid_minutes > 0),
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  attendance_date date NOT NULL,
  shift_id uuid REFERENCES shifts,
  check_in timestamptz,
  check_out timestamptz,
  worked_minutes int NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  overtime_minutes int NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  overtime_approved boolean NOT NULL DEFAULT false,
  overtime_approved_by uuid REFERENCES users,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present','absent','half_day','paid_leave','unpaid_leave','holiday','correction_pending')),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','self_service','biometric','leave')),
  correction_reason text,
  corrected_by uuid REFERENCES users,
  approved_by uuid REFERENCES users,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, attendance_date)
);

CREATE TABLE IF NOT EXISTS biometric_events (
  id bigserial PRIMARY KEY,
  device_id text NOT NULL,
  external_event_id text NOT NULL,
  employee_code text NOT NULL,
  punched_at timestamptz NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','duplicate','rejected')),
  error_message text,
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_id, external_event_id)
);

-- HR-03: Leave Types, Balances & Requests (atomic reservations & deductions)
CREATE TABLE IF NOT EXISTS leave_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  is_paid boolean NOT NULL DEFAULT true,
  annual_entitlement numeric(6,2) NOT NULL DEFAULT 0 CHECK (annual_entitlement >= 0),
  allow_half_day boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  leave_type_id uuid NOT NULL REFERENCES leave_types,
  year int NOT NULL,
  opening numeric(6,2) NOT NULL DEFAULT 0,
  accrued numeric(6,2) NOT NULL DEFAULT 0,
  used numeric(6,2) NOT NULL DEFAULT 0 CHECK (used >= 0),
  pending numeric(6,2) NOT NULL DEFAULT 0 CHECK (pending >= 0),
  UNIQUE (employee_id, leave_type_id, year)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  leave_type_id uuid NOT NULL REFERENCES leave_types,
  from_date date NOT NULL,
  to_date date NOT NULL,
  days numeric(6,2) NOT NULL CHECK (days > 0),
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
);

-- HR-04: Tasks & Timesheets (linked to Phase 3 WOs without reposting stock/cost)
CREATE TABLE IF NOT EXISTS hr_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  work_order_id uuid REFERENCES work_orders,
  title text NOT NULL,
  target_qty numeric(14,3) NOT NULL DEFAULT 0,
  actual_qty numeric(14,3) NOT NULL DEFAULT 0,
  planned_hours numeric(8,2) NOT NULL DEFAULT 0,
  actual_hours numeric(8,2) NOT NULL DEFAULT 0,
  due_date date,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','in_progress','submitted','approved','returned')),
  supervisor_id uuid REFERENCES users,
  comments text,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- HR-05 & HR-06: Salary Structures, Statutory Rules (pending validation), Payroll Runs & Payslips
CREATE TABLE IF NOT EXISTS statutory_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  rule_type text NOT NULL CHECK (rule_type IN ('pf','esi','professional_tax','tds','custom')),
  employee_rate numeric(6,3) NOT NULL DEFAULT 0 CHECK (employee_rate >= 0),
  employer_rate numeric(6,3) NOT NULL DEFAULT 0 CHECK (employer_rate >= 0),
  ceiling_amount numeric(14,2),
  effective_from date,
  is_validated boolean NOT NULL DEFAULT false,
  validated_by uuid REFERENCES users,
  validated_at timestamptz,
  notes text,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS salary_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  effective_from date NOT NULL,
  fixed_monthly numeric(14,2) NOT NULL CHECK (fixed_monthly >= 0),
  overtime_hourly_rate numeric(10,2) NOT NULL DEFAULT 0 CHECK (overtime_hourly_rate >= 0),
  test_deduction numeric(14,2) NOT NULL DEFAULT 0 CHECK (test_deduction >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  period_year int NOT NULL,
  period_month int NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  branch_id uuid NOT NULL REFERENCES branches,
  total_shifts int NOT NULL DEFAULT 26 CHECK (total_shifts > 0),
  total_gross numeric(16,2) NOT NULL DEFAULT 0,
  total_deductions numeric(16,2) NOT NULL DEFAULT 0,
  total_net numeric(16,2) NOT NULL DEFAULT 0,
  paid_amount numeric(16,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','calculated','reviewed','approved','finalized','paid','cancelled')),
  journal_accrual_id uuid REFERENCES journal_entries,
  journal_payment_id uuid REFERENCES journal_entries,
  payment_ref text,
  payment_mode text,
  payment_date date,
  created_by uuid NOT NULL REFERENCES users,
  approved_by uuid REFERENCES users,
  approved_at timestamptz,
  finalized_at timestamptz,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> created_by)
);

CREATE TABLE IF NOT EXISTS payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  payroll_run_id uuid NOT NULL REFERENCES payroll_runs,
  employee_id uuid NOT NULL REFERENCES employees,
  paid_shifts numeric(6,2) NOT NULL,
  fixed_earnings numeric(14,2) NOT NULL,
  overtime_hours numeric(8,2) NOT NULL DEFAULT 0,
  overtime_amount numeric(14,2) NOT NULL DEFAULT 0,
  incentive_amount numeric(14,2) NOT NULL DEFAULT 0,
  gross_pay numeric(14,2) NOT NULL,
  deductions_total numeric(14,2) NOT NULL DEFAULT 0,
  net_pay numeric(14,2) NOT NULL,
  is_published boolean NOT NULL DEFAULT false,
  breakdown jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payroll_run_id, employee_id)
);

-- Add Salary Payable & Salaries Expense accounts if missing (reuse Phase 4 chart of accounts)
INSERT INTO accounts (code, name, account_type, is_system) VALUES
  ('2300','Salaries Payable','liability',true),
  ('5400','Salaries & Wages Expense','expense',true)
ON CONFLICT (code) DO NOTHING;

-- HR-07: Performance Reviews
CREATE TABLE IF NOT EXISTS performance_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees,
  cycle_name text NOT NULL,
  kpi_summary text,
  target_value numeric(14,2),
  achieved_value numeric(14,2),
  self_assessment text,
  supervisor_rating numeric(4,2),
  supervisor_comments text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','self_submitted','reviewed','closed')),
  reviewer_id uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- HR-08: Recruitment & Candidate-to-Employee Conversion (idempotent)
CREATE TABLE IF NOT EXISTS job_vacancies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  department text NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches,
  openings int NOT NULL DEFAULT 1 CHECK (openings > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','on_hold')),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vacancy_id uuid NOT NULL REFERENCES job_vacancies,
  full_name text NOT NULL,
  email text,
  phone text,
  cv_storage_key text,
  cv_filename text,
  interview_date timestamptz,
  interview_feedback text,
  offer_amount numeric(14,2),
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','interviewed','offered','accepted','rejected','hired')),
  employee_id uuid UNIQUE REFERENCES employees,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO numbering_rules (doc_type, prefix, padding) VALUES
  ('employee','EMP',5),
  ('payroll_run','PAYR',5),
  ('payslip','PS',6),
  ('vacancy','JOB',5)
ON CONFLICT (doc_type) DO NOTHING;

-- Seed HR permissions (strict privacy separation!)
CREATE TEMP TABLE p5_grants (role_code text, module text, action text, scope text);
INSERT INTO p5_grants
SELECT r, m, a, 'all'
  FROM unnest(ARRAY['ceo','general_manager']) r,
       unnest(ARRAY['hr_employees','hr_attendance','hr_leave','hr_tasks','hr_payroll','hr_statutory','hr_performance','hr_recruitment']) m,
       unnest(ARRAY['view','export','approve','reject','cancel']) a;

INSERT INTO p5_grants
SELECT 'hr_manager', m, a, 'all'
  FROM unnest(ARRAY['hr_employees','hr_attendance','hr_leave','hr_tasks','hr_payroll','hr_statutory','hr_performance','hr_recruitment']) m,
       unnest(ARRAY['view','create','edit','submit','approve','reject','cancel','export']) a;

-- Finance sees ONLY payroll settlement/accounting summary, NOT private employee documents
INSERT INTO p5_grants VALUES
  ('finance_manager','hr_payroll','view','all'),
  ('finance_manager','hr_payroll','approve','all'),
  ('finance_manager','hr_payroll','export','all');

INSERT INTO role_permissions (role_code, module, action, scope)
SELECT role_code, module, action, scope FROM p5_grants
ON CONFLICT (role_code, module, action) DO NOTHING;
DROP TABLE p5_grants;
