'use strict';

module.exports = {
  up: async (db) => {
    await db.runSql(`
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        idempotency_key TEXT PRIMARY KEY,
        request_hash TEXT NOT NULL,
        status INTEGER NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);

    await db.runSql(`
      CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires_at
        ON idempotency_keys (expires_at);
    `);

    await db.runSql(`
      CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created_at
        ON idempotency_keys (created_at);
    `);
  },

  down: async (db) => {
    await db.runSql(`
      DROP INDEX IF EXISTS idx_idempotency_keys_created_at;
    `);

    await db.runSql(`
      DROP INDEX IF EXISTS idx_idempotency_keys_expires_at;
    `);

    await db.runSql(`
      DROP TABLE IF EXISTS idempotency_keys;
    `);
  },
};