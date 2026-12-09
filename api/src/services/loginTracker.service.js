'use strict';

const env = require('../config/env');
const settingsRepo = require('../repositories/settings.repo');
const loginHistory = require('../repositories/loginHistory.repo');
const geoUtil = require('../utils/geo');
const deviceInfo = require('../utils/deviceInfo');

/**
 * Login History + location at sign-in. The sign-in controller calls this; it never throws into the sign-in path.
 *   context(req, geo, device)  -> what we know about this attempt (ip, browser, device, location)
 *   mode(req)                  -> { mode: off | log | required, enforce }   (enforce = really block when there is no location)
 *   record(ctx, { outcome, ... }) -> one login_history row (for a success also: new device / distance from the last login)
 *
 * Location is only enforced over HTTPS: a browser does not even ask for the location on plain http, so enforcing it there would lock everybody out.
 */
const MODES = ['off', 'log', 'required'];

function context(req, geo, device) {
  const g = geoUtil.normalize(geo);
  const d = deviceInfo.describe(req.get('user-agent'), device);
  return { ip: req.ip || null, userAgent: req.get('user-agent') || null, secure: !!req.secure, geo: g, device: d };
}

async function mode(req) {
  let m = null;
  try { m = await settingsRepo.get('login_location_mode'); } catch { /* fall back to the environment */ }
  if (!MODES.includes(m)) m = MODES.includes(env.loginLocation.mode) ? env.loginLocation.mode : 'log';
  const https = !!req.secure || env.loginLocation.enforceOnHttp;
  return { mode: m, enforce: m === 'required' && https };
}

async function record(ctx, { outcome, user = null, usernameTried = null, reason = null }) {
  try {
    const row = {
      user_id: user ? user.id : null,
      username_tried: usernameTried ? String(usernameTried).slice(0, 120) : (user ? user.username : null),
      outcome, reason: reason ? String(reason).slice(0, 80) : null,
      ip: ctx.ip ? String(ctx.ip).slice(0, 64) : null, user_agent: ctx.userAgent ? String(ctx.userAgent).slice(0, 300) : null,
      browser: ctx.device.browser, os: ctx.device.os, device_type: ctx.device.deviceType, app_platform: ctx.device.appPlatform, device_id: ctx.device.deviceId,
      secure_connection: ctx.secure,
      location_status: ctx.geo.status, latitude: ctx.geo.latitude, longitude: ctx.geo.longitude, accuracy_m: ctx.geo.accuracy,
    };
    if (outcome === 'success' && user) {
      const last = await loginHistory.lastSuccess(user.id);
      if (last) {
        // a device this user has not signed in from before (the very first login is not "new")
        if (ctx.device.deviceId && !(await loginHistory.hasSuccessWithDevice(user.id, ctx.device.deviceId))) row.new_device = true;
        if (geoUtil.hasLocation(ctx.geo) && last.latitude !== null && last.longitude !== null) {
          const km = geoUtil.distanceKm({ latitude: Number(last.latitude), longitude: Number(last.longitude) }, ctx.geo);
          row.km_from_last = Math.round(km);
          row.suspicious = geoUtil.impossibleTravel(km, (Date.now() - new Date(last.created_at).getTime()) / 60000);
        }
      }
    }
    await loginHistory.record(row);
  } catch (e) { console.error('login tracking failed:', e.message); } // eslint-disable-line no-console
}

// the signed claims carried inside the pending token (so the location cannot be swapped between the password step and the OTP step)
const toClaims = (ctx) => ({ g: { s: ctx.geo.status, la: ctx.geo.latitude, lo: ctx.geo.longitude, ac: ctx.geo.accuracy }, d: { p: ctx.device.appPlatform, i: ctx.device.deviceId } });
function fromClaims(req, claims) {
  const c = claims || {};
  const g = c.g || {}; const d = c.d || {};
  return context(req, { status: g.s, lat: g.la, lng: g.lo, accuracy: g.ac }, { platform: d.p, deviceId: d.i });
}

module.exports = { context, mode, record, toClaims, fromClaims, MODES };
