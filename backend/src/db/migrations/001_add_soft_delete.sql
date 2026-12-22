-- DEPRECATED: superseded by backend/migrations/20260426000000-add-soft-delete
-- and backend/migrations/20260526000000-add-soft-delete. Kept only for
-- reference; do not add new migrations to this directory.

ALTER TABLE collaterals ADD COLUMN IF NOT EXISTS "deletedAt" TEXT DEFAULT NULL;
ALTER TABLE loans       ADD COLUMN IF NOT EXISTS "deletedAt" TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_collaterals_deleted ON collaterals("deletedAt");
CREATE INDEX IF NOT EXISTS idx_loans_deleted       ON loans("deletedAt");

-- All existing queries should add WHERE "deletedAt" IS NULL to filter soft-deleted rows.
