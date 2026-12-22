-- Migration: add query indexes (down)
DROP INDEX IF EXISTS idx_loans_status;
DROP INDEX IF EXISTS idx_loans_borrower;
DROP INDEX IF EXISTS idx_collaterals_status;
DROP INDEX IF EXISTS idx_collaterals_animal_type;
DROP INDEX IF EXISTS idx_collaterals_owner;
