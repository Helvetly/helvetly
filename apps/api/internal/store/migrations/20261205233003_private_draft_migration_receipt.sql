-- +goose Up
ALTER TABLE private_record_revisions ADD COLUMN draft_migration_receipt bytea
    CHECK (octet_length(draft_migration_receipt) = 32);
CREATE UNIQUE INDEX private_draft_one_migration ON private_record_revisions (workspace_id, record_id)
    WHERE draft_migration_receipt IS NOT NULL;

-- +goose Down
ALTER TABLE private_record_revisions ADD CHECK (draft_migration_receipt IS NULL);
ALTER TABLE private_record_revisions DROP COLUMN draft_migration_receipt;
