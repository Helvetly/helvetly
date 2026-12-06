-- +goose Up
ALTER TABLE document_shares ADD COLUMN private_object_key text;
ALTER TABLE document_participant_shares ADD COLUMN private_object_key text;

UPDATE document_shares s SET private_object_key=d.object_key
FROM documents d WHERE d.id=s.document_id AND d.workspace_id=s.workspace_id AND s.private_grant IS NOT NULL;

UPDATE document_participant_shares s SET private_object_key=d.object_key
FROM documents d WHERE d.id=s.document_id AND d.workspace_id=s.workspace_id AND s.private_grant IS NOT NULL;

-- +goose Down
ALTER TABLE document_participant_shares DROP COLUMN private_object_key;
ALTER TABLE document_shares DROP COLUMN private_object_key;
