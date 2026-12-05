-- +goose Up
CREATE TABLE private_receipt_purges (
    object_key text PRIMARY KEY,
    workspace_id text NOT NULL,
    migration_receipt bytea NOT NULL CHECK (octet_length(migration_receipt)=32),
    next_attempt_at timestamptz NOT NULL
);
CREATE INDEX private_receipt_purges_due ON private_receipt_purges (next_attempt_at, object_key);
CREATE INDEX private_receipt_purges_migration ON private_receipt_purges (workspace_id, migration_receipt);

-- +goose Down
DROP TABLE private_receipt_purges;
