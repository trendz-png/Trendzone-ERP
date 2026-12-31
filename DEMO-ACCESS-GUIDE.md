# TrendzOne ERP — Demo Access Guide & URL Directory

> **Passwords are never committed to source control.** Provision temporary demo passwords securely via **Administration → Users** or `npm run create-admin`.

## Application URL Directory

| Area | URL |
| --- | --- |
| Internal ERP Login & Dashboard | `http://localhost:3100` |
| API OpenAPI (Swagger) Docs | `http://localhost:4100/api/docs` |
| CRM & Sales | `/leads`, `/customers`, `/quotations`, `/orders`, `/approvals` |
| Availability & BOMs | `/fulfilment`, `/bom` |
| Purchasing & Quality | `/suppliers`, `/purchasing/requisitions`, `/purchasing/rfqs`, `/purchasing/orders`, `/purchasing/approvals`, `/purchasing/receipts`, `/purchasing/inspections`, `/purchasing/returns`, `/purchasing/invoices`, `/purchasing/reports` |
| Inventory & Ledger | `/inventory`, `/inventory/reorder`, `/inventory/transfers`, `/inventory/adjustments` |
| Manufacturing & Final QC | `/production`, `/production/work-orders`, `/production/kanban`, `/production/calendar`, `/production/machines`, `/production/qc`, `/production/checklists` |
| Dispatch & Finance | `/dispatch`, `/dispatch/returns`, `/finance`, `/finance/invoices`, `/finance/receipts`, `/finance/payables`, `/finance/accounting` |
| HRMS & Self-Service | `/hr`, `/hr/attendance`, `/hr/leave`, `/hr/payroll`, `/hr/recruitment`, `/hr/self-service` |
| CMS, Portals & Support | `/cms`, `/site`, `/support`, `/portals`, `/portal/customer`, `/portal/supplier` |
| Admin & Audit | `/products`, `/admin`, `/audit`, `/account` |

## Role Matrix Overview (26 Seeded Roles)

| Role | Primary Demo Scope |
| --- | --- |
| `super_admin` | Users, roles, branches, numbering, portal access (no sales data by design) |
| `ceo`, `general_manager` | Cross-department oversight & independent approvals |
| `sales_manager`, `sales_executive` | Leads, customers, quotations, sales orders, PO attachments |
| `purchase_manager`, `purchase_executive` | Suppliers, requisitions, RFQs, POs, invoices |
| `production_manager`, `production_worker` | BOMs, work orders, stages, Kanban, calendar, machines |
| `warehouse_manager`, `storekeeper` | GRNs, stock ledger, transfers, counts, reorder alerts |
| `quality_officer` | Incoming QC, product checklists, Final QC, rework, FG release |
| `dispatch_manager` | Packing, release gates, shipments, POD, returns |
| `finance_manager`, `accountant` | Tax validation, billing, AR/AP, double-entry journals, Trial Balance |
| `hr_manager` | Employees, attendance, leave, tasks, payroll, recruitment, performance |
| `cms_admin`, `cms_reviewer` | CMS drafting, independent review, publish/unpublish |
| `support_agent` | Support/warranty tickets & public/internal notes |
| `portal_customer`, `portal_supplier`, `portal_dealer` | Org-isolated external portal access only |

## Docker Desktop Prerequisite Notes (Windows 11 Pro)
- WSL default version: **2** (already installed).
- Hardware virtualization: currently **disabled** (`VirtualizationFirmwareEnabled = False`). Enable **Intel VT-x / AMD-V** in BIOS/UEFI, then install Docker Desktop from https://www.docker.com/products/docker-desktop/ with WSL 2 backend enabled.
- Once Docker is installed, run:
  ```powershell
  docker compose -f deploy/docker-compose.staging.yml --env-file .env.staging up -d --build
  ```
- Expected private staging URLs (not running yet): `http://127.0.0.1:8080` and Mailpit `http://127.0.0.1:8026`.
