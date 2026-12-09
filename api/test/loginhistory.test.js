'use strict';

// Login History: every sign-in attempt is recorded with IP, device and the location the app sent; the location is checked for shape, travels
// signed inside the pending token, and (in 'required' mode, over HTTPS only) a sign-in without it is refused. The admin reads it in one list.
// Uses its own user / type, a stubbed captcha and the dev master OTP; everything is removed / restored afterwards.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const { db, startServer, api, adminUser, anyManagedUser, signFor } = require('./helper');
const env = require('../src/config/env');
const captcha = require('../src/services/captcha.service');
const settingsRepo = require('../src/repositories/settings.repo');
const repo = require('../src/repositories/loginHistory.repo');
const geo = require('../src/utils/geo');
const deviceInfo = require('../src/utils/deviceInfo');

const PORT = 3941;
const BASE = `http://localhost:${PORT}`;
const TAG = `lh${Date.now()}`;
const PASS = 'Test@1234';
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DELHI = { status: 'granted', lat: 28.6139, lng: 77.209, accuracy: 35 };
const MUMBAI = { status: 'granted', lat: 19.076, lng: 72.8777, accuracy: 20 };
let server; let user; let typeId; let A; let savedMode;
const saved = { master: env.devMasterOtp, nodeEnv: env.nodeEnv, enforce: env.loginLocation.enforceOnHttp, verify: captcha.verify };
let captchaOk = true;

const last = () => db('login_history').where({ user_id: user.id }).orderBy('id', 'desc').first();
// the newest row of an attempt by the name that was typed: finds rows that have no user too (bad captcha, location refused, unknown name)
const lastTried = (name = TAG) => db('login_history').where({ username_tried: name }).orderBy('id', 'desc').first();

async function signIn({ username = TAG, password = PASS, geo: g, device, ua = CHROME_WIN, verifyBody = {}, stopAtPassword = false } = {}) {
  const a = api(BASE, '');
  const login = await a.post('/api/auth/login', { username, password, captchaId: 'x', captcha: 'x', geo: g, device }, { 'User-Agent': ua });
  if (login.s !== 200 || stopAtPassword) return { login };
  const verify = await a.post('/api/auth/verify-otp', { pendingToken: login.b.pendingToken, otp: '123456', ...verifyBody }, { 'User-Agent': ua });
  return { login, verify };
}

before(async () => {
  server = await startServer(PORT);
  A = api(BASE, signFor(await adminUser()));
  const t = (await db('user_types').insert({ name: `${TAG} T` }).returning('id'))[0];
  typeId = typeof t === 'object' ? t.id : t;
  [user] = await db('users').insert({
    username: TAG, user_code: TAG, password_hash: await bcrypt.hash(PASS, 4), mobile: '9000000005', full_name: 'Login Hist', role: 'user', user_type_id: typeId, wallet_balance: 0, kyc_status: 'verified',
  }).returning(['id', 'username']);
  Object.assign(env, { devMasterOtp: '123456', nodeEnv: 'development' });
  env.loginLocation.enforceOnHttp = false;
  captcha.verify = () => captchaOk;
  savedMode = await settingsRepo.get('login_location_mode');
  await settingsRepo.set('login_location_mode', 'log');
});

after(async () => {
  Object.assign(env, { devMasterOtp: saved.master, nodeEnv: saved.nodeEnv }); env.loginLocation.enforceOnHttp = saved.enforce; captcha.verify = saved.verify;
  await settingsRepo.set('login_location_mode', savedMode || '');
  await db('login_history').where((w) => w.where({ user_id: user.id }).orWhere('username_tried', 'like', `${TAG}%`)).del();
  await db('audit_log').where((w) => w.where({ user_id: user.id }).orWhere('username', 'like', `${TAG}%`)).del();
  await db('otp_requests').where({ user_id: user.id }).del();
  await db('users').where({ id: user.id }).del();
  await db('user_types').where({ id: typeId }).del();
  await new Promise((x) => server.close(x));
  await db.destroy();
});

