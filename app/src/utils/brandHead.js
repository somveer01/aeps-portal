import { Platform } from 'react-native';
import { assetUrl } from '../api/client';

// Web only: put the app's own name in the browser tab and, when the admin uploaded a Favicon in Application Settings -> Branding & Logos,
// that picture as the tab icon. Without an upload the icon built into the web page (the AddMark mark) stays. Native apps ignore this.
export function applyBrandHead(app) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const a = app || {};
  document.title = a.appName || 'AEPS Portal';
  if (!a.favicon) return;
  const href = assetUrl(a.favicon);
  const type = /\.svg$/i.test(href) ? 'image/svg+xml' : /\.ico$/i.test(href) ? 'image/x-icon' : /\.jpe?g$/i.test(href) ? 'image/jpeg' : 'image/png';
  let link = document.querySelector('link[rel~="icon"]');
  if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
  link.type = type;
  link.href = href;
}
