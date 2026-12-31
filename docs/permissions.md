# TrendzOne ERP — Permission Matrix (Phases 1 & 2)

Generated from the seeded RBAC model (`role_permissions` table, 21 roles, 319 grants). Administrators can modify grants at runtime under **Administration → Roles**.

Scopes: `all` (all branches/records), `branch` (assigned branches), `own` (own records).

## Phase 2 Modules & Seeded Roles

| Role | Suppliers | BOMs | Fulfilment | Requisitions | RFQs | Purchase Orders | Receipts | Inspections | Supplier Returns | Supplier Invoices | Stock |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ceo`, `general_manager` | view, export, approve (`all`) | view, export, approve (`all`) | view, export (`all`) | view, export (`all`) | view, export (`all`) | view, export, approve, reject, cancel (`all`) | view, export (`all`) | view, export (`all`) | view, export, approve, reject (`all`) | view, export, approve, reject (`all`) | view, export, approve, reject (`all`) |
| `purchase_manager` | view, create, edit, approve, export (`branch`) | view (`branch`) | view, export (`branch`) | view, create, edit, cancel, export (`branch`) | view, create, edit, submit, cancel, export (`branch`) | view, create, edit, submit, approve, reject, cancel, export (`branch`) | view, export (`branch`) | view (`branch`) | view, create, approve, reject, cancel, export (`branch`) | view, create, edit, submit, export (`branch`) | view, export (`branch`) |
| `purchase_executive` | view, create, edit (`own`) | view (`own`) | view (`own`) | view, create, edit, cancel (`own`) | view, create, edit, submit, cancel (`own`) | view, create, edit, submit, cancel (`own`) | view (`own`) | — | view, create (`own`) | view, create, edit, submit (`own`) | view (`own`) |
| `warehouse_manager` | view (`branch`) | view (`branch`) | view, edit, export (`branch`) | view, create (`branch`) | — | view (`branch`) | view, create, submit, cancel, export (`branch`) | view (`branch`) | view, create, cancel (`branch`) | — | view, create, edit, approve, reject, cancel, export (`branch`) |
| `storekeeper` | view (`branch`) | view (`branch`) | view (`branch`) | — | — | view (`branch`) | view, create (`branch`) | view (`branch`) | view, create (`branch`) | — | view, create, edit (`branch`) |
| `quality_officer` | view (`branch`) | — | — | — | — | view (`branch`) | view (`branch`) | view, create, export (`branch`) | view, create (`branch`) | — | view (`branch`) |
| `production_manager` | — | view, create, edit, export (`all`) | view (`all`) | — | — | — | — | — | — | — | view (`all`) |
| `finance_manager` | view, export (`all`) | — | view (`all`) | — | — | view, export (`all`) | view (`all`) | — | — | view, create, edit, submit, approve, reject, export (`all`) | view, export (`all`) |
| `accountant` | view, export (`all`) | — | view (`all`) | — | — | view, export (`all`) | view (`all`) | — | — | view, create, edit, submit, export (`all`) | view, export (`all`) |
| `sales_manager` | — | — | view (`branch`) | — | — | — | — | — | — | — | — |
| `sales_executive` | — | — | view (`own`) | — | — | — | — | — | — | — | — |

## Segregation of Duties (Maker-Checker)
Enforced on **both** the server and database constraints (`CHECK` clauses):
- **Sales Orders**: approver ≠ creator, submitter, last reviser.
- **Suppliers**: approver ≠ creator.
- **BOMs**: approver ≠ creator.
- **Purchase Orders**: approver ≠ creator, submitter, last reviser; requires configured `approval_rules` limit.
- **Supplier Returns**: decider ≠ creator.
- **Supplier Invoices**: authorizer/rejector ≠ creator, submitter.
- **Stock Adjustments / Counts / Wastage / Opening**: approver ≠ creator.
