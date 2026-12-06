-- +goose Up
UPDATE documents d SET
    tags = ARRAY(SELECT t FROM unnest(d.tags) WITH ORDINALITY AS a(t, position)
        WHERE NOT (t = ANY(d.auto_tags) OR t = ANY(d.locked_tags)) ORDER BY position),
    auto_tags = '{}', removed_auto_tags = '{}', locked_tags = '{}', filed_kind = NULL,
    auto_tagged_at = NULL, record_tags_current = false
WHERE d.private_envelope AND (d.auto_tags <> '{}' OR d.removed_auto_tags <> '{}'
    OR d.locked_tags <> '{}' OR d.filed_kind IS NOT NULL OR d.auto_tagged_at IS NOT NULL OR d.record_tags_current);

-- +goose Down
-- Purged metadata cannot be reconstructed from the encrypted file.
SELECT 1;
