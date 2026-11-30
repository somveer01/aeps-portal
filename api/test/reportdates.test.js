'use strict';

// Every report's date filter follows the INDIAN calendar day, whatever timezone the database server runs on. Each table gets four rows:
//   early  = 2020-04-10 01:30 IST (2020-04-09 in UTC)   -> belongs to 10 April
//   early2 = 2020-04-10 04:00 IST (2020-04-09 in UTC)   -> belongs to 10 April
//   day    = 2020-04-10 17:30 IST                        -> belongs to 10 April
//   next   = 2020-04-11 01:30 IST (2020-04-10 in UTC)   -> belongs to 11 April
// So startDate = endDate = 2020-04-10 must find exactly three rows, in every report (a UTC server would find two, one of them wrong).
// Own users / types, all removed afterwards.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const { db, startServer, api, adminUser, signFor } = require('./helper');

const PORT = 3938;
const BASE = `http://localhost:${PORT}`;
const TAG = `rd${Date.now()}`;
const DAY = '2020-04-10';
const AT = ['2020-04-09 20:00:00+00', '2020-04-09 22:30:00+00', '2020-04-10 12:00:00+00', '2020-04-10 20:00:00+00']; // early, early2, day, next
const Q = `startDate=${DAY}&endDate=${DAY}&pageSize=100`;
const idOf = (r) => (typeof r === 'object' ? r.id : r);
let server; let A; let R; let D; let adminId; let types = []; let dist; let ret; let deptId; const made = {};

const add = async (table, rows) => { const ids = (await db(table).insert(rows).returning('id')).map(idOf); made[table] = [...(made[table] || []), ...ids]; return ids; };

before(async () => {
  server = await startServer(PORT);
  const admin = await adminUser(); adminId = admin.id; A = api(BASE, signFor(admin));
  const p = idOf((await db('user_types').insert({ name: `${TAG} D` }).returning('id'))[0]);
  const c = idOf((await db('user_types').insert({ name: `${TAG} R`, parent_type_id: p }).returning('id'))[0]);
  types = [p, c];
  const hash = await bcrypt.hash('x', 4);
  const mk = async (n, typeId, parent) => idOf((await db('users').insert({
    username: `${TAG}${n}`, user_code: `${TAG}${n}`, password_hash: hash, mobile: '9000000000', full_name: `Date ${n}`, role: 'user', user_type_id: typeId, parent_id: parent, wallet_balance: 0, kyc_status: 'verified',
  }).returning('id'))[0]);
  dist = await mk('d', p, null); ret = await mk('r', c, dist);
  R = api(BASE, signFor(await db('users').where({ id: ret }).first()));
  D = api(BASE, signFor(await db('users').where({ id: dist }).first()));
  deptId = (await db('ticket_departments').orderBy('id').first('id'))?.id;
  if (!deptId) deptId = (await add('ticket_departments', [{ name: `${TAG} dept` }]))[0];

  for (const [i, at] of AT.entries()) {
    await add('account_transactions', [{ user_id: ret, service_name: `${TAG} Svc`, type: 'credit', amount: 10, before_balance: 0, updated_balance: 10, remark: TAG, created_at: at }]);
    const [stx] = await add('service_transactions', [{ user_id: ret, service: `${TAG} Svc`, amount: 100, status: 'success', client_ref: `${TAG}-${i}`, created_at: at }]);
    await add('commission_ledger', [ret, dist].map((u, level) => ({
      user_id: u, source_user_id: ret, level, service_name: `${TAG} Svc`, service_transaction_id: stx, slot_type: 'percent', type_value: 1, type_value_amount: 1, gst_percent: 0, gst_amount: 0,
      tds_percent: 0, tds_amount: 0, net_amount: 1, wallet_txn_type: 'credit', wallet_txn_amount: 1, before_balance: 0, updated_balance: 1, created_at: at,
    })));
    await add('admin_margins', [{ user_id: ret, service_name: `${TAG} Svc`, service_transaction_id: stx, margin: 2, created_at: at }]);
    await add('fund_requests', [{ user_id: ret, request_id: `${TAG}${i}`, amount: 10, status: 'approved', approver_id: adminId, created_at: at, acted_at: at, updated_at: at }]);
    await add('fund_transfers', [{ from_user_id: dist, to_user_id: ret, amount: 10, remark: TAG, created_at: at }]);
    await add('admin_wallet_transactions', [{ admin_id: adminId, txn_type: 'credit', amount: 10, before_balance: 0, updated_balance: 10, remark: `${TAG} aw`, created_at: at }]);
    await add('payout_banks', [{ user_id: ret, bank_name: TAG, account_no: `1000000${i}`, ifsc_code: 'TEST0000001', ac_holder: TAG, created_at: at }]);
    await add('tickets', [{ ticket_no: `${TAG}${i}`, user_id: ret, department_id: deptId, subject: TAG, description: TAG, created_at: at }]);
  }
});

