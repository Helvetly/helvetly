-- A record's file (an issued or imported invoice, a sent quote, a contract or its signed copy, an engagement's
-- document) is linked to the record's client automatically (store.AutoTag). auto_linked_client is the client it
-- linked, so a link a person removed is never added again. Every file is tagged once more at start
-- (BackfillAutoTags), which links the files from before.

-- +goose Up
ALTER TABLE documents ADD COLUMN auto_linked_client text;
UPDATE documents SET record_tags_current = false WHERE deleted_at IS NULL AND NOT hr_private;

-- +goose Down
ALTER TABLE documents DROP COLUMN auto_linked_client;
