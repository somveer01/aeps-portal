import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Button } from './UI';
import { toast } from './Toast';
import { colors } from '../theme';
import { todayISO } from '../utils/dateTime';
import { buildCsv, canDownload, fetchAllRows, openPrintWindow, printStatement, saveCsv, statementLines } from '../utils/statementExport';

const money = (v) => `₹${Number(v || 0).toFixed(2)}`;

// Under the Account History grid: total debit / credit (and opening / closing balance for one user) + Download CSV / PDF.
//   fetchPage(params) = the report's API call; params = the current filters (no paging); withUser = admin view (adds a User column).
export default function StatementBar({ totals, fetchPage, params, withUser = false, subtitle = '', title = 'Account Statement', filePrefix = 'account-statement', debitLabel = 'Total debit', creditLabel = 'Total credit', hideBalances = false }) {
  const [busy, setBusy] = useState('');
  // hideBalances: the list is filtered (service, type ...), so opening - debit + credit would not equal closing: leave the two balances out
  const shown = (t) => { if (!t || !hideBalances) return t; const { opening, closing, ...rest } = t; return rest; };
  const sums = shown(totals);
  const run = async (kind) => {
    if (!canDownload()) { toast.info('Download works in the web app.'); return; }
    const win = kind === 'pdf' ? openPrintWindow() : null; // opened inside the click, or the pop-up blocker stops it
    if (kind === 'pdf' && !win) { toast.warning('Allow pop-ups for this site to print the statement.'); return; }
    setBusy(kind);
    try {
      const all = await fetchAllRows(fetchPage, params);
      if (!all.rows.length) { if (win) win.close(); toast.info('No transactions to download.'); return; }
      const lines = statementLines(all.rows, { withUser });
      const stamp = todayISO();
      if (kind === 'csv') saveCsv(`${filePrefix}-${stamp}.csv`, buildCsv(lines, { withUser }));
      else printStatement(win, { title, subtitle: subtitle || `${all.total} transactions`, lines, totals: shown(all.totals || totals), withUser });
      if (all.truncated) toast.warning(`Only the latest ${all.rows.length} of ${all.total} transactions were downloaded. Narrow the dates for the rest.`);
    } catch (e) { if (win) win.close(); toast.error(e.message || 'Download failed.'); } finally { setBusy(''); }
  };

  return (
    <View style={s.wrap}>
      <View style={s.sums}>
        {sums ? (
          <>
            <Text style={s.t}>{debitLabel}: <Text style={[s.v, { color: colors.danger }]}>{money(sums.debit)}</Text></Text>
            <Text style={s.t}>{creditLabel}: <Text style={[s.v, { color: colors.success }]}>{money(sums.credit)}</Text></Text>
            {sums.opening !== undefined ? <Text style={s.t}>Opening balance: <Text style={s.v}>{money(sums.opening)}</Text></Text> : null}
            {sums.closing !== undefined ? <Text style={s.t}>Closing balance: <Text style={s.v}>{money(sums.closing)}</Text></Text> : null}
          </>
        ) : null}
      </View>
      <View style={s.btns}>
        <Button title="Download CSV" variant="navy" loading={busy === 'csv'} disabled={!!busy} onPress={() => run('csv')} />
        <Button title="Download PDF" variant="navy" loading={busy === 'pdf'} disabled={!!busy} onPress={() => run('pdf')} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingTop: 12, marginTop: 6, borderTopWidth: 1, borderTopColor: colors.border },
  sums: { flexDirection: 'row', flexWrap: 'wrap', gap: 18, flex: 1, minWidth: 240 },
  btns: { flexDirection: 'row', gap: 10 },
  t: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  v: { color: colors.text, fontWeight: '800' },
});
