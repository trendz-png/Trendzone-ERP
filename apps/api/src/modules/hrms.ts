/** Phase 5: HR-01..HR-09 — Employees, Attendance, Leave, Tasks, Payroll, Statutory, Performance, Recruitment & Self-Service. */
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers,
  NotFoundException, Param, ParseUUIDPipe, Post, Query, StreamableFile,
} from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import Decimal from 'decimal.js';
import { Can, CurrentUser, SelfService, User } from '../common/access';
import { audit } from '../common/audit';
import { Db, insert, one, pool, rows, tx, update } from '../common/db';
import { tablePdf, tableXlsx, TableReport, XLSX_TYPE } from '../common/exports';
import { nextNumber } from '../common/numbering';
import { Money, NonNegativeQuantity, Quantity, Text } from '../common/validation';
import { notifyUsers, once } from '../common/workflow';

const D = (v: Decimal.Value) => new Decimal(v);

async function postHrJournal(
  db: Db, user: CurrentUser, referenceType: string, referenceId: string, memo: string,
  lines: { accountCode: string; debit?: string; credit?: string; branchId?: string }[],
) {
  let dr = D(0); let cr = D(0);
  const resolved = [];
  for (const [i, l] of lines.entries()) {
    const d = D(l.debit ?? 0); const c = D(l.credit ?? 0);
    if (d.lte(0) && c.lte(0)) continue;
    const acc = await one(db, `SELECT id FROM accounts WHERE code = $1`, [l.accountCode]);
    if (!acc) throw new BadRequestException(`Account ${l.accountCode} missing`);
    dr = dr.plus(d); cr = cr.plus(c);
    resolved.push({ line_no: i + 1, account_id: acc.id, debit: d.toFixed(2), credit: c.toFixed(2), branch_id: l.branchId ?? null, description: memo });
  }
  if (!dr.equals(cr) || dr.lte(0)) throw new BadRequestException('Unbalanced HR journal');
  const je = await insert(db, 'journal_entries', {
    number: await nextNumber(db, 'journal_entry'), entry_date: new Date().toISOString().slice(0, 10),
    reference_type: referenceType, reference_id: referenceId, memo, total_debit: dr.toFixed(2), total_credit: cr.toFixed(2), created_by: user.id,
  });
  for (const l of resolved) await insert(db, 'journal_lines', { ...l, journal_entry_id: je.id });
  return je;
}

