'use strict';

// Two panels, two domains: the admin signs in only on an admin host, everybody else only on an agent host. The wrong door answers like a
// wrong password (no OTP, no lock-out counting), is recorded as wrong_portal, and an access token does not work on the other domain either.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const { db, startServer, adminUser, signFor } = require('./helper');
const env = require('../src/config/env');
const captcha = require('../src/services/captcha.service');

const PORT = 3942;
const TAG = `po${Date.now()}`;
const PASS = 'Test@1234';
const ADMIN_HOST = 'admin.portal-test.example';
const AGENT_HOST = 'agent.portal-test.example';
let server; let user; let typeId; let admin;
const saved = { master: env.devMasterOtp, nodeEnv: env.nodeEnv, portals: env.portals, verify: captcha.verify };

// own request helper: the Host header is what this test is about
function call(method, path, { host, body, token } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: 'localhost', port: PORT, method, path, headers: { host, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { /* not json */ } resolve({ s: res.statusCode, b: j }); });
    });
    req.on('error', reject); if (data) req.write(data); req.end();
  });
}
const login = (host, username, password = PASS) => call('POST', '/api/auth/login', { host, body: { username, password, captchaId: 'x', captcha: 'x' } });

before(async () => {
  server = await startServer(PORT);
  admin = await adminUser();
  const t = (await db('user_types').insert({ name: `${TAG} T` }).returning('id'))[0];
  typeId = typeof t === 'object' ? t.id : t;
  [user] = await db('users').insert({ username: TAG, user_code: TAG, password_hash: await bcrypt.hash(PASS, 4), mobile: '9000000006', full_name: 'Portal Test', role: 'user', user_type_id: typeId, wallet_balance: 0, kyc_status: 'verified' }).returning(['id']);
  Object.assign(env, { devMasterOtp: '123456', nodeEnv: 'development' });
  env.portals = { adminHosts: [ADMIN_HOST], agentHosts: [AGENT_HOST] };
  captcha.verify = () => true;
});

after(async () => {
  Object.assign(env, { devMasterOtp: saved.master, nodeEnv: saved.nodeEnv, portals: saved.portals }); captcha.verify = saved.verify;
  await db('login_history').where((w) => w.where({ user_id: user.id }).orWhere('username_tried', 'like', `${TAG}%`)).del();
  await db('audit_log').where((w) => w.where({ user_id: user.id }).orWhere('username', 'like', `${TAG}%`)).del();
  await db('otp_requests').where({ user_id: user.id }).del();
  await db('users').where({ id: user.id }).del();
  await db('user_types').where({ id: typeId }).del();
  await new Promise((x) => server.close(x));
  await db.destroy();
});

test('a managed user signs in on the agent domain and is refused (like a wrong password) on the admin domain', async () => {
  const ok = await login(AGENT_HOST, TAG);
  assert.equal(ok.s, 200); assert.ok(ok.b.pendingToken);
  const no = await login(ADMIN_HOST, TAG);
  assert.equal(no.s, 401); assert.equal(no.b.code, 'BAD_CREDENTIALS'); assert.equal(no.b.error, 'Invalid username or password'); assert.ok(!no.b.pendingToken);
  const wrong = await login(ADMIN_HOST, TAG, 'Wrong@1234'); // a real wrong password looks exactly the same
  assert.deepEqual(wrong.b, { error: no.b.error, code: no.b.code });
});

test('refusals are recorded as wrong_portal and never count towards the lock-out', async () => {
  const before1 = (await db('users').where({ id: user.id }).first('failed_login_attempts')).failed_login_attempts;
  for (let i = 0; i < 7; i += 1) assert.equal((await login(ADMIN_HOST, TAG)).s, 401); // more than the lock-out limit
  const u = await db('users').where({ id: user.id }).first('failed_login_attempts', 'locked_until');
  assert.equal(u.failed_login_attempts, before1); assert.equal(u.locked_until, null);
  const row = await db('login_history').where({ user_id: user.id, outcome: 'wrong_portal' }).orderBy('id', 'desc').first();
  assert.equal(row.reason, ADMIN_HOST);
  assert.ok(await db('audit_log').where({ user_id: user.id, event: 'login_wrong_portal' }).first());
  assert.equal((await login(AGENT_HOST, TAG)).s, 200, 'the right door still works');
});

test('a pending token from one domain cannot finish the sign-in on the other', async () => {
  const p = await login(AGENT_HOST, TAG);
  const bad = await call('POST', '/api/auth/verify-otp', { host: ADMIN_HOST, body: { pendingToken: p.b.pendingToken, otp: '123456' } });
  assert.equal(bad.s, 401);
  const good = await call('POST', '/api/auth/verify-otp', { host: AGENT_HOST, body: { pendingToken: p.b.pendingToken, otp: '123456' } });
  assert.equal(good.s, 200, JSON.stringify(good.b));
  // the access token: fine on the agent domain, refused on the admin domain
  assert.equal((await call('GET', '/api/me', { host: AGENT_HOST, token: good.b.accessToken })).s, 200);
  const other = await call('GET', '/api/me', { host: ADMIN_HOST, token: good.b.accessToken });
  assert.equal(other.s, 401); assert.equal(other.b.code, 'WRONG_PORTAL');
});

test('an admin token works on the admin domain and is refused on the agent domain', async () => {
  const t = signFor(admin);
  assert.equal((await call('GET', '/api/me', { host: ADMIN_HOST, token: t })).s, 200);
  assert.equal((await call('GET', '/api/me', { host: AGENT_HOST, token: t })).s, 401);
});

test('other host names (localhost, an IP) and an empty setting are not restricted by this rule', async () => {
  assert.equal((await call('GET', '/api/me', { host: 'localhost', token: signFor(admin) })).s, 200);
  assert.equal((await login(`localhost:${PORT}`, TAG)).s, 200);
  env.portals = { adminHosts: [], agentHosts: [] };
  assert.equal((await call('GET', '/api/me', { host: AGENT_HOST, token: signFor(admin) })).s, 200, 'no setting = no rule');
  env.portals = { adminHosts: [ADMIN_HOST], agentHosts: [AGENT_HOST] };
});
