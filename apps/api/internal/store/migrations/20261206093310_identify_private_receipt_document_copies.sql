-- +goose Up
-- The receipt endpoint only stores JSON with this address after validating the private envelope.
UPDATE documents d SET
    private_envelope = true,
    tags = ARRAY(SELECT t FROM unnest(d.tags) WITH ORDINALITY AS a(t, position)
        WHERE NOT (t = ANY(d.auto_tags) OR t = ANY(d.locked_tags)) ORDER BY position),
    auto_tags = '{}', removed_auto_tags = '{}', locked_tags = '{}', filed_kind = NULL,
    auto_tagged_at = NULL, record_tags_current = false
FROM expense_receipts r
WHERE NOT d.private_envelope AND r.id = d.receipt_origin_id AND r.workspace_id = d.workspace_id
    AND r.sha256 = d.sha256 AND r.size = d.size
    AND r.content_type = 'application/json' AND d.content_type = 'application/json'
    AND r.name ~ '^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[.]([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})[.]json$'
    AND r.object_key = 'workspaces/' || r.workspace_id || '/expenses/' || r.expense_id || '/' || r.id || '/' || r.name
    AND d.object_key = d.workspace_id || '/documents/' || d.id || '/' || r.name;

-- +goose Down
-- Keep the verified marker and leave purged metadata removed.
SELECT 1;
