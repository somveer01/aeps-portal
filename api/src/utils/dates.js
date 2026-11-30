'use strict';

// "Today" and "what hour is it" in the app's own timezone (India by default, env.timeZone) - never the server's own clock zone.
// Date strings are YYYY-MM-DD, the same form the report filters use.
const env = require('../config/env');

const parts = new Intl.DateTimeFormat('en-GB', { timeZone: env.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const read = (now) => Object.fromEntries(parts.formatToParts(now).map((p) => [p.type, p.value]));

const today = (now = new Date()) => { const p = read(now); return `${p.year}-${p.month}-${p.day}`; };
// the date n days before today
const daysAgo = (n, now = new Date()) => {
  const d = new Date(`${today(now)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const hourNow = (now = new Date()) => Number(read(now).hour);

module.exports = { today, daysAgo, hourNow };
