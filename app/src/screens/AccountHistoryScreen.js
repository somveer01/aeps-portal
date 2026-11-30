import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, ActivityIndicator, ScrollView } from 'react-native';
import { Card, Button, Alert, Select, DateField } from '../components/UI';
import UserPicker from '../components/UserPicker';
import { api } from '../api/client';
import DataGrid, { gridParams } from '../components/DataGrid';
import StatementBar from '../components/StatementBar';
import { colors, radius } from '../theme';
import { fmtDateTime, todayISO } from '../utils/dateTime';

const PAGE_SIZE = 10;
const TYPE_OPTIONS = [{ label: 'All', value: '' }, { label: 'Credit', value: 'credit' }, { label: 'Debit', value: 'debit' }];
const money = (v) => `₹${Number(v || 0).toFixed(2)}`;

export default function AccountHistoryScreen() {
  const [rows, setRows] = useState([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1); const [totals, setTotals] = useState(null);
  const [loading, setLoading] = useState(false); const [error, setError] = useState(null);
  const [userTypes, setUserTypes] = useState([]); const [services, setServices] = useState([]);
  // opens on today's transactions; clear the dates and press Search for everything
  const [ff, setFf] = useState(() => ({ startDate: todayISO(), endDate: todayISO(), userTypeId: '', userId: '', service: '', type: '' }));
  // One user at a time: a running balance only means something for one wallet. null = no user chosen yet, nothing is loaded.
  const [applied, setApplied] = useState(null);
  const [sort, setSort] = useState(null); const [colFilters, setColFilters] = useState({}); // DataGrid
  const set = (k, v) => setFf((p) => ({ ...p, [k]: v }));

  const load = useCallback(async (p = page) => {
    if (!applied) { setRows([]); setTotal(0); setPage(1); setTotals(null); return; }
    setLoading(true); setError(null);
    try { const res = await api.reports.accountHistory({ ...applied, ...gridParams(sort, colFilters), page: p, pageSize: PAGE_SIZE }); setRows(res.rows); setTotal(res.total); setPage(res.page); setTotals(res.totals || null); }
    catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [page, applied, sort, colFilters]);

  useEffect(() => {
    api.userTypes.list({ pageSize: 100 }).then((r) => setUserTypes(r.rows)).catch(() => {});
    api.services.list({ pageSize: 100, active: true }).then((r) => setServices(r.rows)).catch(() => {});
    /* eslint-disable-next-line */
  }, []);
  useEffect(() => { load(1); /* eslint-disable-next-line */ }, [applied, sort, colFilters]);

  const utOptions = [{ label: 'All', value: '' }, ...userTypes.map((u) => ({ label: u.name, value: u.id }))];
  const svcOptions = [{ label: 'All', value: '' }, ...services.map((s) => ({ label: s.title, value: s.title }))];

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1; const to = Math.min(total, page * PAGE_SIZE);

  const search = () => {
    if (!ff.userId) { setError('Please select a user (User Id) first.'); setApplied(null); return; }
    setError(null); setApplied({ ...ff });
  };
  const pickUser = (v) => { set('userId', v || ''); if (!v) setApplied(null); };
  const pickType = (v) => { setFf((p) => ({ ...p, userTypeId: v, userId: '' })); setApplied(null); }; // the user list follows the type
  // With a service / type / column filter the rows are only a part of the wallet, so opening and closing balance are left out
  const filtered = !!(applied && (applied.service || applied.type)) || Object.values(colFilters).some(Boolean);
  const who = rows[0] ? ` — ${rows[0].user_code} · ${rows[0].user_name}` : '';

  return (
    <View style={{ gap: 16 }}>
      <Text style={styles.heading}>{applied ? `${total} Records Found — Transaction History${who}` : 'Transaction History'}</Text>
      <Card>
        <View style={styles.grid}>
          <Fld label="Start Date"><DateField value={ff.startDate} onChange={(v) => set('startDate', v)} /></Fld>
          <Fld label="End Date"><DateField value={ff.endDate} onChange={(v) => set('endDate', v)} /></Fld>
          <Fld label="User Type"><Select value={ff.userTypeId} options={utOptions} onChange={pickType} placeholder="All" /></Fld>
          <Fld label="User Id *"><UserPicker value={ff.userId} userTypeId={ff.userTypeId || null} onChange={pickUser} placeholder="Select a user" /></Fld>
          <Fld label="Service"><Select value={ff.service} options={svcOptions} onChange={(v) => set('service', v)} placeholder="All" /></Fld>
          <Fld label="Transaction Type"><Select value={ff.type} options={TYPE_OPTIONS} onChange={(v) => set('type', v)} searchable={false} /></Fld>
          <View style={[styles.field, { justifyContent: 'flex-end' }]}><Button title="Search" onPress={search} /></View>
        </View>
      </Card>

      {!applied ? (
        <Card>
          {error ? <Alert type="error">{error}</Alert> : null}
          <Text style={styles.entries}>Select a user in "User Id" and press Search. The statement (Debit, Credit and Balance) is shown for one user at a time.</Text>
        </Card>
      ) : (
      <Card>
        {error ? <Alert type="error">{error}</Alert> : null}
        <DataGrid
          rows={rows} loading={loading} emptyText="No transactions found."
          sort={sort} onSort={setSort} filters={colFilters} onFilter={setColFilters}
          columns={[
            { key: 'created_at', title: 'Date', width: 175, render: (r) => <Text style={styles.td}>{fmtDateTime(r.created_at)}</Text> },
            { key: 'txn_id', title: 'Txn Id', width: 135, render: (r) => <Text style={[styles.td, { fontFamily: 'monospace' }]}>{r.txn_id}</Text> },
            { key: 'remark', title: 'Narration', flex: 1, minWidth: 360, render: (r) => <Text selectable style={styles.td} numberOfLines={6}>{r.narration || r.remark || '—'}</Text> },
            { key: 'debit', title: 'Debit', width: 115, sortable: false, filterable: false, render: (r) => <Text style={[styles.td, { color: colors.danger, fontWeight: '700' }]}>{r.type === 'debit' ? money(r.amount) : ''}</Text> },
            { key: 'credit', title: 'Credit', width: 115, sortable: false, filterable: false, render: (r) => <Text style={[styles.td, { color: colors.success, fontWeight: '700' }]}>{r.type === 'credit' ? money(r.amount) : ''}</Text> },
            { key: 'updated_balance', title: 'Balance', width: 120, sortable: false, filterable: false, render: (r) => <Text style={[styles.td, { fontWeight: '700' }]}>{money(r.updated_balance)}</Text> },
          ]}
        />
        <StatementBar totals={totals} withUser hideBalances={filtered} subtitle={who ? `User:${who.slice(2)}` : ''} fetchPage={(p) => api.reports.accountHistory(p)} params={{ ...applied, ...gridParams(null, colFilters) }} />
        {filtered ? <Text style={styles.entries}>Opening and closing balance are shown only without a Service, Transaction Type or column filter.</Text> : null}
        <Pager page={page} totalPages={totalPages} from={from} to={to} total={total} onGo={load} />
      </Card>
      )}
    </View>
  );
}

export function Fld({ label, children }) { return <View style={styles.field}><Text style={styles.label}>{label}</Text>{children}</View>; }
export function Pager({ page, totalPages, from, to, total, onGo }) {
  return (
    <View style={styles.pagination}>
      <Text style={styles.entries}>Showing {from} to {to} of {total} entries</Text>
      <View style={styles.pager}>
        <Pressable disabled={page <= 1} onPress={() => onGo(page - 1)} style={[styles.pageBtn, page <= 1 && styles.pageBtnDisabled]}><Text style={styles.pageBtnText}>Previous</Text></Pressable>
        <View style={[styles.pageBtn, styles.pageCurrent]}><Text style={{ color: '#fff', fontWeight: '700' }}>{page}</Text></View>
        <Pressable disabled={page >= totalPages} onPress={() => onGo(page + 1)} style={[styles.pageBtn, page >= totalPages && styles.pageBtnDisabled]}><Text style={styles.pageBtnText}>Next</Text></Pressable>
      </View>
    </View>
  );
}

export const reportStyles = {
  heading: { fontSize: 21, fontWeight: '800', color: colors.text, letterSpacing: -0.2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 14 },
  field: { flexGrow: 1, flexBasis: '22%', minWidth: 180, gap: 6 },
  label: { fontSize: 13, fontWeight: '600', color: '#475569' },
  input: { minHeight: 48, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: colors.text, outlineStyle: 'none' },
  tr: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#eef2f7' },
  trAlt: { backgroundColor: '#f8fafc' },
  th: { backgroundColor: colors.primary, borderTopLeftRadius: radius.sm, borderTopRightRadius: radius.sm },
  thText: { color: '#fff', fontWeight: '700', fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4 },
  cell: { paddingVertical: 13, paddingHorizontal: 9 },
  td: { color: colors.text, fontSize: 13 },
  sub: { color: colors.muted, fontSize: 11, marginTop: 2 },
  empty: { padding: 34, alignItems: 'center' },
  pagination: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  entries: { color: colors.muted, fontSize: 13 },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pageBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 7, paddingHorizontal: 13, backgroundColor: '#fff' },
  pageBtnDisabled: { opacity: 0.5 }, pageBtnText: { color: colors.text, fontWeight: '600' }, pageCurrent: { backgroundColor: colors.primary, borderColor: colors.primary },
};

const styles = StyleSheet.create({
  ...reportStyles,
  cNo: { width: 40 }, cSvc: { width: 130 }, cType: { width: 80, paddingVertical: 12, paddingHorizontal: 8 }, cRemark: { flex: 1, minWidth: 220 }, cAmt: { width: 100 }, cUser: { width: 170 }, cDate: { width: 150 },
});
