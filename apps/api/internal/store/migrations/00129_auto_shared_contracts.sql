-- A client's contract (a file in its Clients/<client>/Documents/<year>/Contracts folder) is shared with the client's
-- portal automatically (store.AutoTag), or with the one participant it names when the company's documents go to its
-- participants. auto_shared_with is the client or participant it shared with, so a share a person stopped is never
-- added again while that stays the same; auto marks the shares the app made, the only ones it removes when the file
-- leaves the folder. The files in Contracts folders are tagged once more at start (BackfillAutoTags), which shares the
-- contracts from before.

-- +goose Up
ALTER TABLE documents ADD COLUMN auto_shared_with text;
ALTER TABLE document_shares ADD COLUMN auto boolean NOT NULL DEFAULT false;
ALTER TABLE document_participant_shares ADD COLUMN auto boolean NOT NULL DEFAULT false;
UPDATE documents SET record_tags_current = false WHERE deleted_at IS NULL AND NOT hr_private AND folder_id IN (
    WITH RECURSIVE t AS (SELECT id FROM document_folders WHERE system_kind = 'contracts'
        UNION SELECT f.id FROM document_folders f JOIN t ON f.parent_id = t.id)
    SELECT id FROM t);

-- +goose Down
ALTER TABLE document_participant_shares DROP COLUMN auto;
ALTER TABLE document_shares DROP COLUMN auto;
ALTER TABLE documents DROP COLUMN auto_shared_with;