class CreateEmployeeDto {
  @Text(150) fullName: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @Text(150) email?: string;
  @IsOptional() @Text(40) phone?: string;
  @IsOptional() @Text(150) emergencyContact?: string;
  @IsDateString() dateOfJoining: string;
  @IsUUID() branchId: string;
  @Text(80) department: string;
  @Text(80) designation: string;
  @IsOptional() @IsUUID() reportingManagerId?: string;
}
class ProfileReqDto {
  @Text(60) fieldName: string;
  @Text(300) newValue: string;
  @IsOptional() @Text(300) reason?: string;
}
class ShiftDto {
  @Text(30) code: string;
  @Text(80) name: string;
  @Text(10) startTime: string;
  @Text(10) endTime: string;
  @IsOptional() @IsBoolean() isOvernight?: boolean;
  @IsOptional() @IsInt() @Min(0) breakMinutes?: number;
  @IsInt() @Min(1) paidMinutes: number;
}
class AttendanceDto {
  @IsUUID() employeeId: string;
  @IsDateString() attendanceDate: string;
  @IsOptional() @IsUUID() shiftId?: string;
  @IsIn(['present', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'holiday']) status: string;
  @IsOptional() @IsInt() @Min(0) workedMinutes?: number;
  @IsOptional() @IsInt() @Min(0) overtimeMinutes?: number;
  @IsOptional() @IsBoolean() overtimeApproved?: boolean;
  @IsOptional() @Text(300) correctionReason?: string;
}
class LeaveTypeDto {
  @Text(30) code: string;
  @Text(80) name: string;
  @IsBoolean() isPaid: boolean;
  @NonNegativeQuantity() annualEntitlement: string;
}
class LeaveBalanceDto {
  @IsUUID() employeeId: string;
  @IsUUID() leaveTypeId: string;
  @IsInt() year: number;
  @NonNegativeQuantity() opening: string;
}
class LeaveApplyDto {
  @IsUUID() employeeId: string;
  @IsUUID() leaveTypeId: string;
  @IsDateString() fromDate: string;
  @IsDateString() toDate: string;
  @Quantity() days: string;
  @IsOptional() @Text(300) reason?: string;
}
class TaskDto {
  @IsUUID() employeeId: string;
  @IsOptional() @IsUUID() workOrderId?: string;
  @Text(150) title: string;
  @IsOptional() @NonNegativeQuantity() targetQty?: string;
  @IsOptional() @NonNegativeQuantity() actualQty?: string;
  @IsOptional() @NonNegativeQuantity() plannedHours?: string;
  @IsOptional() @NonNegativeQuantity() actualHours?: string;
  @IsOptional() @IsDateString() dueDate?: string;
}
class SalaryAssignDto {
  @IsUUID() employeeId: string;
  @IsDateString() effectiveFrom: string;
  @Money() fixedMonthly: string;
  @Money() overtimeHourlyRate: string;
  @IsOptional() @Money() testDeduction?: string;
}
class CreatePayrollRunDto {
  @IsInt() @Min(2020) @Max(2100) periodYear: number;
  @IsInt() @Min(1) @Max(12) periodMonth: number;
  @IsUUID() branchId: string;
  @IsInt() @Min(1) @Max(31) totalShifts: number;
}
class CalculatePayrollDto {
  @IsOptional() @Money() incentiveTotal?: string;
  @IsOptional() @IsUUID() employeeId?: string;
}
class SettlePayrollDto {
  @IsIn(['bank_transfer', 'upi', 'cheque', 'cash']) paymentMode: string;
  @IsOptional() @Text(100) paymentRef?: string;
}
class PerformanceDto {
  @IsUUID() employeeId: string;
  @Text(80) cycleName: string;
  @IsOptional() @Text(300) kpiSummary?: string;
  @IsOptional() @Text(500) selfAssessment?: string;
}
class VacancyDto {
  @Text(120) title: string;
  @Text(80) department: string;
  @IsUUID() branchId: string;
  @IsInt() @Min(1) openings: number;
}
class CandidateDto {
  @IsUUID() vacancyId: string;
  @Text(150) fullName: string;
  @IsOptional() @Text(150) email?: string;
  @IsOptional() @Text(40) phone?: string;
  @IsOptional() @Text(500) interviewFeedback?: string;
  @IsOptional() @Money() offerAmount?: string;
}

@Controller('hr/employees')
export class EmployeesController {
  @Can('hr_employees', 'view')
  @Get()
  list() {
    return rows(pool,
      `SELECT e.*, b.name AS branch_name FROM employees e JOIN branches b ON b.id = e.branch_id ORDER BY e.employee_code`);
  }

