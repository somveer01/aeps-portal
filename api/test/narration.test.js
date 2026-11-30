'use strict';

// The Narration of the reports: the stored text, then Txn ID | Service | Amount | User (| From). Everything here goes through the REAL money
// flows (pipeline success and failure with commission, a fund transfer, a fund request approval, the admin wallet), so it proves a wallet
// row is linked to its own transaction. Own types / users / service / plan, removed afterwards; the admin wallet ends where it started.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const { db, startServer, api, adminUser, signFor } = require('./helper');
const pipeline = require('../src/services/txnPipeline.service');
const wallet = require('../src/services/wallet.service');
const fundRepo = require('../src/repositories/fundTransfer.repo');

const PORT = 3939;
const BASE = `http://localhost:${PORT}`;
const TAG = `nr${Date.now()}`;
const idOf = (r) => (typeof r === 'object' ? r.id : r);
let server; let A; let R; let D; let adminId; let types = []; let dist; let ret; let svc; let planId; let bankId; let slots = [];
let okRef; let failRef; let requestId; const awRemarks = [`${TAG} top up`, `${TAG} take out`];

const money = (n) => `₹${Number(n).toFixed(2)}`;
const rows = async (client, path) => { const r = await client.get(path); assert.equal(r.s, 200, `${path} ${JSON.stringify(r.b)}`); return r.b.rows; };