test('a complete sign-in is recorded with IP, device and location; last_login_at is stamped only after the OTP', async () => {
  assert.equal((await db('users').where({ id: user.id }).first('last_login_at')).last_login_at, null);
  const step = await signIn({ geo: DELHI, device: { platform: 'web', deviceId: 'device-aaaa-0001' }, stopAtPassword: true });
  assert.equal(step.login.s, 200);
  assert.equal((await db('users').where({ id: user.id }).first('last_login_at')).last_login_at, null, 'the password step alone does not stamp it');
  const r = await signIn({ geo: DELHI, device: { platform: 'web', deviceId: 'device-aaaa-0001' } });
  assert.equal(r.verify.s, 200, JSON.stringify(r.verify.b));
  assert.ok((await db('users').where({ id: user.id }).first('last_login_at')).last_login_at, 'stamped after the OTP');
  const row = await last();
  assert.equal(row.outcome, 'success');
  assert.deepEqual([Number(row.latitude), Number(row.longitude), row.accuracy_m, row.location_status], [28.6139, 77.209, 35, 'granted']);
  assert.deepEqual([row.browser, row.os, row.device_type, row.app_platform, row.device_id], ['Chrome 120', 'Windows', 'desktop', 'web', 'device-aaaa-0001']);
  assert.equal(row.new_device, false, 'the first sign-in is not a "new device"'); assert.equal(row.suspicious, false);
  assert.ok(row.ip, 'the IP is kept');
});

