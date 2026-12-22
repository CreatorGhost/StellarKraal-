-- Migration: add loan pause support (up)
-- Consolidated from backend/src/db/migrations/003_add_loan_pause.sql.
-- SQLite does not support ALTER COLUMN for CHECK constraints, so the 'paused'
-- status value is validated at the application level.

CREATE TABLE IF NOT EXISTS loan_pause_log (
  id          TEXT PRIMARY KEY,
  loan_id     TEXT NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('paused', 'unpaused')),
  admin_id    TEXT NOT NULL,
  reason      TEXT,
  timestamp   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_loan_pause_log_loan_id   ON loan_pause_log(loan_id);
CREATE INDEX IF NOT EXISTS idx_loan_pause_log_admin_id  ON loan_pause_log(admin_id);
CREATE INDEX IF NOT EXISTS idx_loan_pause_log_timestamp ON loan_pause_log(timestamp);
