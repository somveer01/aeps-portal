'use strict';

/**
 * Login History: one row per sign-in attempt (who, when, from which IP / device, and the GPS location the browser or phone gave), shown to the
 * admin in Security -> Login History. `audit_log` stays as it is; this is the typed, filterable table for that screen.
 * Also adds the admin menu group "Security" (before Account Settings) with the row "Login History".
 */
const SCOPE = 'admin';
const ROUTE = '/login-history';

exports.up = async function up(knex) {
  if (!(await knex.schema.hasTable('login_history'))) {
    await knex.schema.createTable('login_history', (t) => {
      t.bigIncrements('id').primary();
      t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
      t.integer('user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
      t.string('username_tried', 120).nullable();
      // success | failed_password | unknown_user | failed_captcha | failed_otp | blocked_locked | location_denied
      t.string('outcome', 24).notNullable();
      t.string('reason', 80).nullable();
      t.string('ip', 64).nullable();
      t.string('user_agent', 300).nullable();
      t.string('browser', 60).nullable();
      t.string('os', 60).nullable();
      t.string('device_type', 20).nullable(); // desktop | mobile | tablet
      t.string('app_platform', 12).nullable(); // web | ios | android
      t.string('device_id', 64).nullable(); // a random id the app keeps per browser / phone (to spot a new device)
      t.boolean('secure_connection').notNullable().defaultTo(false); // the request came over HTTPS
      // granted | denied | unavailable | timeout | insecure_context | not_asked
      t.string('location_status', 20).nullable();
      t.decimal('latitude', 9, 6).nullable();
      t.decimal('longitude', 9, 6).nullable();
      t.integer('accuracy_m').nullable();
      t.boolean('new_device').notNullable().defaultTo(false);
      t.integer('km_from_last').nullable(); // distance from the user's previous successful login
      t.boolean('suspicious').notNullable().defaultTo(false); // "impossible travel" from the previous login
      t.index(['user_id', 'created_at'], 'idx_login_hist_user_date');
      t.index(['created_at'], 'idx_login_hist_date');
      t.index(['outcome', 'created_at'], 'idx_login_hist_outcome');
      t.index(['ip'], 'idx_login_hist_ip');
    });
  }

  // menu: group "Security" just before Account Settings
  if (await knex('menu_items').where({ scope: SCOPE, route: ROUTE }).first('id')) return;
  let group = await knex('menu_items').where({ scope: SCOPE, title: 'Security' }).whereNull('parent_id').first('id');
  if (!group) {
    const acct = await knex('menu_items').where({ scope: SCOPE, title: 'Account Settings' }).whereNull('parent_id').first('sort_order');
    const at = acct ? Number(acct.sort_order) : 12;
    await knex('menu_items').where({ scope: SCOPE }).whereNull('parent_id').andWhere('sort_order', '>=', at).increment('sort_order', 1);
    const [g] = await knex('menu_items').insert({ parent_id: null, title: 'Security', icon: 'shield', route: null, scope: SCOPE, sort_order: at, is_active: true }).returning('id');
    group = { id: typeof g === 'object' ? g.id : g };
  }
  await knex('menu_items').insert({ parent_id: group.id, title: 'Login History', icon: 'clock', route: ROUTE, scope: SCOPE, sort_order: 1, is_active: true });
};

exports.down = async function down(knex) {
  await knex('menu_items').where({ scope: SCOPE, route: ROUTE }).del();
  const g = await knex('menu_items').where({ scope: SCOPE, title: 'Security' }).whereNull('parent_id').first('id');
  if (g && !(await knex('menu_items').where({ parent_id: g.id }).first('id'))) await knex('menu_items').where({ id: g.id }).del();
  await knex.schema.dropTableIfExists('login_history');
};
