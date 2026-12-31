import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, ctx, ok, signIn, start, stop, users } from './harness.mjs';

let workerUserId;

before(async () => {
  await start();
  const createUser = async (email, fullName, roles) => {
    const newPw = `${ctx.password}-p5`;
    const u = await ok('admin', 'POST', '/admin/users', { email, fullName, temporaryPassword: ctx.password, roles, branchIds: [ctx.branchA] });
    const cookie = await signIn(email, ctx.password);
    const ch = await fetch(`${ctx.base}/api/auth/password`, {
      method: 'POST',
      headers: { 'x-requested-with': 'trendzone', 'content-type': 'application/json', cookie },
      body: JSON.stringify({ currentPassword: ctx.password, newPassword: newPw }),
    });
    assert.ok(ch.status < 300);
    return { id: u.id, cookie: await signIn(email, newPw) };
  };
  const hr = await createUser('hr5@test.local', 'TEST HR Preparer', ['hr_manager']);
  users.hr = hr.cookie;
  const worker = await createUser('worker5@test.local', 'TEST Worker', ['production_worker']);
  users.worker = worker.cookie;
  workerUserId = worker.id;
});

after(stop);

test('Phase 5 Section 6: recruitment idempotency, 25+1 shifts, 4h OT, ₹27,500 gross / ₹26,250 net, maker-checker, settlement, privacy & offboarding', async () => {
  // 1. Recruitment -> idempotent hire -> single employee record
  const vac = await ok('hr', 'POST', '/hr/recruitment/vacancies', {
    title: 'Stitching Operator', department: 'Stitching', branchId: ctx.branchA, openings: 1,
  });
  const cand = await ok('hr', 'POST', '/hr/recruitment/candidates', {
    vacancyId: vac.id, fullName: 'TEST Worker One', email: 'worker5@test.local', interviewFeedback: 'Strong experience', offerAmount: '26000',
  });
  const emp1 = await ok('hr', 'POST', `/hr/recruitment/candidates/${cand.id}/hire`, { userId: workerUserId, dateOfJoining: '2026-12-01', designation: 'Stitching Operator' });
  const emp2 = await ok('hr', 'POST', `/hr/recruitment/candidates/${cand.id}/hire`, { userId: workerUserId, dateOfJoining: '2026-12-01', designation: 'Stitching Operator' });
  assert.equal(emp1.id, emp2.id);

  // 2. Leave: 5 opening days -> apply 1 paid day -> approve (replay safe -> balance = 4)
  const lt = await ok('hr', 'POST', '/hr/leave/types', { code: 'PL', name: 'Paid Leave', isPaid: true, annualEntitlement: '12' });
  await ok('hr', 'POST', '/hr/leave/balances', { employeeId: emp1.id, leaveTypeId: lt.id, year: 2026, opening: '5' });
  const lr = await ok('hr', 'POST', '/hr/leave/requests', {
    employeeId: emp1.id, leaveTypeId: lt.id, fromDate: '2026-12-26', toDate: '2026-12-26', days: '1', reason: 'Personal',
  });
  assert.equal((await call('hr', 'POST', `/hr/leave/requests/${lr.id}/approve`)).status, 403); // self-approval blocked
  await ok('gm', 'POST', `/hr/leave/requests/${lr.id}/approve`);
  await ok('gm', 'POST', `/hr/leave/requests/${lr.id}/approve`); // idempotent retry
  const bals = await ok('hr', 'GET', `/hr/leave/balances?employeeId=${emp1.id}`);
  assert.equal(Number(bals[0].available), 4);

  // 3. Attendance: 25 worked shifts + 1 approved paid leave = 26 paid shifts; 4h approved overtime
  for (let d = 1; d <= 25; d++) {
    await ok('hr', 'POST', '/hr/attendance', {
      employeeId: emp1.id, attendanceDate: `2026-12-${String(d).padStart(2, '0')}`,
      status: 'present', workedMinutes: 480, overtimeMinutes: d === 1 ? 240 : 0, overtimeApproved: d === 1,
    });
  }

  // 4. Production task attainment: 9 / 10 = 90%
  await ok('hr', 'POST', '/hr/tasks', {
    employeeId: emp1.id, title: 'Daily stitching target', targetQty: '10', actualQty: '9', plannedHours: '8', actualHours: '8',
  });
  const tasks = await ok('hr', 'GET', '/hr/tasks');
  assert.equal(Number(tasks[0].attainment_pct), 90);

  // 5. Payroll: ₹26,000 fixed + 4h @ ₹150 (₹600) + ₹900 incentive = ₹27,500 gross - ₹1,250 test deduction = ₹26,250 net
  await ok('hr', 'POST', '/hr/payroll/salary-assignments', {
    employeeId: emp1.id, effectiveFrom: '2026-12-01', fixedMonthly: '26000', overtimeHourlyRate: '150', testDeduction: '1250',
  });
  const run = await ok('hr', 'POST', '/hr/payroll/runs', { periodYear: 2026, periodMonth: 12, branchId: ctx.branchA, totalShifts: 26 });
  let calc = await ok('hr', 'POST', `/hr/payroll/runs/${run.id}/calculate`, { incentiveTotal: '900' });
  assert.equal(Number(calc.total_gross), 27500);
  assert.equal(Number(calc.total_deductions), 1250);
  assert.equal(Number(calc.total_net), 26250);

  // 6. Maker-checker & stale approval check
  assert.equal((await call('hr', 'POST', `/hr/payroll/runs/${run.id}/approve`, { version: calc.version })).status, 403);
  const oldVersion = calc.version;
  calc = await ok('hr', 'POST', `/hr/payroll/runs/${run.id}/calculate`, { incentiveTotal: '900' }); // bumps version
  assert.equal((await call('gm', 'POST', `/hr/payroll/runs/${run.id}/approve`, { version: oldVersion })).status, 409); // stale blocked
  await ok('gm', 'POST', `/hr/payroll/runs/${run.id}/approve`, { version: calc.version });
  await ok('gm', 'POST', `/hr/payroll/runs/${run.id}/finalize`);

  // 7. Settlement (idempotency replay safe -> no duplicate journal)
  const sKey = `pay-settle-${Date.now()}`;
  const paid1 = await ok('gm', 'POST', `/hr/payroll/runs/${run.id}/settle`, { paymentMode: 'bank_transfer', paymentRef: 'NEFT-001' }, { 'idempotency-key': sKey });
  const paid2 = await ok('gm', 'POST', `/hr/payroll/runs/${run.id}/settle`, { paymentMode: 'bank_transfer', paymentRef: 'NEFT-001' }, { 'idempotency-key': sKey });
  assert.equal(paid1.journal_payment_id, paid2.journal_payment_id);
  assert.equal(Number(paid1.paid_amount), 26250);

  // 8. Privacy: worker sees own payslip & downloads PDF; sales & other branch are DENIED (403)
  const me = await ok('worker', 'GET', '/hr/me');
  assert.equal(me.payslips.length, 1);
  const psId = me.payslips[0].id;
  assert.equal((await call('worker', 'GET', `/hr/payroll/payslips/${psId}/pdf`)).status, 200);
  assert.equal((await call('sales', 'GET', `/hr/payroll/payslips/${psId}/pdf`)).status, 403);
  assert.equal((await call('other', 'GET', `/hr/payroll/payslips/${psId}/pdf`)).status, 403);

  // 9. Performance review, profile request & offboarding (revokes worker's active session!)
  const pr = await ok('hr', 'POST', '/hr/performance', { employeeId: emp1.id, cycleName: 'FY26-Q4', selfAssessment: 'Met target' });
  await ok('gm', 'POST', `/hr/performance/${pr.id}/review`, { rating: 4.5, comments: 'Consistent quality' });
  const prof = await ok('hr', 'POST', `/hr/employees/${emp1.id}/profile-requests`, { fieldName: 'phone', newValue: '9876543210' });
  await ok('gm', 'POST', `/hr/employees/profile-requests/${prof.id}/approve`);
  await ok('gm', 'POST', `/hr/employees/${emp1.id}/offboard`);
  assert.equal((await call('worker', 'GET', '/hr/me')).status, 401);
});