  @Can('hr_employees', 'view')
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const e = await one(pool, `SELECT * FROM employees WHERE id = $1`, [id]);
    if (!e) throw new NotFoundException('Employee not found');
    const history = await rows(pool, `SELECT * FROM employee_history WHERE employee_id = $1 ORDER BY id DESC LIMIT 50`, [id]);
    const requests = await rows(pool, `SELECT * FROM employee_profile_requests WHERE employee_id = $1 ORDER BY created_at DESC`, [id]);
    return { ...e, history, requests };
  }

  @Can('hr_employees', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: CreateEmployeeDto) {
    return tx(async (db) => {
      const code = await nextNumber(db, 'employee');
      const emp = await insert(db, 'employees', {
        employee_code: code, user_id: body.userId ?? null, full_name: body.fullName,
        email: body.email ?? null, phone: body.phone ?? null, emergency_contact: body.emergencyContact ?? null,
        date_of_joining: body.dateOfJoining, branch_id: body.branchId, department: body.department,
        designation: body.designation, reporting_manager_id: body.reportingManagerId ?? null, created_by: user.id,
      });
      await insert(db, 'employee_history', { employee_id: emp.id, event_type: 'created', details: JSON.stringify({ code }), actor_id: user.id });
      await audit(db, user, 'hr.employee.create', 'employees', emp.id, 'success', code);
      return emp;
    });
  }

  @Can('hr_employees', 'edit')
  @Post(':id/profile-requests')
  requestProfileChange(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ProfileReqDto) {
    return insert(pool, 'employee_profile_requests', {
      employee_id: id, field_name: body.fieldName, new_value: body.newValue, reason: body.reason ?? null, requested_by: user.id,
    });
  }

  @Can('hr_employees', 'approve')
  @Post('profile-requests/:reqId/approve')
  approveProfileChange(@User() user: CurrentUser, @Param('reqId', ParseUUIDPipe) reqId: string) {
    return tx(async (db) => {
      const req = await one(db, `SELECT * FROM employee_profile_requests WHERE id = $1 FOR UPDATE`, [reqId]);
      if (!req || req.status !== 'pending') throw new ConflictException('Request not pending');
      if (req.requested_by === user.id) throw new ForbiddenException('Cannot approve your own request');
      const allowed: Record<string, string> = { phone: 'phone', email: 'email', emergency_contact: 'emergency_contact', department: 'department', designation: 'designation' };
      const col = allowed[req.field_name];
      if (col) await db.query(`UPDATE employees SET ${col} = $2 WHERE id = $1`, [req.employee_id, req.new_value]);
      await update(db, 'employee_profile_requests', reqId, { status: 'approved', decided_by: user.id, decided_at: new Date() });
      await insert(db, 'employee_history', { employee_id: req.employee_id, event_type: 'profile_updated', details: JSON.stringify({ field: req.field_name }), actor_id: user.id });
      return { ok: true };
    });
  }

  @Can('hr_employees', 'approve')
  @Post(':id/offboard')
  offboard(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const emp = await one(db, `SELECT * FROM employees WHERE id = $1 FOR UPDATE`, [id]);
      if (!emp) throw new NotFoundException('Employee not found');
      await update(db, 'employees', id, { employment_status: 'offboarded', date_of_exit: new Date().toISOString().slice(0, 10) });
      if (emp.user_id) {
        await db.query(`UPDATE users SET is_active = false WHERE id = $1`, [emp.user_id]);
        await db.query(`DELETE FROM sessions WHERE user_id = $1`, [emp.user_id]);
      }
      await insert(db, 'employee_history', { employee_id: id, event_type: 'offboarded', details: JSON.stringify({ sessionRevoked: !!emp.user_id }), actor_id: user.id });
      await audit(db, user, 'hr.employee.offboard', 'employees', id, 'success', emp.employee_code);
      return { ok: true };
    });
  }
}

@Controller('hr/attendance')
export class AttendanceController {
  @Can('hr_attendance', 'view')
  @Get('shifts')
  shifts() {
    return rows(pool, `SELECT * FROM shifts ORDER BY code`);
  }

  @Can('hr_attendance', 'create')
  @Post('shifts')
  createShift(@Body() body: ShiftDto) {
    return insert(pool, 'shifts', {
      code: body.code, name: body.name, start_time: body.startTime, end_time: body.endTime,
      is_overnight: !!body.isOvernight, break_minutes: body.breakMinutes ?? 0, paid_minutes: body.paidMinutes,
    });
  }

  @Can('hr_attendance', 'view')
  @Get()
  list(@Query('employeeId') employeeId?: string) {
    return rows(pool,
      `SELECT a.*, e.employee_code, e.full_name FROM attendance_records a JOIN employees e ON e.id = a.employee_id
        WHERE ($1::uuid IS NULL OR a.employee_id = $1) ORDER BY a.attendance_date DESC LIMIT 200`, [employeeId || null]);
  }

  @Can('hr_attendance', 'create')
  @Post()
  record(@User() user: CurrentUser, @Body() body: AttendanceDto) {
    return tx(async (db) => {
      const existing = await one(db, `SELECT id FROM attendance_records WHERE employee_id = $1 AND attendance_date = $2`, [body.employeeId, body.attendanceDate]);
      if (existing) {
        return update(db, 'attendance_records', existing.id, {
          status: body.status, worked_minutes: body.workedMinutes ?? 0, overtime_minutes: body.overtimeMinutes ?? 0,
          overtime_approved: !!body.overtimeApproved, overtime_approved_by: body.overtimeApproved ? user.id : null,
          correction_reason: body.correctionReason ?? null, corrected_by: user.id, approved_by: body.correctionReason ? user.id : null,
        });
      }
      return insert(db, 'attendance_records', {
        employee_id: body.employeeId, attendance_date: body.attendanceDate, shift_id: body.shiftId ?? null,
        status: body.status, worked_minutes: body.workedMinutes ?? 0, overtime_minutes: body.overtimeMinutes ?? 0,
        overtime_approved: !!body.overtimeApproved, overtime_approved_by: body.overtimeApproved ? user.id : null,
      });
    });
  }
}

