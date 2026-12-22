-- Migration: add loan pause support (down)
DROP INDEX IF EXISTS idx_loan_pause_log_timestamp;
DROP INDEX IF EXISTS idx_loan_pause_log_admin_id;
DROP INDEX IF EXISTS idx_loan_pause_log_loan_id;
DROP TABLE IF EXISTS loan_pause_log;
