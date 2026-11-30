'use strict';

/**
 * One narration for every report that shows one: the stored text first, then Txn ID, Service, Amount, User (and, for commission earned on
 * somebody else's transaction, who it came from), separated by " | ". It is built when a report is READ, so old rows have it too and
 * nothing stored changes. These are SQL expressions (constant text, never request input) used both to select and to filter the column.
 *
 * Linking a wallet row to its transaction: all rows written in one database transaction carry the same timestamp (now()), so
 *   - the debit / service charge match the service transaction's created_at (same user),
 *   - refunds and every commission (the user's and the uplines') match its finalized_at.
 */
const ref = (prefix, id) => `('${prefix}' || lpad(${id}::text, 9, '0'))`;
const money = (col) => `('₹' || to_char(${col}, 'FM999999999990.00'))`;
// "Name (USER ID)" of a users row with alias `u`
const person = (u) => `(coalesce(${u}.full_name, ${u}.username) || ' (' || coalesce(nullif(${u}.user_code, ''), ${u}.username) || ')')`;
const join = (...parts) => `concat_ws(' | ', ${parts.join(', ')})`;
const REMARK = "nullif(btrim(x.remark), '')";
// the request id inside the text an approved fund request writes ("Fund request FR123 approved")
const REQUEST_ID = "substring(x.remark from '^Fund request (.+) approved$')";

// ── Account History (account_transactions x, users u) ──
const WALLET_REF = `coalesce(
  (select s.client_ref from service_transactions s where s.user_id = x.user_id and s.created_at = x.created_at order by s.id limit 1),
  (select s.client_ref from service_transactions s where s.finalized_at = x.created_at order by s.id limit 1),
  (select fr.request_id from fund_requests fr where x.service_name = 'Fund Request' and fr.request_id = ${REQUEST_ID} limit 1),
  ${ref('AH', 'x.id')})`;
const WALLET = join(
  REMARK,
  `'Txn ID: ' || ${WALLET_REF}`,
  "'Service: ' || regexp_replace(x.service_name, ' (Commission|Charge)$', '')",
  `'Amount: ' || ${money('x.amount')} || case x.type when 'debit' then ' (Debit)' else ' (Credit)' end`,
  `'User: ' || ${person('u')}`,
  `(select 'From: ' || ${person('su')} from service_transactions s join users su on su.id = s.user_id
     where s.finalized_at = x.created_at and s.user_id <> x.user_id order by s.id limit 1)`,
);

// ── Admin Wallet Statement (admin_wallet_transactions x, users u = the admin). The user is the one the money went to / came from. ──
const AW_TRANSFER_USER = '(select f.to_user_id from fund_transfers f where f.created_at = x.created_at order by f.id limit 1)';
const AW_REQUEST = `(select fr.request_id from fund_requests fr where fr.request_id = ${REQUEST_ID} limit 1)`;
const AW_USER = `coalesce(${AW_TRANSFER_USER}, (select fr.user_id from fund_requests fr where fr.request_id = ${REQUEST_ID} limit 1))`;
const ADMIN_WALLET = join(
  REMARK,
  `'Txn ID: ' || coalesce(${AW_REQUEST}, ${ref('AW', 'x.id')})`,
  `'Service: ' || case when ${AW_TRANSFER_USER} is not null then 'Fund Transfer' when ${AW_REQUEST} is not null then 'Fund Request' else 'Admin Wallet' end`,
  `'Amount: ' || ${money('x.amount')} || case x.txn_type when 'debit' then ' (Money Out)' else ' (Money In)' end`,
  `'User: ' || coalesce((select ${person('cu')} from users cu where cu.id = ${AW_USER}), ${person('u')})`,
);

// ── Commission / GST / TDS reports (commission_ledger x, users u = earner, su = whose transaction, service_transactions st) ──
const LEDGER = join(
  REMARK,
  `'Txn ID: ' || coalesce(st.client_ref, ${ref('CL', 'x.id')})`,
  "'Service: ' || x.service_name",
  `case when st.amount is not null then 'Txn Amount: ' || ${money('st.amount')} end`,
  `case x.wallet_txn_type when 'debit' then 'Charge: ' || ${money('x.net_amount')} || ' (Debit)' else 'Commission: ' || ${money('x.net_amount')} || ' (Credit)' end`,
  `'User: ' || ${person('u')}`,
  `case when x.source_user_id is not null and x.source_user_id <> x.user_id then 'From: ' || ${person('su')} end`,
);

// ── All Fund Transfers (fund_transfers x, tu = receiver). The Txn ID is the receiver's Account History number of the same transfer. ──
const TRANSFER = join(
  REMARK,
  `'Txn ID: ' || coalesce((select ${ref('AH', 'a.id')} from account_transactions a where a.user_id = x.to_user_id and a.created_at = x.created_at order by a.id limit 1), ${ref('FT', 'x.id')})`,
  "'Service: Fund Transfer'",
  `'Amount: ' || ${money('x.amount')} || case x.transfer_type when 'debit' then ' (Debit)' else ' (Credit)' end`,
  `'User: ' || ${person('tu')}`,
);

module.exports = { WALLET, ADMIN_WALLET, LEDGER, TRANSFER };