@Controller('hr/leave')
export class LeaveController {
  @Can('hr_leave', 'view')
  @Get('types')
  types() {
    return rows(pool, `SELECT * FROM leave_types ORDER BY code`);
  }

  @Can('hr_leave', 'create')
  @Post('types')
  createType(@Body() body: LeaveTypeDto) {
    return insert(pool, 'leave_types', {
      code: body.code, name: body.name, is_paid: body.isPaid, annual_entitlement: body.annualEntitlement,
    });
  }

  @Can('hr_leave', 'create')
  @Post('balances')
  setBalance(@Body() body: LeaveBalanceDto) {
    return one(pool,
      `INSERT INTO leave_balances (employee_id, leave_type_id, year, opening) VALUES ($1,$2,$3,$4)
       ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET opening = $4 RETURNING *`,
      [body.employeeId, body.leaveTypeId, body.year, body.opening]);
  }

  @Can('hr_leave', 'view')
  @Get('balances')
  balances(@Query('employeeId') employeeId?: string) {
    return rows(pool,
      `SELECT b.*, lt.name AS leave_type_name, lt.is_paid, (b.opening + b.accrued - b.used - b.pending) AS available
         FROM leave_balances b JOIN leave_types lt ON lt.id = b.leave_type_id
        WHERE ($1::uuid IS NULL OR b.employee_id = $1) ORDER BY b.year DESC`, [employeeId || null]);
  }

  @Can('hr_leave', 'view')
  @Get('requests')
  requests() {
    return rows(pool,
      `SELECT r.*, e.employee_code, e.full_name, lt.name AS leave_type_name
         FROM leave_requests r JOIN employees e ON e.id = r.employee_id JOIN leave_types lt ON lt.id = r.leave_type_id
        ORDER BY r.created_at DESC LIMIT 200`);
  }

  @Can('hr_leave', 'create')
  @Post('requests')
  apply(@User() user: CurrentUser, @Body() body: LeaveApplyDto) {
    return tx(async (db) => {
      const year = Number(body.fromDate.slice(0, 4));
      const bal = await one(db, `SELECT * FROM leave_balances WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3 FOR UPDATE`, [body.employeeId, body.leaveTypeId, year]);
      if (!bal) throw new BadRequestException('No leave balance configured for this employee and year');
      const avail = D(bal.opening).plus(bal.accrued).minus(bal.used).minus(bal.pending);
      if (D(body.days).gt(avail)) throw new BadRequestException(`Insufficient leave balance (${avail.toFixed(2)} available)`);
      await db.query(`UPDATE leave_balances SET pending = pending + $2 WHERE id = $1`, [bal.id, body.days]);
      return insert(db, 'leave_requests', {
        employee_id: body.employeeId, leave_type_id: body.leaveTypeId, from_date: body.fromDate, to_date: body.toDate,
        days: body.days, reason: body.reason ?? null, requested_by: user.id,
      });
    });
  }

  @Can('hr_leave', 'approve')
  @Post('requests/:id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const r = await one(db, `SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE`, [id]);
      if (!r) throw new NotFoundException('Leave request not found');
      if (r.status === 'approved') return { ok: true, idempotent: true };
      if (r.status !== 'pending') throw new ConflictException('Request cannot be approved');
      if (r.requested_by === user.id) throw new ForbiddenException('Cannot approve your own leave request');
      const year = Number(String(r.from_date).slice(0, 4));
      await db.query(`UPDATE leave_balances SET pending = greatest(0, pending - $4), used = used + $4 WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3`,
        [r.employee_id, r.leave_type_id, year, r.days]);
      await update(db, 'leave_requests', id, { status: 'approved', decided_by: user.id, decided_at: new Date() });
      const lt = await one(db, `SELECT is_paid FROM leave_types WHERE id = $1`, [r.leave_type_id]);
      await db.query(
        `INSERT INTO attendance_records (employee_id, attendance_date, status, source) VALUES ($1,$2,$3,'leave')
         ON CONFLICT (employee_id, attendance_date) DO UPDATE SET status = $3, source = 'leave'`,
        [r.employee_id, r.from_date, lt.is_paid ? 'paid_leave' : 'unpaid_leave'],
      );
      return { ok: true };
    });
  }
}

