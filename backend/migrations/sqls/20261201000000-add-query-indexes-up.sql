-- Migration: add query indexes (up)
-- Consolidated from backend/src/db/migrations/002_add_query_indexes.sql.
-- Targets the owner, animal_type, and status filters used by the list endpoints.

CREATE INDEX IF NOT EXISTS idx_collaterals_owner       ON collaterals(owner);
CREATE INDEX IF NOT EXISTS idx_collaterals_animal_type ON collaterals(animal_type);
CREATE INDEX IF NOT EXISTS idx_collaterals_status      ON collaterals(status);

CREATE INDEX IF NOT EXISTS idx_loans_borrower ON loans(borrower);
CREATE INDEX IF NOT EXISTS idx_loans_status   ON loans(status);
