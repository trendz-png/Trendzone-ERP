import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, ctx, customer, ok, signIn, start, stop, users } from './harness.mjs';

let cust1UserId;
let cust2UserId;
let suppUserId;

before(async () => {
  await start();
  const createUser = async (email, fullName, roles) => {
    const newPw = `${ctx.password}-p6`;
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
  users.cms = (await createUser('cms6@test.local', 'TEST CMS Author', ['cms_admin'])).cookie;
  users.agent = (await createUser('sup6@test.local', 'TEST Support Agent', ['support_agent'])).cookie;
  const c1 = await createUser('cust1@test.local', 'TEST Customer 1', ['portal_customer']);
  users.c1 = c1.cookie; cust1UserId = c1.id;
  const c2 = await createUser('cust2@test.local', 'TEST Customer 2', ['portal_customer']);
  users.c2 = c2.cookie; cust2UserId = c2.id;
  const sp = await createUser('supp6@test.local', 'TEST Supplier 1', ['portal_supplier']);
  users.sp = sp.cookie; suppUserId = sp.id;
  users.buyer = (await createUser('buyer6@test.local', 'TEST Buyer', ['purchase_executive'])).cookie;
});

after(stop);

test('Phase 6: CMS publishing workflow, public isolation, portal scoping, revocation, support note privacy, notification dedup & HR privacy', async () => {
  // 1. CMS-01 & CMS-02: Draft A -> submit -> self-approve denied -> return -> resubmit -> approve -> publish; Draft B stays private
  const a = await ok('cms', 'POST', '/cms/pages', {
    slug: 'about-trendz', pageType: 'page', title: 'About Trendz Comfortz', body: 'Approved public content.',
  });
  await ok('cms', 'POST', '/cms/pages', {
    slug: 'internal-draft', pageType: 'page', title: 'Secret Draft B', body: 'Should never appear publicly.',
  });
  await ok('cms', 'POST', `/cms/pages/${a.id}/submit`);
  assert.equal((await call('cms', 'POST', `/cms/pages/${a.id}/approve`, {})).status, 403);
  await ok('gm', 'POST', `/cms/pages/${a.id}/return`, { remarks: 'Add detail' });
  await ok('cms', 'POST', `/cms/pages/${a.id}/submit`);
  await ok('gm', 'POST', `/cms/pages/${a.id}/approve`, { remarks: 'Looks good' });
  await ok('gm', 'POST', `/cms/pages/${a.id}/publish`);

  // Anonymous public API returns ONLY Draft A
  const pub1 = await ok(undefined, 'GET', '/public/pages');
  assert.ok(pub1.some((p) => p.slug === 'about-trendz'));
  assert.ok(!pub1.some((p) => p.slug === 'internal-draft'));

  // Unpublish removes it from public site
  await ok('gm', 'POST', `/cms/pages/${a.id}/unpublish`);
  const pub2 = await ok(undefined, 'GET', '/public/pages');
  assert.ok(!pub2.some((p) => p.slug === 'about-trendz'));

  // 2. EXT-01, EXT-02, EXT-03: Portal memberships & strict org isolation
  const cust1 = await customer('sales', 'retail', { name: 'Alpha Org' });
  const cust2 = await customer('sales', 'retail', { name: 'Beta Org' });
  const m1 = await ok('admin', 'POST', '/portals/admin/memberships', { userId: cust1UserId, portalType: 'customer', customerId: cust1.id });
  await ok('admin', 'POST', '/portals/admin/memberships', { userId: cust2UserId, portalType: 'customer', customerId: cust2.id });

  const sum1 = await ok('c1', 'GET', '/portal/customer/summary');
  const sum2 = await ok('c2', 'GET', '/portal/customer/summary');
  assert.equal(sum1.customer.id, cust1.id);
  assert.equal(sum2.customer.id, cust2.id);

  // SVC-01: Support ticket with private internal note vs public reply
  const tkt = await ok('agent', 'POST', '/support/tickets', {
    customerId: cust1.id, category: 'warranty', subject: 'Pillow seam check', description: 'One unit seam loose.',
  });
  await ok('agent', 'POST', `/support/tickets/${tkt.id}/messages`, { body: 'INTERNAL: inspect lot B-01', isInternal: true });
  await ok('agent', 'POST', `/support/tickets/${tkt.id}/messages`, { body: 'We are reviewing your warranty claim.', isInternal: false });
  const c1Ticket = await ok('c1', 'GET', `/portal/customer/tickets/${tkt.id}`);
  assert.equal(c1Ticket.messages.length, 1);
  assert.ok(!c1Ticket.messages[0].body.includes('INTERNAL'));
  assert.equal((await call('c2', 'GET', `/portal/customer/tickets/${tkt.id}`)).status, 404); // wrong customer denied

  // Revoke membership -> immediate access denial
  await ok('admin', 'POST', `/portals/admin/memberships/${m1.id}/revoke`);
  assert.equal((await call('c1', 'GET', '/portal/customer/summary')).status, 403);

  // EXT-02: Supplier portal scoping
  const supp = await ok('buyer', 'POST', '/suppliers', { code: 'SUP-P6', name: 'Portal Supplier One' });
  await ok('admin', 'POST', '/portals/admin/memberships', { userId: suppUserId, portalType: 'supplier', supplierId: supp.id });
  const spSum = await ok('sp', 'GET', '/portal/supplier/summary');
  assert.equal(spSum.supplier.id, supp.id);

  // NTF-01: Deduplicated notification enqueue
  const n1 = await ok('admin', 'POST', '/notifications-admin/enqueue', {
    eventKey: 'tkt-open-1', recipientUserId: cust2UserId, channel: 'email', subject: 'Support update',
  });
  const n2 = await ok('admin', 'POST', '/notifications-admin/enqueue', {
    eventKey: 'tkt-open-1', recipientUserId: cust2UserId, channel: 'email', subject: 'Support update',
  });
  assert.equal(n1.id, n2.id);
  assert.equal(n2.deduplicated, true);

  // Privacy: CMS & portal users cannot access HR payroll
  assert.equal((await call('cms', 'GET', '/hr/payroll/runs')).status, 403);
  assert.equal((await call('sp', 'GET', '/hr/payroll/runs')).status, 403);
});