@Controller('hr/tasks')
export class TasksController {
  @Can('hr_tasks', 'view')
  @Get()
  list() {
    return rows(pool,
      `SELECT t.*, e.employee_code, e.full_name, wo.number AS work_order_number,
              CASE WHEN t.target_qty > 0 THEN round((t.actual_qty / t.target_qty) * 100, 1) ELSE 0 END AS attainment_pct
         FROM hr_tasks t JOIN employees e ON e.id = t.employee_id LEFT JOIN work_orders wo ON wo.id = t.work_order_id
        ORDER BY t.created_at DESC LIMIT 200`);
  }

  @Can('hr_tasks', 'create')
  @Post()
  create(@User() user: CurrentUser, @Body() body: TaskDto) {
    return insert(pool, 'hr_tasks', {
      employee_id: body.employeeId, work_order_id: body.workOrderId ?? null, title: body.title,
      target_qty: body.targetQty ?? '0', actual_qty: body.actualQty ?? '0', planned_hours: body.plannedHours ?? '0',
      actual_hours: body.actualHours ?? '0', due_date: body.dueDate ?? null, created_by: user.id,
    });
  }

  @Can('hr_tasks', 'approve')
  @Post(':id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return update(pool, 'hr_tasks', id, { status: 'approved', supervisor_id: user.id });
  }
}

@Controller('hr/payroll')
export class PayrollController {
  @Can('hr_statutory', 'view')
  @Get('statutory')
  statutory() {
    return rows(pool, `SELECT * FROM statutory_rules ORDER BY code`);
  }

  @Can('hr_payroll', 'create')
  @Post('salary-assignments')
  assignSalary(@User() user: CurrentUser, @Body() body: SalaryAssignDto) {
    return insert(pool, 'salary_assignments', {
      employee_id: body.employeeId, effective_from: body.effectiveFrom, fixed_monthly: body.fixedMonthly,
      overtime_hourly_rate: body.overtimeHourlyRate, test_deduction: body.testDeduction ?? '0', created_by: user.id,
    });
  }

  @Can('hr_payroll', 'view')
  @Get('runs')
  runs() {
    return rows(pool, `SELECT * FROM payroll_runs ORDER BY created_at DESC LIMIT 100`);
  }

  @Can('hr_payroll', 'view')
  @Get('runs/:id')
  async runDetail(@Param('id', ParseUUIDPipe) id: string) {
    const run = await one(pool, `SELECT * FROM payroll_runs WHERE id = $1`, [id]);
    if (!run) throw new NotFoundException('Payroll run not found');
    const slips = await rows(pool,
      `SELECT p.*, e.employee_code, e.full_name FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.payroll_run_id = $1 ORDER BY e.employee_code`, [id]);
    return { ...run, payslips: slips };
  }

  @Can('hr_payroll', 'create')
  @Post('runs')
  createRun(@User() user: CurrentUser, @Body() body: CreatePayrollRunDto) {
    return tx(async (db) => insert(db, 'payroll_runs', {
      number: await nextNumber(db, 'payroll_run'), period_year: body.periodYear, period_month: body.periodMonth,
      branch_id: body.branchId, total_shifts: body.totalShifts, created_by: user.id,
    }));
  }

