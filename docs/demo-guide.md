# TrendzOne ERP — Client Demonstration, Training & Acceptance Guide

## 1. Local / Staging Access
- **Web App**: `http://localhost:3100` (staging proxy: `http://127.0.0.1:8080`)
- **API OpenAPI Docs**: `http://localhost:4100/api/docs`
- **Local Mail Catcher (staging)**: `http://127.0.0.1:8026`

## 2. Development Test Accounts (password: `Dev-only-Passw0rd!`)
| Email | Role | Primary Workflow |
| --- | --- | --- |
| `sales@test.local`, `sales2@test.local` | Sales Executive | Leads, quotations, sales orders, PO uploads |
| `manager@test.local` | Sales Manager | Order approvals, credit limits (branch scope) |
| `gm@test.local` | General Manager | Cross-department oversight & independent approvals |
| `accounts@test.local` | Accountant | Tax validation, billing, AR/AP, GL |
| `admin@test.local` | Super Admin | Users, roles, branches, numbering, portal access |
| `other@test.local` | Branch B Sales Manager | Cross-branch isolation verification |

## 3. Recommended End-to-End Demo Walkthrough
1. **Lead → Order → Approval**: Sign in as `sales`, create lead/customer, quote, convert to SO, attach PO PDF, submit; approve as `manager`.
2. **Purchasing & Inventory**: Approve supplier & BOM, run availability check on `/fulfilment`, raise PR → RFQ → split POs → approve → partial GRN (quarantine) → incoming QC → supplier return → 3-way invoice match (`/purchasing/invoices`).
3. **Manufacturing & Final QC**: Create work order from approved SO (`/production/work-orders`), approve independently, reserve/issue materials, complete stages, view Kanban (`/production/kanban`), run Final QC (`/production/qc`), route rework, reinspect, and release only accepted units to Finished Goods.
4. **Dispatch & Finance**: Pack & release split shipments (`/dispatch`), attach POD, issue tax invoices (`/finance/invoices`), collect partial + final receipts (`/finance/receipts`), and inspect balanced Trial Balance (`/finance`).
5. **HRMS & Payroll**: Onboard/hire employee (`/hr/recruitment`), record attendance & leave (`/hr/attendance`, `/hr/leave`), calculate/approve/finalize/settle payroll (`/hr/payroll`), verify private self-service payslip (`/hr/self-service`).
6. **CMS, Portals & Support**: Draft/review/approve/publish page (`/cms`), preview public site (`/site`), manage tickets (`/support`), and verify isolated portals (`/portal/customer`, `/portal/supplier`).

## 4. Client Acceptance Form (For Client Sign-Off Only)
- **Project**: TrendzOne ERP (Phases 1–6)
- **Accepted Scope**: _______________________________________________
- **Open Conditions / Deviations**: _________________________________
- **Client Authorized Signatory**: __________________ **Date**: ________
- **VGM Software Lead**: ___________________________ **Date**: ________