after(async () => {
  for (const table of ['tickets', 'payout_banks', 'admin_wallet_transactions', 'fund_transfers', 'fund_requests', 'admin_margins', 'commission_ledger', 'service_transactions', 'account_transactions', 'ticket_departments']) {
    if (made[table]) await db(table).whereIn('id', made[table]).del();
  }
  await db('users').where({ id: ret }).del(); await db('users').where({ id: dist }).del();
  await db('user_types').where({ id: types[1] }).del(); await db('user_types').where({ id: types[0] }).del();
  await new Promise((x) => server.close(x));
  await db.destroy();
});

// every report in `paths` must return exactly the three rows of the day
const check = async (client, paths) => {
  const wrong = [];
  for (const [path, extra = ''] of paths) {
    const r = await client.get(`/api/${path}?${Q}${extra ? `&${extra}` : ''}`);
    if (r.s !== 200 || r.b.total !== 3) wrong.push(`${path}: ${r.s === 200 ? r.b.total : r.s}`);
  }
  assert.deepEqual(wrong, [], 'reports that do not return the three rows of the day');
};

test('the database session uses India time', async () => {
  assert.equal((await db.raw("SELECT current_setting('TimeZone') AS tz")).rows[0].tz, 'Asia/Kolkata');
});

test('the date helpers use the Indian date and hour, not UTC', () => {
  const dates = require('../src/utils/dates');
  const lateUtc = new Date('2020-04-09T20:00:00Z'); // 10 April 01:30 in India
  assert.equal(dates.today(lateUtc), '2020-04-10');
  assert.equal(dates.daysAgo(1, lateUtc), '2020-04-09');
  assert.equal(dates.hourNow(lateUtc), 1);
  assert.equal(dates.daysAgo(10, lateUtc), '2020-03-31', 'across a month end');
});

test('admin reports: one day = the three rows of that Indian day', async () => {
  await check(A, [
    ['account-history', `userId=${ret}`], ['service-report', `userId=${ret}`], ['fund-requests', `userId=${ret}`], ['gst-report', `userId=${ret}`], ['tds-report', `userId=${ret}`],
    ['commission-report', `userId=${ret}`], ['admin-margin-report', `userId=${ret}`], ['admin-wallet', `f_remark=${TAG}`], ['payout-banks', `userId=${ret}`], ['fund-transfers', `userId=${ret}`], ['tickets', `f_subject=${TAG}`],
  ]);
});

test('retailer reports: one day = the three rows of that Indian day', async () => {
  await check(R, [['retailer/account-history'], ['retailer/service-report'], ['retailer/gst-report'], ['retailer/tds-report'], ['retailer/commission-report'], ['my/fund-requests']]);
});

test('distributor reports: one day = the three rows of that Indian day', async () => {
  await check(D, [['network/report'], ['network/fund-transfers'], ['retailer/commission-report']]);
});

test('user summary, commission summary and the dashboards count the same three rows', async () => {
  const us = await A.get(`/api/user-summary-report?${Q}&userId=${ret}`);
  assert.equal(us.s, 200); assert.equal(Number(us.b.rows[0].txns), 3, 'user summary');
  const det = await A.get(`/api/user-summary-report/${ret}?startDate=${DAY}&endDate=${DAY}`);
  assert.equal(Number(det.b.user.txns), 3, 'user summary detail'); assert.equal(Number(det.b.services[0].txns), 3);
  const cs = await R.get(`/api/retailer/commission-summary?startDate=${DAY}&endDate=${DAY}`);
  assert.equal(Number(cs.b.own), 3, `commission summary ${JSON.stringify(cs.b)}`);
  const dash = await R.get(`/api/retailer/dashboard?from=${DAY}&to=${DAY}`);
  assert.equal(dash.s, 200);
  assert.equal(dash.b.statusBreakdown.success.count, 3, 'retailer dashboard status');
  assert.equal(dash.b.payIn.count, 3, 'retailer dashboard pay in');
  assert.equal(dash.b.salesTrend.find((x) => x.date === DAY).count, 3, 'sales trend for the day');
});

test('the grid date column filters on the same day that is shown on screen', async () => {
  const r = await R.get('/api/retailer/account-history?f_created_at=10 Apr 2020&pageSize=100');
  assert.equal(r.b.total, 3, 'typing the date in the Date column finds the rows of that Indian day');
  const t = await R.get('/api/retailer/account-history?f_created_at=10 Apr 2020 05:30 pm&pageSize=100');
  assert.equal(t.b.total, 1, 'date and time typed as the screen shows them');
  const h = await R.get('/api/retailer/account-history?f_created_at=2020-04-10&pageSize=100');
  assert.equal(h.b.total, 3, 'YYYY-MM-DD still works');
});

test('"today" is the Indian date: the default sales trend ends on today in India', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const r = await R.get('/api/retailer/dashboard');
  assert.equal(r.b.salesTrend[r.b.salesTrend.length - 1].date, today);
});
