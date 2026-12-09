'use strict';

// Location sent by the app at sign-in. It is untrusted client data (a VPN, a fake-GPS app or the browser's dev tools can change it), so it is
// only checked for shape and kept as a signal for the admin - it never gives anybody any permission.
const STATUSES = ['granted', 'denied', 'unavailable', 'timeout', 'insecure_context', 'not_asked'];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// -> { status, latitude, longitude, accuracy } ; coordinates are null unless the status is 'granted' AND they are real numbers on Earth.
function normalize(raw) {
  const g = raw && typeof raw === 'object' ? raw : {};
  let status = STATUSES.includes(g.status) ? g.status : 'not_asked';
  let latitude = num(g.lat ?? g.latitude);
  let longitude = num(g.lng ?? g.longitude);
  let accuracy = num(g.accuracy);
  const ok = Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    && !(latitude === 0 && longitude === 0); // "null island" = a default, not a place
  if (status === 'granted' && !ok) status = 'unavailable';
  if (status !== 'granted') { latitude = null; longitude = null; accuracy = null; } else {
    latitude = Math.round(latitude * 1e6) / 1e6; longitude = Math.round(longitude * 1e6) / 1e6;
    accuracy = Number.isFinite(accuracy) && accuracy >= 0 ? Math.min(Math.round(accuracy), 9999999) : null;
  }
  return { status, latitude, longitude, accuracy };
}

const hasLocation = (g) => !!g && g.status === 'granted' && g.latitude !== null && g.longitude !== null;

// Distance in km between two points (haversine).
function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude); const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// "Impossible travel": more than 50 km away AND it would take more than ~900 km/h (a plane) to get from the last login to this one.
function impossibleTravel(km, minutes) {
  if (!(km > 50)) return false;
  return km / Math.max(minutes, 1) * 60 > 900;
}

module.exports = { STATUSES, normalize, hasLocation, distanceKm, impossibleTravel };