  @Can('hr_payroll', 'edit')
  @Post('runs/:id/calculate')
  calculate(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: CalculatePayrollDto) {
    return tx(async (db) => {
      const run = await one(db, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [id]);
      if (!run || ['finalized', 'paid', 'cancelled'].includes(run.status)) throw new ConflictException('Run cannot be recalculated');
      await db.query(`DELETE FROM payslips WHERE payroll_run_id = $1`, [id]);
      const emps = await rows(db, `SELECT * FROM employees WHERE branch_id = $1 AND employment_status IN ('active','notice') AND ($2::uuid IS NULL OR id = $2)`, [run.branch_id, body.employeeId ?? null]);
      let totGross = D(0); let totDed = D(0); let totNet = D(0);

      for (const emp of emps) {
        const sal = await one(db, `SELECT * FROM salary_assignments WHERE employee_id = $1 AND is_active ORDER BY effective_from DESC LIMIT 1`, [emp.id]);
        if (!sal) continue;
        const att = await one(db,
          `SELECT count(*) FILTER (WHERE status IN ('present','paid_leave','holiday'))::numeric AS paid_shifts,
                  coalesce(sum(overtime_minutes) FILTER (WHERE overtime_approved),0)::numeric AS ot_mins
             FROM attendance_records WHERE employee_id = $1 AND extract(year FROM attendance_date) = $2 AND extract(month FROM attendance_date) = $3`,
          [emp.id, run.period_year, run.period_month]);
        const paidShifts = D(att.paid_shifts);
        const fixedEarnings = D(sal.fixed_monthly).times(Decimal.min(paidShifts, run.total_shifts)).div(run.total_shifts).toDecimalPlaces(2);
        const otHours = D(att.ot_mins).div(60).toDecimalPlaces(2);
        const otAmount = otHours.times(sal.overtime_hourly_rate).toDecimalPlaces(2);
        const incentive = D(body.incentiveTotal ?? 0).toDecimalPlaces(2);
        const gross = fixedEarnings.plus(otAmount).plus(incentive);
        const deduction = D(sal.test_deduction).toDecimalPlaces(2);
        const net = Decimal.max(0, gross.minus(deduction));

        await insert(db, 'payslips', {
          number: await nextNumber(db, 'payslip'), payroll_run_id: id, employee_id: emp.id,
          paid_shifts: paidShifts.toFixed(2), fixed_earnings: fixedEarnings.toFixed(2),
          overtime_hours: otHours.toFixed(2), overtime_amount: otAmount.toFixed(2),
          incentive_amount: incentive.toFixed(2), gross_pay: gross.toFixed(2),
          deductions_total: deduction.toFixed(2), net_pay: net.toFixed(2),
          breakdown: JSON.stringify({ note: 'Synthetic/configured test calculation — no hardcoded live statutory rates' }),
        });
        totGross = totGross.plus(gross); totDed = totDed.plus(deduction); totNet = totNet.plus(net);
      }
      // Recalculating always invalidates any prior approval (stale approval protection!)
      return update(db, 'payroll_runs', id, {
        total_gross: totGross.toFixed(2), total_deductions: totDed.toFixed(2), total_net: totNet.toFixed(2),
        status: 'calculated', approved_by: null, approved_at: null, version: run.version + 1,
      });
    });
  }

  @Can('hr_payroll', 'approve')
  @Post('runs/:id/approve')
  approve(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { version: number }) {
    return tx(async (db) => {
      const run = await one(db, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [id]);
      if (!run || run.status !== 'calculated') throw new ConflictException('Run must be calculated before approval');
      if (run.version !== body.version) throw new ConflictException('Stale approval rejected: payroll inputs changed');
      if (run.created_by === user.id) throw new ForbiddenException('Maker-checker: preparer cannot approve own payroll run');
      return update(db, 'payroll_runs', id, { status: 'approved', approved_by: user.id, approved_at: new Date(), version: run.version + 1 });
    });
  }

  @Can('hr_payroll', 'approve')
  @Post('runs/:id/finalize')
  finalize(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return tx(async (db) => {
      const run = await one(db, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [id]);
      if (!run || run.status !== 'approved') throw new ConflictException('Approve the run before finalizing');
      const je = await postHrJournal(db, user, 'payroll_accrual', id, `Payroll accrual ${run.number}`, [
        { accountCode: '5400', debit: D(run.total_net).toFixed(2), branchId: run.branch_id },
        { accountCode: '2300', credit: D(run.total_net).toFixed(2), branchId: run.branch_id },
      ]);
      await db.query(`UPDATE payslips SET is_published = true WHERE payroll_run_id = $1`, [id]);
      const updated = await update(db, 'payroll_runs', id, { status: 'finalized', finalized_at: new Date(), journal_accrual_id: je.id });
      const slips = await rows(db, `SELECT e.user_id FROM payslips p JOIN employees e ON e.id = p.employee_id WHERE p.payroll_run_id = $1 AND e.user_id IS NOT NULL`, [id]);
      // Never include salary amounts in notifications!
      await notifyUsers(db, slips.map((s) => s.user_id), `Your payslip for ${run.period_year}-${String(run.period_month).padStart(2, '0')} is available`, '/hr/self-service');
      return updated;
    });
  }

