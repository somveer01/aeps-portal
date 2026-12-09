'use strict';

const { cleanStr, safeCompare } = require('../utils/safe');
const env = require('../config/env');
const userRepo = require('../repositories/user.repo');
const auditRepo = require('../repositories/audit.repo');
const otpService = require('../services/otp.service');
const captchaService = require('../services/captcha.service');
const tokenService = require('../services/token.service');
const menuService = require('../services/menu.service');
const networkRepo = require('../repositories/network.repo');
const permission = require('../services/servicePermission.service');
const tracker = require('../services/loginTracker.service');
const geoUtil = require('../utils/geo');
const portal = require('../utils/portal');

const LOCATION_HELP = 'Location access is required to sign in. Please allow location when your browser or phone asks. If it was blocked: on a computer click the lock icon next to the address bar and set Location to Allow; on a phone open Settings and allow Location for this app or browser. Then try again.';

function maskMobile(mobile) {
  const s = String(mobile || '');
  if (s.length < 4) return '****';
  return `${'*'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
}

function clientMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}

// GET /api/auth/captcha -> { captchaId, svg }
function getCaptcha(req, res) {
  const { captchaId, svg } = captchaService.generate();
  res.json({ captchaId, svg });
}

// POST /api/auth/login  { username, password, captchaId, captcha }
async function login(req, res, next) {
  try {
    const { username = '', password = '', captchaId = '', captcha = '' } = req.body;
    const uname = cleanStr(username).trim();
    const pw = cleanStr(password);
    const meta = clientMeta(req);
    const ctx = tracker.context(req, req.body.geo, req.body.device); // location + device the app sent (Login History)

    if (!captchaService.verify(captchaId, captcha)) {
      await auditRepo.log({ username: uname, event: 'login_captcha_failed', ...meta });
      await tracker.record(ctx, { outcome: 'failed_captcha', usernameTried: uname });
      return res.status(400).json({ error: 'Incorrect captcha', code: 'BAD_CAPTCHA' });
    }

    // Location rule (Application Settings -> Login Security): in 'required' mode a sign-in without a real location is refused - before the
    // password is even looked at. Only enforced over HTTPS (a browser does not ask for location on plain http).
    const lm = await tracker.mode(req);
    if (lm.enforce && !geoUtil.hasLocation(ctx.geo)) {
      await auditRepo.log({ username: uname, event: 'login_location_required', detail: { status: ctx.geo.status }, ...meta });
      await tracker.record(ctx, { outcome: 'location_denied', usernameTried: uname, reason: ctx.geo.status });
      return res.status(403).json({ error: LOCATION_HELP, code: 'LOCATION_REQUIRED', locationStatus: ctx.geo.status });
    }

    const user = await userRepo.findActiveByUsername(uname);

    // Account lockout check (before password compare).
    if (user && user.locked_until && new Date(user.locked_until) > new Date()) {
      const mins = Math.ceil((new Date(user.locked_until) - new Date()) / 60000);
      await auditRepo.log({ userId: user.id, username: uname, event: 'login_blocked_locked', ...meta });
      await tracker.record(ctx, { outcome: 'blocked_locked', user, usernameTried: uname });
      return res.status(423).json({
        error: `Account locked due to too many failed attempts. Try again in ${mins} minute(s).`,
        code: 'ACCOUNT_LOCKED',
      });
    }

    const passwordOk = user ? await safeCompare(pw, user.password_hash) : false;
    if (!user || !passwordOk) {
      // Count the failure and lock the account if the threshold is reached.
      if (user) {
        const count = await userRepo.incrementFailedAttempts(user.id);
        if (count >= env.login.maxFailed) {
          const until = new Date(Date.now() + env.login.lockoutMinutes * 60000);
          await userRepo.lockUntil(user.id, until);
          await auditRepo.log({ userId: user.id, username: uname, event: 'account_locked', detail: { count }, ...meta });
        } else {
          await auditRepo.log({ userId: user.id, username: uname, event: 'login_failed', detail: { count }, ...meta });
        }
      } else {
        await auditRepo.log({ username: uname, event: 'login_failed_unknown_user', ...meta });
      }
      await tracker.record(ctx, { outcome: user ? 'failed_password' : 'unknown_user', user, usernameTried: uname });
      return res.status(401).json({ error: 'Invalid username or password', code: 'BAD_CREDENTIALS' });
    }

    // Right password, wrong door: the admin signs in only on the admin domain, everybody else only on the agent domain. The answer is the same as
    // for a wrong password (nobody learns the account exists or what it is), no OTP is sent and the failed-attempt counter is not touched.
    if (!portal.allowed(req, user.role)) {
      await auditRepo.log({ userId: user.id, username: uname, event: 'login_wrong_portal', detail: { host: portal.hostOf(req) }, ...meta });
      await tracker.record(ctx, { outcome: 'wrong_portal', user, usernameTried: uname, reason: portal.hostOf(req) });
      return res.status(401).json({ error: 'Invalid username or password', code: 'BAD_CREDENTIALS' });
    }

    // Password correct — clear any failed-attempt state.
    await userRepo.resetLoginState(user.id);

    const result = await otpService.issueOtp(user, 'login');
    if (!result.ok) {
      await tracker.record(ctx, { outcome: 'failed_otp', user, usernameTried: uname, reason: `otp_${result.reason}` });
      if (result.reason === 'daily_limit') {
        return res.status(429).json({
          error: `Daily OTP limit reached (${env.otp.dailyLimit}). Try again tomorrow.`,
          code: 'OTP_DAILY_LIMIT',
        });
      }
      return res.status(500).json({ error: 'Could not send OTP', code: 'OTP_SEND_FAILED' });
    }

    await auditRepo.log({ userId: user.id, username: uname, event: 'login_password_ok_otp_sent', ...meta });
    return res.json({
      pendingToken: tokenService.signPending(user.id, tracker.toClaims(ctx)),
      mobileMask: maskMobile(user.mobile),
      otpTtlMinutes: Math.round(env.otp.ttlSeconds / 60),
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/auth/verify-otp  { pendingToken, otp }
async function verifyOtp(req, res, next) {
  try {
    const { otp = '' } = req.body;
    if (typeof otp !== 'string' && typeof otp !== 'number') return res.status(400).json({ error: 'Enter the OTP', code: 'INVALID_INPUT' });
    const userId = req.pendingUserId;
    const pendingUser = await userRepo.findById(userId);
    if (pendingUser && !portal.allowed(req, pendingUser.role)) return res.status(401).json({ error: 'Please log in again', code: 'NO_USER' }); // a pending token from the other domain

    const meta = clientMeta(req);
    const ctx = tracker.fromClaims(req, req.pendingClaims); // the location / device from the password step (signed in the pending token)
    const result = await otpService.verifyOtp(userId, String(otp).trim(), 'login');
    if (!result.ok) {
      await tracker.record(ctx, { outcome: 'failed_otp', user: await userRepo.findById(userId), reason: result.reason });
      const map = {
        no_otp: ['No active OTP found. Please log in again.', 401],
        expired: ['OTP has expired. Please request a new one.', 401],
        too_many_attempts: ['Too many incorrect attempts. Please log in again.', 429],
        mismatch: [`Incorrect OTP. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? '' : 's'} left.`, 401],
      };
      const [msg, status] = map[result.reason] || ['OTP verification failed', 400];
      await auditRepo.log({ userId, event: 'otp_failed', detail: { reason: result.reason, attemptsLeft: result.attemptsLeft }, ...meta });
      return res.status(status).json({ error: msg, code: result.reason.toUpperCase(), attemptsLeft: result.attemptsLeft });
    }

    const user = await userRepo.findById(userId);
    await auditRepo.log({ userId, username: user.username, event: 'login_success', ...meta });
    await tracker.record(ctx, { outcome: 'success', user });
    await userRepo.markLoggedIn(userId); // last_login_at: only when the sign-in is complete
    return res.json({
      accessToken: tokenService.signAccess(user),
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role, mustChangePassword: !!user.must_change_password },
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/auth/resend-otp  { pendingToken }
async function resendOtp(req, res, next) {
  try {
    const user = await userRepo.findById(req.pendingUserId);
    if (!user) return res.status(401).json({ error: 'Please log in again', code: 'NO_USER' });
    await auditRepo.log({ userId: user.id, username: user.username, event: 'otp_resent', ...clientMeta(req) });

    const result = await otpService.issueOtp(user, 'login');
    if (!result.ok) {
      const msg =
        result.reason === 'daily_limit'
          ? `Daily OTP limit reached (${env.otp.dailyLimit}). Try again tomorrow.`
          : 'Could not resend OTP';
      return res.status(429).json({ error: msg, code: 'OTP_RESEND_FAILED' });
    }
    return res.json({ ok: true, otpTtlMinutes: Math.round(env.otp.ttlSeconds / 60) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/me
async function me(req, res, next) {
  try {
    const user = await userRepo.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    return res.json({
      user: { id: user.id, username: user.username, fullName: user.full_name, role: user.role, mobile: user.mobile, mustChangePassword: !!user.must_change_password },
    });
  } catch (err) {
    return next(err);
  }
}

// GET /api/menu -> dynamic menu tree (scoped to the caller's role)
async function menu(req, res, next) {
  try {
    // Managed users (retailers) get the retailer sidebar; admin gets the admin one.
    let scopes = ['admin', 'both'];
    if (req.user && req.user.userTypeId) {
      scopes = ['retailer', 'both'];
      // Distributors / master distributors also get the "My Network" menu.
      if (await networkRepo.canHaveDownline(req.user.userTypeId)) scopes.push('network');
    }
    let tree = await menuService.getMenuTree(scopes);
    // No service allowed (Service Permissions) -> no Services menu; e.g. distributors only manage their network.
    if (req.user && req.user.userTypeId && !(await permission.allowedServiceIds(req.user.id)).size) {
      const drop = (nodes) => nodes.filter((n) => n.route !== '/services').map((n) => ({ ...n, children: drop(n.children || []) }));
      tree = drop(tree);
    }
    return res.json({ menu: tree });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getCaptcha, login, verifyOtp, resendOtp, me, menu };
