-- +goose Up
ALTER TABLE private_document_member_grants ADD COLUMN object_digest text
    CHECK (object_digest ~ '^[0-9a-f]{64}$');
UPDATE private_document_member_grants g SET object_digest=d.sha256
FROM documents d WHERE d.id=g.document_id;

-- +goose Down
ALTER TABLE private_document_member_grants DROP COLUMN object_digest;
