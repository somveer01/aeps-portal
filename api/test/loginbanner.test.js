'use strict';

// The login cover: whatever picture the admin uploads, the stored cover has EXACTLY the login card's shape (1304 x 998), so the login page
// cannot break. The admin may choose the part to use (cropX / cropY / cropW / cropH, fractions of the picture); without a usable choice the
// middle is used; a picture that is too small, not a picture, or a request from a non-admin is refused. The setting is restored afterwards.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const settingsRepo = require('../src/repositories/settings.repo');
const { UPLOAD_DIR } = require('../src/middleware/upload');
const { db, startServer, adminUser, anyManagedUser, signFor } = require('./helper');

const PORT = 3940;
const BASE = `http://localhost:${PORT}`;
let server; let adminToken; let userToken; let before1; const made = [];

// a picture whose left part is red and right part is blue (or top green / bottom yellow)
const halves = (w, h, a, b, vertical = false) => sharp({ create: { width: w, height: h, channels: 3, background: a } })
  .composite([{ input: { create: { width: vertical ? w : Math.floor(w / 2), height: vertical ? Math.floor(h / 2) : h, channels: 3, background: b } },
    left: vertical ? 0 : Math.ceil(w / 2), top: vertical ? Math.ceil(h / 2) : 0 }]).png().toBuffer();

async function send(token, bytes, name = 'cover.png', type = 'image/png', fields = {}) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => fd.append(k, String(v)));
  if (bytes) fd.append('banner', new Blob([bytes], { type }), name);
  const r = await fetch(`${BASE}/api/settings/login-banner`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd });
  const b = await r.json().catch(() => ({}));
  if (b.loginBanner) made.push(path.join(UPLOAD_DIR, path.basename(b.loginBanner)));
  return { s: r.status, b };
}
const pixel = async (rel, fx, fy) => {
  const { data, info } = await sharp(path.join(UPLOAD_DIR, path.basename(rel))).raw().toBuffer({ resolveWithObject: true });
  const i = (Math.floor(fy * (info.height - 1)) * info.width + Math.floor(fx * (info.width - 1))) * info.channels;
  return { r: data[i], g: data[i + 1], b: data[i + 2] };
};
const isRed = (p) => p.r > 200 && p.g < 70 && p.b < 70;
const isBlue = (p) => p.b > 200 && p.r < 70 && p.g < 70;

before(async () => {
  server = await startServer(PORT);
  adminToken = signFor(await adminUser());
  userToken = signFor(await anyManagedUser());
  before1 = await settingsRepo.get('login_banner');
});

after(async () => {
  await settingsRepo.set('login_banner', before1 || '');
  made.forEach((f) => { try { fs.unlinkSync(f); } catch (e) { /* already gone */ } });
  await new Promise((x) => server.close(x));
  await db.destroy();
});

test('a wide picture without a chosen part: the middle, cut to exactly 1304 x 998 (webp), the raw upload is not kept', async () => {
  const r = await send(adminToken, await halves(2000, 1000, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }));
  assert.equal(r.s, 200, JSON.stringify(r.b));
  assert.match(r.b.loginBanner, /-cover\.webp$/);
  const meta = await sharp(path.join(UPLOAD_DIR, path.basename(r.b.loginBanner))).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [1304, 998, 'webp']);
  assert.ok(isRed(await pixel(r.b.loginBanner, 0.05, 0.5)) && isBlue(await pixel(r.b.loginBanner, 0.95, 0.5)), 'both halves are in the middle part');
  assert.equal(await settingsRepo.get('login_banner'), r.b.loginBanner, 'saved as the login banner');
  const stem = path.basename(r.b.loginBanner, '-cover.webp');
  assert.ok(!fs.readdirSync(UPLOAD_DIR).some((f) => f.startsWith(stem) && !f.endsWith('-cover.webp')), 'only the cut picture is kept');
});

test('the part the admin chose is the part that is used', async () => {
  // the right-hand blue area: 40% of the width = 800 px, 61.2% of the height = 612 px (the cover\'s shape)
  const r = await send(adminToken, await halves(2000, 1000, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }), 'c.png', 'image/png', { cropX: 0.55, cropY: 0.1, cropW: 0.4, cropH: 0.612 });
  assert.equal(r.s, 200, JSON.stringify(r.b));
  assert.ok(isBlue(await pixel(r.b.loginBanner, 0.05, 0.5)) && isBlue(await pixel(r.b.loginBanner, 0.95, 0.5)), 'all blue: the chosen part');
  const left = await send(adminToken, await halves(2000, 1000, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }), 'c.png', 'image/png', { cropX: 0.05, cropY: 0.1, cropW: 0.4, cropH: 0.612 });
  assert.ok(isRed(await pixel(left.b.loginBanner, 0.5, 0.5)), 'the left-hand part is red');
});

test('a chosen part of another shape, or nonsense, falls back to the middle - the result is still 1304 x 998', async () => {
  const img = await halves(2000, 1000, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 });
  for (const fields of [{ cropX: 0, cropY: 0, cropW: 0.5, cropH: 0.5 }, { cropX: 'abc', cropY: 0, cropW: 1, cropH: 1 }, { cropX: 0.9, cropY: 0, cropW: 0.5, cropH: 0.5 }, { cropX: -1, cropY: 0, cropW: 1, cropH: 1 }]) {
    const r = await send(adminToken, img, 'c.png', 'image/png', fields);
    assert.equal(r.s, 200, JSON.stringify(fields));
    const m = await sharp(path.join(UPLOAD_DIR, path.basename(r.b.loginBanner))).metadata();
    assert.deepEqual([m.width, m.height], [1304, 998], JSON.stringify(fields));
  }
});

test('a tall picture is cut to the same shape; a jpeg works too', async () => {
  const tall = await halves(1000, 3000, { r: 0, g: 160, b: 0 }, { r: 250, g: 220, b: 0 }, true);
  const r = await send(adminToken, tall);
  assert.equal(r.s, 200, JSON.stringify(r.b));
  const m = await sharp(path.join(UPLOAD_DIR, path.basename(r.b.loginBanner))).metadata();
  assert.deepEqual([m.width, m.height], [1304, 998]);
  const jpg = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#123456' } }).jpeg().toBuffer();
  const j = await send(adminToken, jpg, 'c.jpg', 'image/jpeg');
  assert.equal(j.s, 200, JSON.stringify(j.b));
});

test('too small, not a picture, nothing sent, not an admin: refused, and the saved banner stays as it was', async () => {
  const keep = await settingsRepo.get('login_banner');
  const small = await send(adminToken, await sharp({ create: { width: 400, height: 300, channels: 3, background: '#ff0000' } }).png().toBuffer());
  assert.equal(small.s, 400); assert.equal(small.b.code, 'IMAGE_TOO_SMALL');
  const tallThin = await send(adminToken, await halves(600, 1800, { r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, true));
  assert.equal(tallThin.s, 400, 'the part used is only 600px wide');
  const text = await send(adminToken, Buffer.from('this is not a picture at all, just some text'), 'x.png', 'image/png');
  assert.equal(text.s, 400);
  assert.equal((await send(adminToken, null)).s, 400, 'no file');
  assert.equal((await send(userToken, await halves(2000, 1000, { r: 1, g: 1, b: 1 }, { r: 2, g: 2, b: 2 }))).s, 403, 'a managed user may not');
  assert.equal((await send('', await halves(2000, 1000, { r: 1, g: 1, b: 1 }, { r: 2, g: 2, b: 2 }))).s, 401, 'a visitor may not');
  assert.equal(await settingsRepo.get('login_banner'), keep);
});