before(async () => {
  server = await startServer(PORT);
  const admin = await adminUser(); adminId = admin.id; A = api(BASE, signFor(admin));
  const p = idOf((await db('user_types').insert({ name: `${TAG} D` }).returning('id'))[0]);
  const c = idOf((await db('user_types').insert({ name: `${TAG} R`, parent_type_id: p }).returning('id'))[0]);
  types = [p, c];
  planId = idOf((await db('plans').insert({ user_type_id: c, name: `${TAG} plan` }).returning('id'))[0]);
  const cat = await db('service_categories').orderBy('id').first('id');
  svc = (await db('services').insert({ title: `${TAG} Recharge`, service_category_id: cat.id, is_active: true, provider_commission_type: 'percentage', provider_commission_value: 100 }).returning(['id', 'title']))[0];
  await db('user_type_services').insert([{ user_type_id: c, service_id: svc.id }, { user_type_id: p, service_id: svc.id }]);
  const hash = await bcrypt.hash('x', 4);
  const mk = async (n, typeId, parent, name, bal) => idOf((await db('users').insert({
    username: `${TAG}${n}`, user_code: `${TAG}${n}`, password_hash: hash, mobile: '9000000000', full_name: name, role: 'user', user_type_id: typeId, parent_id: parent, plan_id: planId, wallet_balance: 0, kyc_status: 'verified',
  }).returning('id'))[0]);
  dist = await mk('d', p, null, 'Narr Distributor'); ret = await mk('r', c, dist, 'Narr Retailer');
  await db.transaction((trx) => wallet.credit(trx, { userId: ret, amount: 1000, service: 'Test', remark: 'opening' }));
  for (const [typeId, type, value, chain] of [[c, 'percentage', 2, 'self'], [p, 'amount', 5, 'chain']]) {
    slots.push(idOf((await db('commission_slots').insert({
      user_type_id: typeId, service_id: svc.id, plan_id: planId, commission_type: type, value, min_amount: 1, max_amount: 10000, chain_type: chain, txn_type: 'credit', is_active: true,
    }).returning('id'))[0]));
  }
  R = api(BASE, signFor(await db('users').where({ id: ret }).first()));
  D = api(BASE, signFor(await db('users').where({ id: dist }).first()));

  // 1) a successful transaction (own + upline commission), 2) a refused one (debit + refund)
  okRef = (await pipeline.run({ user: { id: ret }, service: svc.title, amount: 100, target: '9000000001', providerCall: async () => ({ ref: `${TAG}-ok` }) })).clientRef;
  await assert.rejects(pipeline.run({ user: { id: ret }, service: svc.title, amount: 50, target: '9000000002', providerCall: async () => { throw Object.assign(new Error('declined'), { status: 402 }); } }));
  failRef = (await db('service_transactions').where({ user_id: ret, status: 'failed' }).first()).client_ref;

  // 3) admin wallet: top up, send to the retailer, a fund request approved, take everything back, take the top up out
  assert.equal((await A.post('/api/admin-wallet/add', { amount: 50, txnType: 'credit', remark: awRemarks[0] })).s, 201);
  assert.equal((await fundRepo.transfer({ fromUserId: adminId, toUserId: ret, amount: 20, transferType: 'credit', remark: `${TAG} send` })).ok, true);
  bankId = idOf((await db('company_banks').insert({ bank_name: `${TAG} Bank`, account_holder: 'Test Company', account_no: '000000009', ifsc_code: 'TEST0000001', is_active: true }).returning('id'))[0]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const made = await R.post('/api/my/fund-requests', { amount: 10, paymentMode: 'Cash', depositDate: today, utr: '', companyBankId: bankId });
  assert.equal(made.s, 201, JSON.stringify(made.b));
  requestId = made.b.row.request_id;
  const ok = await A.put(`/api/fund-requests/${made.b.row.id}`, { status: 'approved', adminRemark: 'ok' });
  assert.equal(ok.s, 200, JSON.stringify(ok.b));
  assert.equal((await fundRepo.transfer({ fromUserId: adminId, toUserId: ret, amount: 30, transferType: 'debit', remark: `${TAG} back` })).ok, true);
  assert.equal((await A.post('/api/admin-wallet/add', { amount: 50, txnType: 'debit', remark: awRemarks[1] })).s, 201);
});

after(async () => {
  const ids = [ret, dist];
  await db('admin_wallet_transactions').where((w) => w.where('remark', 'like', `${TAG}%`).orWhere('remark', `Fund request ${requestId} approved`)).del();
  await db('commission_ledger').whereIn('user_id', ids).del();
  await db('admin_margins').whereIn('user_id', ids).del();
  await db('fund_transfers').whereIn('to_user_id', ids).del();
  await db('fund_requests').whereIn('user_id', ids).del();
  await db('company_banks').where({ id: bankId }).del();
  await db('account_transactions').whereIn('user_id', ids).del();
  await db('service_transactions').whereIn('user_id', ids).del();
  await db('commission_slots').whereIn('id', slots).del();
  await db('users').where({ id: ret }).del(); await db('users').where({ id: dist }).del();
  await db('plans').where({ id: planId }).del();
  await db('user_type_services').whereIn('user_type_id', types).del();
  await db('services').where({ id: svc.id }).del();
  await db('user_types').where({ id: types[1] }).del(); await db('user_types').where({ id: types[0] }).del();
  await new Promise((x) => server.close(x));
  await db.destroy();
});

const me = () => `User: Narr Retailer (${TAG}r)`;

test('Account History: debit, commission and refund carry the transaction\'s own Txn ID, service, amount and user; the stored text comes first', async () => {
  const list = await rows(R, '/api/retailer/account-history?pageSize=100');
  const find = (type, ref) => list.filter((x) => x.type === type && x.narration.includes(`Txn ID: ${ref} |`));
  const [debit] = find('debit', okRef);
  assert.equal(debit.narration, `${svc.title} — 9000000001 | Txn ID: ${okRef} | Service: ${svc.title} | Amount: ${money(100)} (Debit) | ${me()}`);
  assert.equal(debit.remark, `${svc.title} — 9000000001`, 'the stored text is unchanged');
  const [comm] = find('credit', okRef);
  assert.ok(comm, 'the commission credit is linked to the same transaction');
  assert.ok(comm.narration.includes(`Service: ${svc.title} |`), `"Commission" is not part of the service name: ${comm.narration}`);
  assert.ok(!comm.narration.includes('From:'), 'own commission has no From');
  assert.equal(find('debit', failRef).length, 1, 'the refused attempt\'s debit');
  const [refund] = find('credit', failRef);
  assert.ok(refund && refund.narration.startsWith(`Refund — ${svc.title} failed | Txn ID: ${failRef} |`), 'the refund has the same Txn ID');
});

test('the upline sees the commission with the same Txn ID and whom it came from', async () => {
  const [row] = (await rows(D, '/api/retailer/account-history?pageSize=100')).filter((x) => x.type === 'credit');
  assert.ok(row.narration.includes(`Txn ID: ${okRef} |`), row.narration);
  assert.ok(row.narration.endsWith(`| Amount: ${money(5.9)} (Credit) | User: Narr Distributor (${TAG}d) | From: Narr Retailer (${TAG}r)`), row.narration);
});

test('fund request and fund transfer rows: request id / statement number', async () => {
  const list = await rows(R, '/api/retailer/account-history?pageSize=100');
  const fr = list.find((x) => x.service_name === 'Fund Request');
  assert.equal(fr.narration, `Fund request ${requestId} approved | Txn ID: ${requestId} | Service: Fund Request | Amount: ${money(10)} (Credit) | ${me()}`);
  const ft = list.find((x) => x.remark === `${TAG} send`);
  assert.equal(ft.narration, `${TAG} send | Txn ID: ${ft.txn_id} | Service: Fund Transfer | Amount: ${money(20)} (Credit) | ${me()}`);
});

test('All Fund Transfers uses the same Txn ID as the receiver\'s Account History', async () => {
  const statement = (await rows(R, '/api/retailer/account-history?pageSize=100')).find((x) => x.remark === `${TAG} send`);
  const t = (await rows(A, `/api/fund-transfers?userId=${ret}&pageSize=100`)).find((x) => x.remark === `${TAG} send`);
  assert.equal(t.narration, `${TAG} send | Txn ID: ${statement.txn_id} | Service: Fund Transfer | Amount: ${money(20)} (Credit) | ${me()}`);
});

test('Admin Wallet Statement names the user the money went to / came from', async () => {
  const list = await rows(A, '/api/admin-wallet?pageSize=100');
  const of = (remark) => list.find((x) => x.remark === remark);
  assert.equal(of(`${TAG} send`).narration, `${TAG} send | Txn ID: ${of(`${TAG} send`).txn_id} | Service: Fund Transfer | Amount: ${money(20)} (Money Out) | ${me()}`);
  assert.ok(of(`${TAG} back`).narration.includes(`Amount: ${money(30)} (Money In) | ${me()}`), of(`${TAG} back`).narration);
  assert.equal(of(`Fund request ${requestId} approved`).narration, `Fund request ${requestId} approved | Txn ID: ${requestId} | Service: Fund Request | Amount: ${money(10)} (Money Out) | ${me()}`);
  const top = of(awRemarks[0]);
  assert.ok(top.narration.includes(`Service: Admin Wallet | Amount: ${money(50)} (Money In) | User: `) && !top.narration.includes('Narr Retailer'), top.narration);
});

test('Commission / GST / TDS reports', async () => {
  for (const path of ['commission-report', 'gst-report', 'tds-report']) {
    const list = await rows(A, `/api/${path}?userId=${dist}&pageSize=10`);
    assert.equal(list.length, 1, path);
    const n = list[0].narration;
    assert.ok(n.includes(`Txn ID: ${okRef} | Service: ${svc.title} | Txn Amount: ${money(100)} | Commission: ${money(list[0].net_amount)} (Credit) | User: Narr Distributor (${TAG}d) | From: Narr Retailer (${TAG}r)`), `${path}: ${n}`);
  }
});

test('the Narration column filter searches everything it shows (Txn ID, user name)', async () => {
  const byRef = await rows(R, `/api/retailer/account-history?f_remark=${okRef}&pageSize=100`);
  assert.equal(byRef.length, 2, 'debit + commission of that transaction');
  const admin = await A.get(`/api/account-history?f_remark=${encodeURIComponent(`From: Narr Retailer (${TAG}r)`)}&pageSize=100`);
  assert.equal(admin.b.total, 1, 'the upline row is found by "From"');
  assert.equal(admin.b.totals.credit, 5.9, 'totals follow the same filter');
  assert.ok((await rows(A, `/api/admin-wallet?f_remark=${requestId}`)).length === 1);
  assert.ok((await rows(A, `/api/commission-report?f_remark=${okRef}`)).length === 2);
  assert.ok((await rows(A, `/api/fund-transfers?f_remark=${encodeURIComponent(`${TAG}r`)}&pageSize=100`)).length === 2);
});
