-- Owner, 3 Dec 2026: a read-only "Assistant" account for the AI team on the Mac mini.
-- Additive only: a new column, 0 for every existing account, so nobody's access changes.
ALTER TABLE users ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0;
