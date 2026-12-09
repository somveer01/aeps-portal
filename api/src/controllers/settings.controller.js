'use strict';

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const env = require('../config/env');
const settingsRepo = require('../repositories/settings.repo');
const { UPLOAD_DIR } = require('../middleware/upload');
const { paletteFromFile } = require('../services/logoColors.service');

const LOGIN_BANNER_KEY = 'login_banner';
const THEME_PRIMARY_KEY = 'theme_primary';
const THEME_SECONDARY_KEY = 'theme_secondary';
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const UPLOAD_PATH = /^\/uploads\/[\w.-]+$/;

// Whitelisted Application Settings keys with their types.
const APP_SETTINGS = {
  app_name: 'text',
  user_id_prefix: 'text',
  support_contact: 'text',
  support_email: 'text',
  web_logo: 'path',
  mobile_logo: 'path',
  logo_icon: 'path',
  app_loader: 'path',
  favicon: 'path',
  onboarding_charge: 'number',
  penny_drop_charge: 'number',
  enable_sms_otp: 'enum',
  enable_email_otp: 'enum',
  theme_primary: 'color',
  theme_secondary: 'color',
  layout_style: 'layout',
  login_location_mode: 'locmode', // off | log | required (see loginTracker.service)
  cert_signature: 'path',
  cert_issuer_name: 'text',
  cert_issuer_designation: 'text',
  cert_terms: 'longtext',
  about_us: 'longtext',
  help: 'longtext',
  privacy_policy: 'longtext',
};
const ENUM_VALUES = ['activate', 'deactivate'];
const LAYOUTS = ['classic', 'modern']; // app look; empty = classic
const LOCATION_MODES = ['off', 'log', 'required'];

// GET /api/settings/public  (no auth) -> values the app/login screen needs
async function getPublic(req, res, next) {
  try {
    const [loginBanner, themePrimary, themeSecondary, appName, supportContact, supportEmail, webLogo, mobileLogo, logoIcon, favicon, layout, locationMode] = await Promise.all([
      settingsRepo.get(LOGIN_BANNER_KEY), settingsRepo.get(THEME_PRIMARY_KEY), settingsRepo.get(THEME_SECONDARY_KEY),
      settingsRepo.get('app_name'), settingsRepo.get('support_contact'), settingsRepo.get('support_email'),
      settingsRepo.get('web_logo'), settingsRepo.get('mobile_logo'), settingsRepo.get('logo_icon'), settingsRepo.get('favicon'),
      settingsRepo.get('layout_style'), settingsRepo.get('login_location_mode'),
    ]);
    return res.json({
      loginBanner: loginBanner || null,
      theme: { primary: themePrimary || null, secondary: themeSecondary || null, layout: LAYOUTS.includes(layout) ? layout : 'classic' },
      app: {
        appName: appName || null, supportContact: supportContact || null, supportEmail: supportEmail || null,
        webLogo: webLogo || null, mobileLogo: mobileLogo || null, logoIcon: logoIcon || null, favicon: favicon || null,
      },
      // whether the sign-in asks for / needs the location (the login screen shows its notice from this)
      security: { locationMode: LOCATION_MODES.includes(locationMode) ? locationMode : (LOCATION_MODES.includes(env.loginLocation.mode) ? env.loginLocation.mode : 'log') },
    });
  } catch (err) {
    return next(err);
  }
}

// GET /api/settings/app  (admin) -> all application settings
async function getApp(req, res, next) {
  try {
    const keys = Object.keys(APP_SETTINGS);
    const values = await Promise.all(keys.map((k) => settingsRepo.get(k)));
    const out = {};
    keys.forEach((k, i) => { out[k] = values[i] ?? ''; });
    return res.json({ settings: out });
  } catch (err) {
    return next(err);
  }
}

// POST /api/settings/app  (admin) -> save whitelisted keys
async function saveApp(req, res, next) {
  try {
    const body = req.body || {};
    const toSave = [];
    for (const [key, type] of Object.entries(APP_SETTINGS)) {
      if (body[key] === undefined) continue;
      let val = body[key];
      if (type === 'color') {
        val = String(val).trim();
        if (val && !HEX.test(val)) return res.status(400).json({ error: `${key} must be a valid hex color`, code: 'INVALID_COLOR' });
      } else if (type === 'number') {
        const n = Number(val);
        if (val !== '' && (Number.isNaN(n) || n < 0)) return res.status(400).json({ error: `${key} must be a non-negative number`, code: 'INVALID_NUMBER' });
        val = val === '' ? '' : String(n);
      } else if (type === 'enum') {
        val = String(val).toLowerCase().trim();
        if (val && !ENUM_VALUES.includes(val)) return res.status(400).json({ error: `${key} must be activate/deactivate`, code: 'INVALID_ENUM' });
      } else if (type === 'locmode') {
        val = String(val).toLowerCase().trim();
        if (val && !LOCATION_MODES.includes(val)) return res.status(400).json({ error: 'login_location_mode must be off, log or required', code: 'INVALID_MODE' });
      } else if (type === 'layout') {
        val = String(val).toLowerCase().trim();
        if (val && !LAYOUTS.includes(val)) return res.status(400).json({ error: 'layout_style must be classic or modern', code: 'INVALID_LAYOUT' });
      } else if (type === 'path') {
        val = String(val).trim();
        if (val && !UPLOAD_PATH.test(val)) val = ''; // ignore non-upload paths
      } else {
        val = String(val);
        const cap = type === 'longtext' ? 20000 : 255;
        if (val.length > cap) return res.status(400).json({ error: `${key} is too long`, code: 'TOO_LONG' });
      }
      toSave.push([key, val]);
    }
    for (const [k, v] of toSave) await settingsRepo.set(k, v);
    return res.json({ ok: true, saved: toSave.length });
  } catch (err) {
    return next(err);
  }
}

