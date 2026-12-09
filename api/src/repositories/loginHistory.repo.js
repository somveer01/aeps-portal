'use strict';

const db = require('../config/db');
const { applyGridFilters, applyGridSort, DATE_COL } = require('../utils/gridQuery');

const TABLE = 'login_history';

// Sortable / filterable grid columns of the Login History screen.
const GRID = {
  created_at: DATE_COL('x.created_at'),
  user: { sort: 'u.full_name', filter: "concat_ws(' ', u.full_name, u.user_code, u.username, x.username_tried)" },
  outcome: { sort: 'x.outcome', filter: "concat_ws(' ', x.outcome, x.reason, case when x.outcome = 'success' then 'success successful' else 'failed unsuccessful' end)" },
  ip: 'x.ip',
  device: { sort: 'x.browser', filter: "concat_ws(' ', x.browser, x.os, x.device_type, x.app_platform)" },
  location: { sort: 'x.location_status', filter: "concat_ws(' ', x.location_status, x.latitude, x.longitude)" },
};

const joins = () => db(`${TABLE} as x`).leftJoin('users as u', 'u.id', 'x.user_id').leftJoin('user_types as ut', 'ut.id', 'u.user_type_id');

function applyFilters(qb, f) {
  if (f.startDate) qb.whereRaw('x.created_at::date >= ?', [f.startDate]);
  if (f.endDate) qb.whereRaw('x.created_at::date <= ?', [f.endDate]);
  if (f.userId) qb.where('x.user_id', f.userId);
  if (f.userTypeId) qb.where('u.user_type_id', f.userTypeId);
  if (f.outcome === 'failed') qb.whereNot('x.outcome', 'success');
  else if (f.outcome) qb.where('x.outcome', f.outcome);
  if (f.location === 'given') qb.whereNotNull('x.latitude');
  else if (f.location === 'missing') qb.whereNull('x.latitude');
  if (f.flag === 'new_device') qb.where('x.new_device', true);
  else if (f.flag === 'suspicious') qb.where('x.suspicious', true);
}

module.exports = {
  GRID,

  /** Write one row. Never throws into the sign-in path: a failed write is logged and swallowed (like audit_log). */
  async record(row) {
    try { await db(TABLE).insert(row); } catch (e) { console.error('login_history write failed:', e.message); } // eslint-disable-line no-console
  },

  /** The user's previous successful login (for the distance / new-device checks). */
  lastSuccess(userId) {
    return db(TABLE).where({ user_id: userId, outcome: 'success' }).orderBy('id', 'desc').first('created_at', 'latitude', 'longitude', 'device_id');
  },
  async hasSuccessWithDevice(userId, deviceId) {
    return !!(await db(TABLE).where({ user_id: userId, outcome: 'success', device_id: deviceId }).first('id'));
  },
  async hasAnySuccess(userId) {
    return !!(await db(TABLE).where({ user_id: userId, outcome: 'success' }).first('id'));
  },

  /** The admin's list: page + totals over the WHOLE filter. */
  async list(f) {
    const where = (qb) => { applyFilters(qb, f); applyGridFilters(qb, f.grid); };
    const total = Number((await joins().where(where).count('x.id as c').first()).c);
    const q = joins().where(where).select('x.*', 'u.full_name as user_name', 'u.user_code', 'u.username as user_username', 'ut.name as user_type_name');
    applyGridSort(q, f.grid, 'x.id', 'desc');
    const rows = await q.limit(f.pageSize).offset((f.page - 1) * f.pageSize);
    const t = await joins().where(where).first(
      db.raw("count(*) filter (where x.outcome = 'success')::int as success"),
      db.raw("count(*) filter (where x.outcome <> 'success')::int as failed"),
      db.raw('count(*) filter (where x.latitude is null)::int as location_missing'),
      db.raw('count(*) filter (where x.new_device)::int as new_devices'),
      db.raw('count(*) filter (where x.suspicious)::int as suspicious'));
    return { rows, total, totals: { success: t.success, failed: t.failed, locationMissing: t.location_missing, newDevices: t.new_devices, suspicious: t.suspicious } };
  },

  /** Old rows are removed after `days` days (a retention limit for personal data). Returns how many. */
  prune(days) {
    return db(TABLE).whereRaw("created_at < now() - (? || ' days')::interval", [String(Math.max(1, Math.floor(days)))]).del();
  },
};