test('a new device and an impossible jump (Delhi -> Mumbai in minutes) are flagged; a normal next login is not', async () => {
  await signIn({ geo: MUMBAI, device: { platform: 'android', deviceId: 'device-bbbb-0002' }, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36' });
  const far = await last();
  assert.equal(far.new_device, true); assert.equal(far.suspicious, true);
  assert.ok(far.km_from_last > 1100 && far.km_from_last < 1250, `km ${far.km_from_last}`);
  assert.deepEqual([far.device_type, far.os, far.app_platform], ['mobile', 'Android 14', 'android']);
  await signIn({ geo: { ...MUMBAI, lat: 19.08 }, device: { platform: 'android', deviceId: 'device-bbbb-0002' } });
  const near = await last();
  assert.equal(near.new_device, false); assert.equal(near.suspicious, false); assert.ok(near.km_from_last < 5);
});

test('failed attempts are recorded too: wrong password, unknown user, wrong captcha, wrong OTP, locked account', async () => {
  await signIn({ password: 'Wrong@1234', geo: DELHI });
  const wrong = await last();
  assert.equal(wrong.outcome, 'failed_password'); assert.equal(Number(wrong.latitude), 28.6139, 'the location is kept on a failed attempt too');
  await signIn({ username: `${TAG}-nobody`, geo: DELHI });
  const unk = await lastTried(`${TAG}-nobody`);
  assert.equal(unk.outcome, 'unknown_user'); assert.equal(unk.user_id, null, 'an unknown user keeps the name that was tried');
  captchaOk = false; await signIn({ geo: DELHI }); captchaOk = true;
  assert.equal((await lastTried()).outcome, 'failed_captcha');
  // a wrong OTP (the dev master OTP is on, so there is no real OTP to match: "no_otp")
  const a = api(BASE, '');
  const pt = (await a.post('/api/auth/login', { username: TAG, password: PASS, captchaId: 'x', captcha: 'x', geo: DELHI }, {})).b.pendingToken;
  const bad = await a.post('/api/auth/verify-otp', { pendingToken: pt, otp: '000000' }, {});
  assert.equal(bad.s, 401);
  assert.equal((await last()).outcome, 'failed_otp');
  // a locked account
  await db('users').where({ id: user.id }).update({ locked_until: new Date(Date.now() + 600000) });
  const locked = await signIn({ geo: DELHI, stopAtPassword: true });
  await db('users').where({ id: user.id }).update({ locked_until: null, failed_login_attempts: 0 });
  assert.equal(locked.login.s, 423);
  assert.equal((await last()).outcome, 'blocked_locked');
});

test('the location is checked for shape: out-of-range, 0/0, text, denied-with-numbers and unknown status never store bad coordinates', async () => {
  const cases = [
    [{ status: 'granted', lat: 999, lng: 10 }, 'unavailable'],
    [{ status: 'granted', lat: 0, lng: 0 }, 'unavailable'],
    [{ status: 'granted', lat: 'abc', lng: 'x' }, 'unavailable'],
    [{ status: 'denied', lat: 28.6, lng: 77.2 }, 'denied'],
    [{ status: 'whatever', lat: 28.6, lng: 77.2 }, 'not_asked'],
    [undefined, 'not_asked'],
  ];
  for (const [g, status] of cases) {
    await signIn({ username: `${TAG}-shape`, geo: g }); // an unknown name: there is no account to lock
    const row = await lastTried(`${TAG}-shape`);
    assert.equal(row.location_status, status, JSON.stringify(g)); assert.equal(row.latitude, null); assert.equal(row.longitude, null);
  }
  assert.equal(geo.normalize({ status: 'granted', lat: 28.61394999, lng: 77.2090001, accuracy: 12.7 }).latitude, 28.61395);
});

test('the location travels signed inside the pending token: a different location sent at the OTP step is ignored', async () => {
  const r = await signIn({ geo: DELHI, verifyBody: { geo: MUMBAI } });
  assert.equal(r.verify.s, 200, JSON.stringify(r.login.b));
  const row = await last();
  assert.equal(row.outcome, 'success'); assert.equal(Number(row.latitude), 28.6139, 'the location from the password step');
});

test('modes: required (over HTTPS) refuses a sign-in without a location; log, off and required-over-plain-http let it through', async () => {
  await settingsRepo.set('login_location_mode', 'required');
  env.loginLocation.enforceOnHttp = true; // pretend this request came over HTTPS
  const refused = await signIn({ stopAtPassword: true });
  assert.equal(refused.login.s, 403); assert.equal(refused.login.b.code, 'LOCATION_REQUIRED'); assert.ok(!refused.login.b.pendingToken);
  assert.match(refused.login.b.error, /allow location/i);
  assert.equal((await lastTried()).outcome, 'location_denied');
  assert.equal((await signIn({ geo: { status: 'denied' }, stopAtPassword: true })).login.s, 403, 'denied is refused too');
  assert.equal((await signIn({ geo: DELHI, stopAtPassword: true })).login.s, 200, 'with a location it works');
  env.loginLocation.enforceOnHttp = false; // plain http: a browser cannot even ask, so it is not enforced
  assert.equal((await signIn({ stopAtPassword: true })).login.s, 200);
  env.loginLocation.enforceOnHttp = true;
  await settingsRepo.set('login_location_mode', 'log');
  assert.equal((await signIn({ stopAtPassword: true })).login.s, 200);
  await settingsRepo.set('login_location_mode', 'off');
  assert.equal((await signIn({ stopAtPassword: true })).login.s, 200);
  await settingsRepo.set('login_location_mode', 'log'); env.loginLocation.enforceOnHttp = false;
});

test('the admin settings accept only off / log / required and the public settings tell the app which one is on', async () => {
  assert.equal((await A.post('/api/settings/app', { login_location_mode: 'sometimes' })).s, 400);
  assert.equal((await A.post('/api/settings/app', { login_location_mode: 'required' })).s, 200);
  assert.equal((await A.get('/api/settings/public')).b.security.locationMode, 'required');
  await A.post('/api/settings/app', { login_location_mode: 'log' });
  assert.equal((await A.get('/api/settings/public')).b.security.locationMode, 'log');
});

test('GET /api/login-history: admin only; filters, totals and the grid work', async () => {
  const u = api(BASE, signFor(await anyManagedUser()));
  assert.equal((await u.get('/api/login-history')).s, 403);
  assert.equal((await api(BASE, '').get('/api/login-history')).s, 401);
  const all = await A.get(`/api/login-history?userId=${user.id}&pageSize=100`);
  assert.equal(all.s, 200, JSON.stringify(all.b));
  assert.ok(all.b.total >= 6);
  assert.equal(all.b.totals.success + all.b.totals.failed, all.b.total, 'totals cover the whole filter');
  const row = all.b.rows.find((x) => x.outcome === 'success' && x.latitude !== null);
  assert.equal(typeof row.latitude, 'number'); assert.equal(row.user_name, 'Login Hist'); assert.equal(row.user_code, TAG);
  const failed = await A.get(`/api/login-history?userId=${user.id}&outcome=failed&pageSize=100`);
  assert.ok(failed.b.rows.length > 0 && failed.b.rows.every((x) => x.outcome !== 'success'));
  assert.ok((await A.get(`/api/login-history?userId=${user.id}&location=given&pageSize=100`)).b.rows.every((x) => x.latitude !== null));
  assert.ok((await A.get(`/api/login-history?userId=${user.id}&flag=suspicious`)).b.total >= 1);
  assert.ok((await A.get(`/api/login-history?userId=${user.id}&flag=new_device`)).b.total >= 1);
  assert.ok((await A.get(`/api/login-history?f_user=${encodeURIComponent('Login Hist')}&pageSize=100`)).b.total >= 6, 'search by name');
  const dev = (await A.get(`/api/login-history?userId=${user.id}&f_device=Android&pageSize=100`)).b.rows; assert.ok(dev.length > 0 && dev.every((x) => /android/i.test(`${x.os} ${x.app_platform}`)));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  assert.ok((await A.get(`/api/login-history?userId=${user.id}&startDate=${today}&endDate=${today}`)).b.total >= 6, 'dates follow the Indian day');
  assert.equal((await A.get(`/api/login-history?userId=${user.id}&startDate=2000-01-01&endDate=2000-01-02`)).b.total, 0);
});

test('old rows are removed after the retention limit; recent ones stay', async () => {
  await db('login_history').insert([{ user_id: user.id, outcome: 'success', created_at: db.raw("now() - interval '800 days'") }, { user_id: user.id, outcome: 'success', created_at: db.raw("now() - interval '100 days'") }]);
  const removed = await repo.prune(730);
  assert.ok(removed >= 1);
  assert.equal((await db('login_history').where({ user_id: user.id }).whereRaw("created_at < now() - interval '700 days'")).length, 0);
  assert.ok((await db('login_history').where({ user_id: user.id }).whereRaw("created_at < now() - interval '90 days'")).length >= 1, 'the 100-day-old row stays');
});

test('browser / device recognition and the distance / impossible-travel rule', () => {
  const d = (ua, dev) => deviceInfo.describe(ua, dev);
  assert.deepEqual([d(CHROME_WIN).browser, d(CHROME_WIN).os, d(CHROME_WIN).deviceType], ['Chrome 120', 'Windows', 'desktop']);
  const iphone = d('Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1');
  assert.deepEqual([iphone.browser, iphone.os, iphone.deviceType], ['Safari 17', 'iOS 17', 'mobile']);
  assert.equal(d('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0').browser, 'Firefox 121');
  assert.equal(d('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0.0.0').browser, 'Edge 120');
  assert.deepEqual([d('okhttp/4.12.0').browser, d('okhttp/4.12.0').appPlatform], ['Mobile app', 'android']);
  assert.equal(d(CHROME_WIN, { deviceId: 'bad id!' }).deviceId, null, 'a malformed device id is ignored');
  const km = geo.distanceKm({ latitude: 28.6139, longitude: 77.209 }, { latitude: 19.076, longitude: 72.8777 });
  assert.ok(km > 1100 && km < 1200);
  assert.equal(geo.impossibleTravel(1150, 5), true); assert.equal(geo.impossibleTravel(1150, 300), false); assert.equal(geo.impossibleTravel(30, 1), false);
});
