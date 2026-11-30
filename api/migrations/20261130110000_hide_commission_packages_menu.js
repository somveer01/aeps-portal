'use strict';

/**
 * "My Network -> Commission Packages" is hidden for now (not in use: no package was ever made). Only the menu row is switched off; the
 * screen, its API and the commission rules stay, so switching this row on again brings the feature back.
 */
const SCOPE = 'network';
const ROUTE = '/network/packages';

exports.up = async function up(knex) {
  await knex('menu_items').where({ scope: SCOPE, route: ROUTE }).update({ is_active: false });
};

exports.down = async function down(knex) {
  await knex('menu_items').where({ scope: SCOPE, route: ROUTE }).update({ is_active: true });
};
