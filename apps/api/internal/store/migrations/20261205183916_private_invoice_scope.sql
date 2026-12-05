-- +goose Up
ALTER TABLE private_record_revisions ADD COLUMN requires_invoice_read boolean NOT NULL DEFAULT false;
UPDATE private_record_revisions r SET requires_invoice_read=true
WHERE r.parent_revision_id IS NOT NULL OR EXISTS (
    SELECT FROM private_revision_grants g
    WHERE (g.workspace_id,g.record_id,g.revision_id)=(r.workspace_id,r.record_id,r.revision_id)
) OR EXISTS (
    SELECT FROM private_record_revisions child
    WHERE (child.workspace_id,child.record_id,child.parent_revision_id)=(r.workspace_id,r.record_id,r.revision_id)
);

-- +goose Down
ALTER TABLE private_record_revisions DROP COLUMN requires_invoice_read;
