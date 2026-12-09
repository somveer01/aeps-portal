import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Linking, Pressable } from 'react-native';
import { Card, Button, Alert, Select, DateField } from '../components/UI';
import UserPicker from '../components/UserPicker';
import { api } from '../api/client';
import DataGrid, { useGrid, useGridReload } from '../components/DataGrid';
import { colors } from '../theme';
import { fmtDateTime } from '../utils/dateTime';
import { canDownload, fetchAllRows, saveCsv, openPrintWindow } from '../utils/statementExport';
import { Fld, Pager, reportStyles } from './AccountHistoryScreen';

const PAGE_SIZE = 10;
const OUTCOME_OPTIONS = [
  { label: 'All', value: '' }, { label: 'Successful', value: 'success' }, { label: 'Any failure', value: 'failed' },
  { label: 'Wrong password', value: 'failed_password' }, { label: 'Unknown user', value: 'unknown_user' }, { label: 'Wrong captcha', value: 'failed_captcha' },
  { label: 'Wrong OTP', value: 'failed_otp' }, { label: 'Account locked', value: 'blocked_locked' }, { label: 'Location refused', value: 'location_denied' }, { label: 'Wrong domain (admin / agent)', value: 'wrong_portal' },
];
const LOCATION_OPTIONS = [{ label: 'All', value: '' }, { label: 'Location given', value: 'given' }, { label: 'No location', value: 'missing' }];
const FLAG_OPTIONS = [{ label: 'All', value: '' }, { label: 'New device', value: 'new_device' }, { label: 'Suspicious (impossible travel)', value: 'suspicious' }];
const OUTCOME_TEXT = Object.fromEntries(OUTCOME_OPTIONS.filter((o) => o.value && o.value !== 'failed').map((o) => [o.value, o.label]));
const WHY = { denied: 'Location blocked', unavailable: 'Location unavailable', timeout: 'Location timed out', insecure_context: 'Not https', not_asked: 'Not asked' };

const place = (r) => (r.latitude !== null && r.longitude !== null ? `${Number(r.latitude).toFixed(5)}, ${Number(r.longitude).toFixed(5)}` : '');
const mapUrl = (r) => `https://www.google.com/maps?q=${r.latitude},${r.longitude}`;
const deviceText = (r) => [r.browser, r.os, r.device_type, r.app_platform].filter(Boolean).join(' · ');
const flags = (r) => [r.new_device ? 'New device' : '', r.suspicious ? 'Suspicious' : '', r.km_from_last !== null && r.km_from_last !== undefined ? `${r.km_from_last} km from last login` : ''].filter(Boolean).join(', ');