  @Can('hr_payroll', 'approve')
  @Post('runs/:id/settle')
  settle(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SettlePayrollDto, @Headers('idempotency-key') key?: string) {
    return once(user, key, `payroll.settle.${id}`, async (db) => {
      const run = await one(db, `SELECT * FROM payroll_runs WHERE id = $1 FOR UPDATE`, [id]);
      if (!run) throw new NotFoundException('Payroll run not found');
      if (run.status === 'paid') return run;
      if (run.status !== 'finalized') throw new ConflictException('Finalize payroll before recording settlement');
      const cashCode = body.paymentMode === 'cash' ? '1000' : '1100';
      const je = await postHrJournal(db, user, 'payroll_settlement', id, `Payroll settlement ${run.number}`, [
        { accountCode: '2300', debit: D(run.total_net).toFixed(2), branchId: run.branch_id },
        { accountCode: cashCode, credit: D(run.total_net).toFixed(2), branchId: run.branch_id },
      ]);
      return update(db, 'payroll_runs', id, {
        status: 'paid', paid_amount: run.total_net, payment_mode: body.paymentMode,
        payment_ref: body.paymentRef ?? null, payment_date: new Date().toISOString().slice(0, 10), journal_payment_id: je.id,
      });
    });
  }

  @SelfService()
  @Get('payslips/:id/pdf')
  async payslipPdf(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    const ps = await one(pool,
      `SELECT p.*, e.employee_code, e.full_name, e.user_id, pr.period_year, pr.period_month, pr.number AS run_number
         FROM payslips p JOIN employees e ON e.id = p.employee_id JOIN payroll_runs pr ON pr.id = p.payroll_run_id WHERE p.id = $1`, [id]);
    if (!ps) throw new NotFoundException('Payslip not found');
    const isOwner = ps.user_id === user.id && ps.is_published;
    const isHr = !!user.permissions['hr_payroll:view'];
    if (!isOwner && !isHr) throw new ForbiddenException('You are not authorized to access this payslip');
    const report: TableReport = {
      title: 'Payslip',
      number: ps.number,
      fields: [['Employee', `${ps.employee_code} — ${ps.full_name}`], ['Period', `${ps.period_year}-${String(ps.period_month).padStart(2, '0')}`], ['Paid shifts', String(ps.paid_shifts)]],
      columns: [{ key: 'label', label: 'Component', weight: 2 }, { key: 'amount', label: 'Amount (INR)', numeric: true }],
      rows: [
        { label: 'Fixed earnings', amount: ps.fixed_earnings },
        { label: `Overtime (${ps.overtime_hours} hrs)`, amount: ps.overtime_amount },
        { label: 'Incentive', amount: ps.incentive_amount },
        { label: 'Gross pay', amount: ps.gross_pay },
        { label: 'Deductions', amount: `-${ps.deductions_total}` },
        { label: 'Net pay', amount: ps.net_pay },
      ],
    };
    return new StreamableFile(await tablePdf(report), { type: 'application/pdf', disposition: `attachment; filename="${ps.number}.pdf"` });
  }

  @Can('hr_payroll', 'export')
  @Get('runs/:id/export')
  async exportRun(@Param('id', ParseUUIDPipe) id: string) {
    const run = await this.runDetail(id);
    const report: TableReport = {
      title: 'Payroll Register',
      number: run.number,
      columns: [
        { key: 'employee_code', label: 'Code' }, { key: 'full_name', label: 'Employee', weight: 1.5 },
        { key: 'paid_shifts', label: 'Shifts', numeric: true }, { key: 'gross_pay', label: 'Gross', numeric: true },
        { key: 'deductions_total', label: 'Deductions', numeric: true }, { key: 'net_pay', label: 'Net pay', numeric: true },
      ],
      rows: run.payslips,
      totals: { gross_pay: run.total_gross, deductions_total: run.total_deductions, net_pay: run.total_net },
    };
    return new StreamableFile(await tableXlsx(report), { type: XLSX_TYPE, disposition: `attachment; filename="${run.number}.xlsx"` });
  }
}

@Controller('hr/performance')
export class PerformanceController {
  @Can('hr_performance', 'view')
  @Get()
  list() {
    return rows(pool, `SELECT r.*, e.employee_code, e.full_name FROM performance_reviews r JOIN employees e ON e.id = r.employee_id ORDER BY r.created_at DESC`);
  }

  @Can('hr_performance', 'create')
  @Post()
  create(@Body() body: PerformanceDto) {
    return insert(pool, 'performance_reviews', {
      employee_id: body.employeeId, cycle_name: body.cycleName, kpi_summary: body.kpiSummary ?? null,
      self_assessment: body.selfAssessment ?? null, status: body.selfAssessment ? 'self_submitted' : 'draft',
    });
  }