// POST /api/settings/theme  (admin)  { primary, secondary }
async function saveTheme(req, res, next) {
  try {
    const primary = String(req.body.primary || '').trim();
    const secondary = String(req.body.secondary || '').trim();
    if (!HEX.test(primary) || !HEX.test(secondary)) {
      return res.status(400).json({ error: 'Colors must be valid hex (e.g. #1e3a8a)', code: 'INVALID_COLOR' });
    }
    await settingsRepo.set(THEME_PRIMARY_KEY, primary);
    await settingsRepo.set(THEME_SECONDARY_KEY, secondary);
    return res.json({ theme: { primary, secondary } });
  } catch (err) {
    return next(err);
  }
}

// The login card gives its cover exactly this shape (app/src/utils/brand.js COVER: keep the numbers the same). Every uploaded cover is cut to
// it here, so the login page cannot be broken by an image of another shape - whichever client sent it.
const COVER = { width: 1304, height: 998, minCropWidth: 650 };
const frac = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// The picture, cut to the cover shape: the part the admin chose in the cropper (cropX / cropY / cropW / cropH as fractions 0..1 of the
// picture) or, without a usable choice, the middle. Returns a webp Buffer. Throws { status: 400 } for an unreadable or too small picture.
async function coverBuffer(file, body) {
  let upright;
  try { upright = await sharp(file, { failOn: 'error' }).rotate().toBuffer({ resolveWithObject: true }); } // .rotate() = follow the photo's own orientation
  catch (e) { throw Object.assign(new Error('That file is not a readable image.'), { status: 400, code: 'INVALID_IMAGE' }); }
  const { width: W, height: H } = upright.info;
  let rect = null;
  const x = frac(body.cropX); const y = frac(body.cropY); const w = frac(body.cropW); const h = frac(body.cropH);
  if ([x, y, w, h].every((v) => v !== null) && x >= 0 && y >= 0 && w > 0.01 && h > 0.01 && x + w <= 1.001 && y + h <= 1.001) {
    rect = { left: Math.round(x * W), top: Math.round(y * H), width: Math.max(1, Math.round(w * W)), height: Math.max(1, Math.round(h * H)) };
    rect.width = Math.min(rect.width, W - rect.left); rect.height = Math.min(rect.height, H - rect.top);
    // the chosen part must have the cover's shape (a client that sends another shape gets the middle of the picture instead)
    if (Math.abs(rect.width / rect.height - COVER.width / COVER.height) > 0.03) rect = null;
  }
  if (!rect) { // the biggest part of the cover's shape from the middle
    const wide = W / H > COVER.width / COVER.height;
    const width = wide ? Math.round(H * COVER.width / COVER.height) : W;
    const height = wide ? H : Math.round(W * COVER.height / COVER.width);
    rect = { left: Math.floor((W - width) / 2), top: Math.floor((H - height) / 2), width, height };
  }
  if (rect.width < COVER.minCropWidth) {
    throw Object.assign(new Error(`The picture is too small: the part used is only ${rect.width}px wide, at least ${COVER.minCropWidth}px is needed.`), { status: 400, code: 'IMAGE_TOO_SMALL' });
  }
  return sharp(upright.data).extract(rect).resize(COVER.width, COVER.height, { fit: 'fill', kernel: 'lanczos3' }).webp({ quality: 88 }).toBuffer();
}

// POST /api/settings/login-banner  (admin, multipart field "banner" + optional cropX / cropY / cropW / cropH)
async function uploadLoginBanner(req, res, next) {
  const original = req.file && req.file.path;
  try {
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
    const out = await coverBuffer(original, req.body || {});
    const name = `${path.basename(req.file.filename, path.extname(req.file.filename))}-cover.webp`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), out);
    const relPath = `/uploads/${name}`;
    await settingsRepo.set(LOGIN_BANNER_KEY, relPath);
    return res.json({ loginBanner: relPath, width: COVER.width, height: COVER.height });
  } catch (err) {
    return next(err);
  } finally {
    if (original) fs.unlink(original, () => {}); // only the cut picture is kept
  }
}

// DELETE /api/settings/login-banner (admin) -> revert to default
async function clearLoginBanner(req, res, next) {
  try {
    await settingsRepo.set(LOGIN_BANNER_KEY, '');
    return res.json({ loginBanner: null });
  } catch (err) {
    return next(err);
  }
}

// POST /api/settings/logo-colors  (admin)  { path: '/uploads/...' } -> { primary, secondary, palette } picked from the logo
// (nulls when the logo has no real colour). Only an already uploaded file is read, never an arbitrary path.
async function logoColors(req, res, next) {
  try {
    const p = String((req.body && req.body.path) || '').trim();
    if (!UPLOAD_PATH.test(p) || p.includes('..')) return res.status(400).json({ error: 'Choose an uploaded logo', code: 'INVALID_PATH' });
    const file = path.join(UPLOAD_DIR, path.basename(p));
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Logo file not found', code: 'NOT_FOUND' });
    try {
      return res.json(await paletteFromFile(file));
    } catch {
      return res.status(400).json({ error: 'This file is not an image the server can read', code: 'INVALID_IMAGE' });
    }
  } catch (err) {
    return next(err);
  }
}

module.exports = { getPublic, getApp, saveApp, saveTheme, uploadLoginBanner, clearLoginBanner, logoColors };
