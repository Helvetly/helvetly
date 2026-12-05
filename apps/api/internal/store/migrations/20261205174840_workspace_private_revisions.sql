-- +goose Up
-- Duplicate legacy addresses must be resolved on a trusted device: IDs are authenticated by the envelope.
ALTER TABLE private_record_revisions DROP CONSTRAINT private_record_revisions_pkey,
    DROP CONSTRAINT private_record_revisions_user_id_fkey;
ALTER TABLE private_record_revisions RENAME COLUMN user_id TO created_by;
ALTER TABLE private_record_revisions ALTER COLUMN created_by DROP NOT NULL,
    ADD FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    ADD PRIMARY KEY (workspace_id, record_id, revision_id);

-- +goose Down
-- Refuse a downgrade if it would require inventing the identity of a deleted author.
ALTER TABLE private_record_revisions DROP CONSTRAINT private_record_revisions_pkey,
    DROP CONSTRAINT private_record_revisions_created_by_fkey;
ALTER TABLE private_record_revisions RENAME COLUMN created_by TO user_id;
ALTER TABLE private_record_revisions ALTER COLUMN user_id SET NOT NULL,
    ADD FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    ADD PRIMARY KEY (workspace_id, user_id, record_id, revision_id);
