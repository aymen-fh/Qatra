-- App role has DML only (no DDL). Passwords are set out-of-band: ALTER ROLE ... PASSWORD from a secret.
-- Table-level grants are applied after migrations (see docs/db.md).
CREATE ROLE qatra_app LOGIN;
CREATE ROLE qatra_forensics LOGIN;   -- Phase 7: only role allowed to INSERT into evidence / chain_of_custody
