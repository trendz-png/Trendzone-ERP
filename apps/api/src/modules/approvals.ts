/** Sales order approval rules: who may decide which step of which order. */
import Decimal from 'decimal.js';
import { config } from '../config';
import { allows, CurrentUser } from '../common/access';
import { Db, one, rows } from '../common/db';
import { effectiveDiscount } from './pricing';

export interface ApprovalStep {
  stepNo: number;
  name: string;
  roleCode: string | null;
  requiresFullAuthority: boolean;
}

export type ActionState = { allowed: boolean; reason?: string };

const SINGLE_STEP: ApprovalStep = { stepNo: 1, name: 'Approval', roleCode: null, requiresFullAuthority: true };

const orderDiscount = async (db: Db, orderId: string) =>
  effectiveDiscount(await rows(db, `SELECT list_price, unit_price, discount_pct FROM sales_order_lines WHERE sales_order_id = $1`, [orderId]));

/** Steps configured for orders of this value or discount. With none configured, one approval is required. */
export async function requiredSteps(db: Db, order: any): Promise<ApprovalStep[]> {
  const discount = await orderDiscount(db, order.id);
  const configured = await rows(db, `SELECT * FROM approval_steps WHERE doc_type = 'sales_order' ORDER BY step_no`);
  const applies = configured.filter((step) => {
    const byAmount = new Decimal(step.min_amount);
    const byDiscount = new Decimal(step.min_discount_pct);
    if (byAmount.isZero() && byDiscount.isZero()) return true;
    return (!byAmount.isZero() && new Decimal(order.total).gte(byAmount)) || (!byDiscount.isZero() && discount.gte(byDiscount));
  });
  return applies.length
    ? applies.map((s) => ({ stepNo: s.step_no, name: s.name, roleCode: s.role_code, requiresFullAuthority: s.requires_full_authority }))
    : [SINGLE_STEP];
}

export const decisions = (db: Db, order: any) =>
  rows(db,
    `SELECT a.step_no, a.step_name, a.decision, a.remarks, a.at, a.revision, a.actor_id, u.full_name AS actor
       FROM order_approvals a JOIN users u ON u.id = a.actor_id WHERE sales_order_id = $1 ORDER BY a.id`, [order.id]);

/** The next undecided step of the current revision, and whether approving it completes the approval. */
export async function currentStep(db: Db, order: any) {
  const steps: ApprovalStep[] = order.approval_steps ?? [SINGLE_STEP];
  const done = (await decisions(db, order)).filter((d) => d.revision === order.revision && d.decision === 'approved');
  const pending = steps.filter((step) => !done.some((d) => d.step_no === step.stepNo));
  return { step: pending[0] ?? steps[steps.length - 1], final: pending.length <= 1, total: steps.length, done };
}

async function authorityProblem(db: Db, user: CurrentUser, order: any): Promise<string | undefined> {
  const rules = await rows(db,
    `SELECT * FROM approval_rules WHERE doc_type = 'sales_order' AND is_active AND role_code = ANY($1)`, [user.roles]);
  if (!rules.length) return 'No approval limit is configured for your role';
  const discount = await orderDiscount(db, order.id);
  const fits = rules.some((rule) =>
    (rule.max_amount === null || new Decimal(order.total).lte(rule.max_amount)) && discount.lte(rule.max_discount_pct));
  return fits ? undefined : `Order value ${order.total} or discount ${discount.toFixed(2)}% is above your approval limit`;
}

async function creditProblem(db: Db, order: any): Promise<string | undefined> {
  const customer = await one(db, `SELECT credit_limit FROM customers WHERE id = $1`, [order.customer_id]);
  if (customer.credit_limit === null) return undefined;
  const open = await one(db,
    `SELECT coalesce(sum(total),0) AS total FROM sales_orders
      WHERE customer_id = $1 AND status = 'approved' AND financial_status = 'open' AND id <> $2`, [order.customer_id, order.id]);
  const exposure = new Decimal(open.total).plus(order.total);
  return exposure.gt(customer.credit_limit)
    ? `Credit limit exceeded: exposure ${exposure.toFixed(2)} against a limit of ${customer.credit_limit}` : undefined;
}

async function taxProblem(db: Db, orderId: string): Promise<string | undefined> {
  if (!config.requireValidatedTax) return undefined;
  const unvalidated = await one(db,
    `SELECT 1 FROM sales_order_lines l JOIN tax_categories t ON t.id = l.tax_category_id WHERE l.sales_order_id = $1 AND NOT t.validated`, [orderId]);
  return unvalidated ? 'A tax rate on this order has not been validated by the accountant' : undefined;
}

/** One source of truth for what may happen next, used by both the UI and the commands. */
export async function actionStates(db: Db, user: CurrentUser, order: any): Promise<Record<string, ActionState>> {
  const gate = (permission: 'edit' | 'submit' | 'approve' | 'reject' | 'cancel', statuses: string[]): ActionState => {
    if (!allows(user, 'sales_orders', permission, order)) return { allowed: false, reason: 'You do not have permission' };
    if (!statuses.includes(order.status)) return { allowed: false, reason: `Not available while the order is ${order.status}` };
    return { allowed: true };
  };
  const states = {
    edit: gate('edit', ['draft', 'submitted', 'rejected']),
    submit: gate('submit', ['draft']),
    approve: gate('approve', ['submitted']),
    reject: gate('reject', ['submitted']),
    cancel: gate('cancel', ['draft', 'submitted', 'approved', 'rejected']),
  };
  const block = (state: ActionState, reason: string | undefined) => {
    if (state.allowed && reason) Object.assign(state, { allowed: false, reason });
  };

  if (states.approve.allowed || states.reject.allowed) {
    const { step, final, done } = await currentStep(db, order);
    let reason: string | undefined;
    if (user.id === order.created_by || user.id === order.submitted_by) reason = 'You cannot approve or reject an order you created or submitted';
    else if (user.id === order.revised_by) reason = 'You cannot approve or reject terms you last revised';
    else if (done.some((d) => d.actor_id === user.id)) reason = 'You already approved an earlier step of this order';
    else if (step.roleCode && !user.roles.includes(step.roleCode)) reason = `"${step.name}" must be decided by the ${step.roleCode.replace(/_/g, ' ')} role`;
    else if (final || step.requiresFullAuthority) reason = await authorityProblem(db, user, order);
    block(states.approve, reason);
    block(states.reject, reason);
    if (final && states.approve.allowed) block(states.approve, await creditProblem(db, order));
  }
  if (states.approve.allowed) block(states.approve, await taxProblem(db, order.id));
  if (states.submit.allowed) block(states.submit, await taxProblem(db, order.id));
  return states;
}

/** Users who could decide the current step, for notifications. */
export async function approversFor(db: Db, order: any, exclude: string[]): Promise<string[]> {
  const { step } = await currentStep(db, order);
  const found = await rows(db,
    `SELECT DISTINCT u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN approval_rules a ON a.role_code = ur.role_code AND a.doc_type = 'sales_order' AND a.is_active
       JOIN role_permissions p ON p.role_code = ur.role_code AND p.module = 'sales_orders' AND p.action = 'approve'
      WHERE u.is_active AND u.id <> ALL($1::uuid[])
        AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = $3))
        AND (p.scope = 'all' OR EXISTS (SELECT 1 FROM user_branches b WHERE b.user_id = u.id AND b.branch_id = $2))`,
    [exclude, order.branch_id, step.roleCode]);
  return found.map((user) => user.id);
}
