-- +goose Up
ALTER TABLE private_record_revisions
    ADD COLUMN parent_revision_id uuid,
    ADD CHECK (revision_id <> parent_revision_id),
    ADD FOREIGN KEY (workspace_id, record_id, parent_revision_id)
        REFERENCES private_record_revisions (workspace_id, record_id, revision_id);
CREATE UNIQUE INDEX private_revision_one_successor
    ON private_record_revisions (workspace_id, record_id, parent_revision_id)
    WHERE parent_revision_id IS NOT NULL;

-- +goose Down
ALTER TABLE private_record_revisions DROP COLUMN parent_revision_id;
