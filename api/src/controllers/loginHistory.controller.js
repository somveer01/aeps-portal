'use strict';

const { parseGrid } = require('../utils/gridQuery');
const repo = require('../repositories/loginHistory.repo');

const clean = (v) => String(v || '').trim();
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(clean(v)) ? clean(v) : null);
const OUTCOMES = ['success', 'failed', 'failed_password', 'unknown_user', 'failed_captcha', 'failed_otp', 'blocked_locked', 'location_denied', 'wrong_portal'];

// GET /api/login-history (admin): who signed in (or tried to), when, from which IP / device and the location the browser or phone gave.
//   ?startDate&endDate &userId &userTypeId &outcome (success | failed | one reason) &location (given | missing) &flag (new_device | suspicious)
//   + the grid's sort / filters and page / pageSize. Returns { rows, total, totals, page, pageSize }.
async function list(req, res, next) {
  try {
    const q = req.query;
    const f = {
      startDate: isoDate(q.startDate), endDate: isoDate(q.endDate),
      userId: q.userId ? parseInt(q.userId, 10) || null : null, userTypeId: q.userTypeId ? parseInt(q.userTypeId, 10) || null : null,
      outcome: OUTCOMES.includes(q.outcome) ? q.outcome : null,
      location: ['given', 'missing'].includes(q.location) ? q.location : null,
      flag: ['new_device', 'suspicious'].includes(q.flag) ? q.flag : null,
      page: Math.max(1, parseInt(q.page, 10) || 1), pageSize: Math.min(100, Math.max(1, parseInt(q.pageSize, 10) || 10)),
      grid: parseGrid(q, repo.GRID),
    };
    const r = await repo.list(f);
    const rows = r.rows.map((x) => ({ ...x, latitude: x.latitude === null ? null : Number(x.latitude), longitude: x.longitude === null ? null : Number(x.longitude) }));
    return res.json({ rows, total: r.total, totals: r.totals, page: f.page, pageSize: f.pageSize });
  } catch (e) { return next(e); }
}

module.exports = { list };
