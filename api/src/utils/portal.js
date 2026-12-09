'use strict';

const env = require('../config/env');

// Which panel a request came to, by the domain it used: admin.<domain> is for the admin only, agent.<domain> for every other user.
// Set ADMIN_HOSTS / AGENT_HOSTS (comma lists, e.g. admin.example.com). Both empty = no rule (local development, a single domain).
const hostOf = (req) => String(req.get('host') || '').toLowerCase().replace(/:\d+$/, '');

function portalOf(req) {
  const h = hostOf(req);
  if (!h) return null;
  if (env.portals.adminHosts.includes(h)) return 'admin';
  if (env.portals.agentHosts.includes(h)) return 'agent';
  return null;
}

// May this account (by role) use the domain the request came to? An unknown domain is not restricted here (nginx decides which names are served).
function allowed(req, role) {
  const p = portalOf(req);
  if (!p) return true;
  return p === 'admin' ? role === 'admin' : role !== 'admin';
}

module.exports = { hostOf, portalOf, allowed };