// Admin: every sign-in attempt of every user - when, from which IP / device and the location the browser or phone gave.
export default function LoginHistoryScreen({ initialUser = null }) {
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local day
  const [rows, setRows] = useState([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [totals, setTotals] = useState(null);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const [userTypes, setUserTypes] = useState([]);
  const init = { startDate: initialUser ? '' : today, endDate: initialUser ? '' : today, userTypeId: '', userId: initialUser ? initialUser.id : '', outcome: '', location: '', flag: '' };
  const [ff, setFf] = useState(init);
  const [applied, setApplied] = useState(init);
  const set = (k, v) => setFf((p) => ({ ...p, [k]: v }));

  const grid = useGrid();
  const load = useCallback(async (p = page) => {
    setLoading(true); setError(null);
    try {
      const res = await api.reports.loginHistory({ ...applied, ...grid.params, page: p, pageSize: PAGE_SIZE });
      setRows(res.rows); setTotal(res.total); setTotals(res.totals); setPage(res.page);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [page, applied, grid.sort, grid.filters]);
  useGridReload(grid, () => load(1));
  useEffect(() => { api.userTypes.list({ pageSize: 100 }).then((r) => setUserTypes(r.rows)).catch(() => {}); }, []);
  useEffect(() => { load(1); /* eslint-disable-next-line */ }, [applied]);

  const lines = (list) => list.map((r) => ({
    time: fmtDateTime(r.created_at), user: r.user_name ? `${r.user_name} (${r.user_code})` : (r.username_tried || ''), type: r.user_type_name || '',
    result: r.outcome === 'success' ? 'Success' : `Failed - ${OUTCOME_TEXT[r.outcome] || r.outcome}`, ip: r.ip || '', device: deviceText(r),
    location: place(r) || WHY[r.location_status] || '', map: r.latitude !== null && r.longitude !== null ? mapUrl(r) : '', flags: flags(r),
  }));
  const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+@-]/.test(s)) s = `'${s}`; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const download = async (kind) => {
    const win = kind === 'pdf' ? openPrintWindow() : null; setBusy(true); setError(null);
    try {
      const all = await fetchAllRows((p) => api.reports.loginHistory(p), { ...applied, ...grid.params });
      const L = lines(all.rows);
      if (kind === 'csv') {
        const head = ['Time', 'User', 'User Type', 'Result', 'IP', 'Device', 'Location', 'Map', 'Flags'];
        const csv = `﻿${[head, ...L.map((l) => [l.time, l.user, l.type, l.result, l.ip, l.device, l.location, l.map, l.flags])].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
        saveCsv(`login-history-${today}.csv`, csv);
      } else if (win) {
        const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        win.document.open();
        win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Login History</title><style>body{font-family:Arial,sans-serif;margin:24px;font-size:11px}h1{font-size:18px;margin:0 0 8px}
          table{width:100%;border-collapse:collapse}th{background:#e8ecf3;text-align:left;padding:5px;border:1px solid #cfd6e2;font-size:10px;text-transform:uppercase}td{padding:5px;border:1px solid #dde3ee;vertical-align:top}tr{page-break-inside:avoid}@page{size:A4 landscape;margin:12mm}</style></head><body>
          <h1>Login History</h1><p>${esc(all.total)} records${all.truncated ? ' (first 5000 shown)' : ''}</p><table><thead><tr><th>Time</th><th>User</th><th>Result</th><th>IP</th><th>Device</th><th>Location</th><th>Flags</th></tr></thead><tbody>${
  L.map((l) => `<tr><td>${esc(l.time)}</td><td>${esc(l.user)}<br>${esc(l.type)}</td><td>${esc(l.result)}</td><td>${esc(l.ip)}</td><td>${esc(l.device)}</td><td>${esc(l.location)}</td><td>${esc(l.flags)}</td></tr>`).join('')}</tbody></table>
          <script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`);
        win.document.close();
      }
    } catch (e) { setError(e.message); if (win) win.close(); } finally { setBusy(false); }
  };

  const utOptions = [{ label: 'All', value: '' }, ...userTypes.map((u) => ({ label: u.name, value: u.id }))];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1; const to = Math.min(total, page * PAGE_SIZE);

  return (
    <View style={{ gap: 16 }}>
      <Text style={styles.heading}>{total} Sign-in Records — Login History</Text>
      <Card>
        <View style={styles.grid}>
          <Fld label="Start Date"><DateField value={ff.startDate} onChange={(v) => set('startDate', v)} /></Fld>
          <Fld label="End Date"><DateField value={ff.endDate} onChange={(v) => set('endDate', v)} /></Fld>
          <Fld label="User Type"><Select value={ff.userTypeId} options={utOptions} onChange={(v) => set('userTypeId', v)} placeholder="All" /></Fld>
          <Fld label="User Id"><UserPicker mode="admin" scope="downline" value={ff.userId} onChange={(v) => set('userId', v)} placeholder="All users" /></Fld>
          <Fld label="Result"><Select value={ff.outcome} options={OUTCOME_OPTIONS} onChange={(v) => set('outcome', v)} searchable={false} /></Fld>
          <Fld label="Location"><Select value={ff.location} options={LOCATION_OPTIONS} onChange={(v) => set('location', v)} searchable={false} /></Fld>
          <Fld label="Flag"><Select value={ff.flag} options={FLAG_OPTIONS} onChange={(v) => set('flag', v)} searchable={false} /></Fld>
          <View style={[styles.field, { justifyContent: 'flex-end' }]}><Button title="Search" onPress={() => setApplied({ ...ff })} /></View>
        </View>
      </Card>

      <View style={styles.tiles}>
        <Tile label="Successful sign-ins" value={String(totals?.success ?? 0)} />
        <Tile label="Failed attempts" value={String(totals?.failed ?? 0)} color={totals?.failed ? colors.danger : undefined} />
        <Tile label="No location" value={String(totals?.locationMissing ?? 0)} />
        <Tile label="New devices" value={String(totals?.newDevices ?? 0)} />
        <Tile label="Suspicious" value={String(totals?.suspicious ?? 0)} color={totals?.suspicious ? colors.danger : undefined} />
      </View>
      <Text style={styles.note}>Every sign-in attempt of every user. The location is what the user's browser or phone reported when they allowed it; it is a hint, not proof (a VPN or a fake-GPS app can change it). "Suspicious" = the place is too far from the previous successful sign-in for the time passed. Rows are kept for 2 years.</Text>

      <Card>
        {error ? <Alert type="error">{error}</Alert> : null}
        {canDownload() ? (
          <View style={styles.dl}>
            <Button title={busy ? 'Preparing...' : 'Download CSV'} variant="ghost" disabled={busy || !total} onPress={() => download('csv')} />
            <Button title="Download PDF" variant="ghost" disabled={busy || !total} onPress={() => download('pdf')} />
          </View>
        ) : null}
        <DataGrid
          rows={rows} loading={loading} rowKey={(r) => r.id}
          sort={grid.sort} onSort={grid.setSort} filters={grid.filters} onFilter={grid.setFilters}
          columns={[
            { key: 'created_at', title: 'Time', width: 175, render: (r) => <Text style={styles.td}>{fmtDateTime(r.created_at)}</Text> },
            { key: 'user', title: 'User', width: 200, render: (r) => (r.user_name
              ? <View><Text style={styles.td}>{r.user_name}</Text><Text style={styles.sub}>{r.user_code} · {r.user_type_name || 'Admin'}</Text></View>
              : <View><Text style={styles.td}>{r.username_tried || '—'}</Text><Text style={styles.sub}>not a known user</Text></View>) },
            { key: 'outcome', title: 'Result', width: 160, render: (r) => (r.outcome === 'success'
              ? <Text style={{ color: colors.success, fontWeight: '700', fontSize: 13 }}>Success</Text>
              : <View><Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Failed</Text><Text style={styles.sub}>{OUTCOME_TEXT[r.outcome] || r.outcome}</Text></View>) },
            { key: 'ip', title: 'IP', width: 130, render: (r) => <Text style={styles.td}>{r.ip || '—'}</Text> },
            { key: 'device', title: 'Device', width: 210, render: (r) => <View><Text style={styles.td}>{r.browser || '—'}</Text><Text style={styles.sub}>{[r.os, r.device_type, r.app_platform].filter(Boolean).join(' · ')}</Text></View> },
            { key: 'location', title: 'Location', width: 220, render: (r) => (r.latitude !== null && r.longitude !== null
              ? <View><Text style={styles.td}>{place(r)}</Text><Pressable onPress={() => Linking.openURL(mapUrl(r))}><Text style={styles.link}>Map ↗{r.accuracy_m ? `  ±${r.accuracy_m} m` : ''}</Text></Pressable></View>
              : <Text style={styles.sub}>{WHY[r.location_status] || '—'}</Text>) },
            { key: 'flags', title: 'Flags', width: 190, sortable: false, filterable: false, render: (r) => (
              <View style={{ gap: 2 }}>
                {r.suspicious ? <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12.5 }}>Suspicious</Text> : null}
                {r.new_device ? <Text style={{ color: colors.warning || '#b45309', fontWeight: '700', fontSize: 12.5 }}>New device</Text> : null}
                {r.km_from_last !== null && r.km_from_last !== undefined ? <Text style={styles.sub}>{r.km_from_last} km from last login</Text> : null}
              </View>) },
          ]}
        />
        <Pager page={page} totalPages={totalPages} from={from} to={to} total={total} onGo={load} />
      </Card>
    </View>
  );
}

function Tile({ label, value, color }) {
  return (
    <Card style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, color ? { color } : null]}>{value}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  ...reportStyles,
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  tile: { flexGrow: 1, flexBasis: 170, minWidth: 150, gap: 6, borderTopWidth: 3, borderTopColor: colors.border },
  tileLabel: { color: colors.muted, fontSize: 12.5, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  tileValue: { fontSize: 24, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  note: { color: colors.muted, fontSize: 12.5, lineHeight: 18 },
  dl: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginBottom: 10 },
  link: { color: colors.primary, fontSize: 12.5, fontWeight: '600' },
});
