'use strict';

const env = require('./env');

/**
 * Connection pool settings shared by the app and by Knex (migrations / seeds).
 * Every database session uses the app's timezone, so `created_at::date`, CURRENT_DATE and to_char() mean the Indian calendar day on any
 * server (a Docker Postgres runs in UTC, where the first 5.5 hours of a day belong to the day before). The stored timestamps are
 * `timestamp with time zone` and do not change.
 */
module.exports = {
  min: 0,
  max: 10,
  afterCreate(conn, done) {
    conn.query(`SET TIME ZONE '${env.timeZone}'`, (err) => done(err, conn));
  },
};
