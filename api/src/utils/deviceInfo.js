'use strict';

// What kind of browser / device a request came from, read from the User-Agent text (and the platform the app says it runs on).
// Plain pattern matching - no package. Anything it does not recognise is simply "Unknown".
const PLATFORMS = ['web', 'ios', 'android'];

function browserOf(ua) {
  const m = (re) => { const x = ua.match(re); return x ? x[1].split('.')[0] : ''; };
  if (/Edg(e|A|iOS)?\//.test(ua)) return `Edge ${m(/Edg(?:e|A|iOS)?\/([\d.]+)/)}`.trim();
  if (/OPR\/|Opera/.test(ua)) return `Opera ${m(/OPR\/([\d.]+)/)}`.trim();
  if (/SamsungBrowser\//.test(ua)) return `Samsung Internet ${m(/SamsungBrowser\/([\d.]+)/)}`.trim();
  if (/Firefox\/|FxiOS\//.test(ua)) return `Firefox ${m(/(?:Firefox|FxiOS)\/([\d.]+)/)}`.trim();
  if (/CriOS\/|Chrome\//.test(ua)) return `Chrome ${m(/(?:CriOS|Chrome)\/([\d.]+)/)}`.trim();
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return `Safari ${m(/Version\/([\d.]+)/)}`.trim();
  if (/okhttp|Expo|CFNetwork|Dalvik/i.test(ua)) return 'Mobile app';
  return 'Unknown';
}

function osOf(ua) {
  if (/Windows NT/.test(ua)) return 'Windows';
  if (/Android/.test(ua)) return `Android ${(ua.match(/Android ([\d.]+)/) || [])[1] || ''}`.trim();
  if (/iPhone|iPad|iPod/.test(ua)) return `iOS ${(((ua.match(/OS ([\d_]+)/) || [])[1]) || '').replace(/_/g, '.').split('.')[0]}`.trim();
  if (/Mac OS X|Macintosh/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Unknown';
}

function typeOf(ua) {
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/.test(ua)) return 'mobile';
  return 'desktop';
}

// -> { browser, os, deviceType, appPlatform, deviceId }
function describe(userAgent, device) {
  const ua = String(userAgent || '');
  const d = device && typeof device === 'object' ? device : {};
  const appPlatform = PLATFORMS.includes(d.platform) ? d.platform : (/okhttp/i.test(ua) ? 'android' : (/CFNetwork/i.test(ua) ? 'ios' : 'web'));
  const id = String(d.deviceId || '');
  return {
    browser: browserOf(ua).slice(0, 60), os: osOf(ua).slice(0, 60), deviceType: typeOf(ua), appPlatform,
    deviceId: /^[A-Za-z0-9-]{8,64}$/.test(id) ? id : null, // a random id made by the app; anything else is ignored
  };
}

module.exports = { describe, PLATFORMS };