  @Can('hr_performance', 'approve')
  @Post(':id/review')
  review(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { rating: number; comments: string }) {
    return update(pool, 'performance_reviews', id, { supervisor_rating: body.rating, supervisor_comments: body.comments, reviewer_id: user.id, status: 'reviewed' });
  }
}

@Controller('hr/recruitment')
export class RecruitmentController {
  @Can('hr_recruitment', 'view')
  @Get('vacancies')
  vacancies() {
    return rows(pool, `SELECT * FROM job_vacancies ORDER BY created_at DESC`);
  }

  @Can('hr_recruitment', 'create')
  @Post('vacancies')
  createVacancy(@User() user: CurrentUser, @Body() body: VacancyDto) {
    return tx(async (db) => insert(db, 'job_vacancies', {
      code: await nextNumber(db, 'vacancy'), title: body.title, department: body.department,
      branch_id: body.branchId, openings: body.openings, created_by: user.id,
    }));
  }

  @Can('hr_recruitment', 'view')
  @Get('candidates')
  candidates() {
    return rows(pool, `SELECT c.*, v.title AS vacancy_title FROM candidates c JOIN job_vacancies v ON v.id = c.vacancy_id ORDER BY c.created_at DESC`);
  }

  @Can('hr_recruitment', 'create')
  @Post('candidates')
  createCandidate(@User() user: CurrentUser, @Body() body: CandidateDto) {
    return insert(pool, 'candidates', {
      vacancy_id: body.vacancyId, full_name: body.fullName, email: body.email ?? null,
      phone: body.phone ?? null, interview_feedback: body.interviewFeedback ?? null,
      offer_amount: body.offerAmount ?? null, created_by: user.id,
    });
  }

  /** Idempotent conversion of candidate -> single employee record. */
  @Can('hr_recruitment', 'approve')
  @Post('candidates/:id/hire')
  hire(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { userId?: string; dateOfJoining: string; designation: string }) {
    return tx(async (db) => {
      const c = await one(db, `SELECT * FROM candidates WHERE id = $1 FOR UPDATE`, [id]);
      if (!c) throw new NotFoundException('Candidate not found');
      if (c.employee_id) return one(db, `SELECT * FROM employees WHERE id = $1`, [c.employee_id]);
      const v = await one(db, `SELECT * FROM job_vacancies WHERE id = $1`, [c.vacancy_id]);
      const emp = await insert(db, 'employees', {
        employee_code: await nextNumber(db, 'employee'), user_id: body.userId ?? null,
        full_name: c.full_name, email: c.email, phone: c.phone, date_of_joining: body.dateOfJoining,
        branch_id: v.branch_id, department: v.department, designation: body.designation, created_by: user.id,
      });
      await update(db, 'candidates', id, { status: 'hired', employee_id: emp.id });
      return emp;
    });
  }
}

@Controller('hr/me')
export class SelfServiceController {
  @SelfService()
  @Get()
  async myDashboard(@User() user: CurrentUser) {
    const emp = await one(pool, `SELECT id, employee_code, full_name, department, designation, employment_status, branch_id FROM employees WHERE user_id = $1`, [user.id]);
    if (!emp) return { employee: null, payslips: [], leaves: [], tasks: [], attendance: [] };
    return {
      employee: emp,
      payslips: await rows(pool, `SELECT p.id, p.number, p.gross_pay, p.deductions_total, p.net_pay, pr.period_year, pr.period_month FROM payslips p JOIN payroll_runs pr ON pr.id = p.payroll_run_id WHERE p.employee_id = $1 AND p.is_published ORDER BY pr.period_year DESC, pr.period_month DESC`, [emp.id]),
      leaves: await rows(pool, `SELECT r.id, r.from_date, r.to_date, r.days, r.status, lt.name AS leave_type FROM leave_requests r JOIN leave_types lt ON lt.id = r.leave_type_id WHERE r.employee_id = $1 ORDER BY r.created_at DESC`, [emp.id]),
      tasks: await rows(pool, `SELECT id, title, target_qty, actual_qty, status, due_date FROM hr_tasks WHERE employee_id = $1 ORDER BY created_at DESC`, [emp.id]),
      attendance: await rows(pool, `SELECT attendance_date, status, worked_minutes, overtime_minutes, overtime_approved FROM attendance_records WHERE employee_id = $1 ORDER BY attendance_date DESC LIMIT 31`, [emp.id]),
    };
  }
}
