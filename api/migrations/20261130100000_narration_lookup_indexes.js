'use strict';

/**
 * Indexes for the report narration (utils/narration.js): a wallet row finds its transaction by the shared timestamp - a service
 * transaction by finalized_at (refund / commission), an admin wallet row its fund transfer by created_at. Indexes only, no data change.
 */
exports.up = async function up(knex) {
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_svc_txn_finalized ON service_transactions (finalized_at) WHERE finalized_at IS NOT NULL');
  await knex.raw('CREATE INDEX IF NOT EXISTS idx_ft_created ON fund_transfers (created_at)');
};

exports.down = async function down(knex) {
  await knex.raw('DROP INDEX IF EXISTS idx_svc_txn_finalized');
  await knex.raw('DROP INDEX IF EXISTS idx_ft_created');
};
