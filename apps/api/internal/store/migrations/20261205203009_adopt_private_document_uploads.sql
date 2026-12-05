-- +goose Up
-- Keep workspaces that already stored worker files on encrypted uploads after upgrade.
UPDATE workspaces w SET require_private_document_uploads = true
WHERE NOT require_private_document_uploads AND EXISTS (
    SELECT FROM documents d WHERE d.workspace_id = w.id AND
    d.object_key ~ '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.json$'
);

-- +goose Down
-- The owner may have explicitly enabled encryption since adoption.
SELECT 1;
