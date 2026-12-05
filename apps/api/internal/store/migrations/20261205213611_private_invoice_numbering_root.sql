-- +goose Up
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_resource_allowed,
    ADD CONSTRAINT private_revisions_resource_allowed CHECK (read_resource IN ('','invoices','expenses','invoice-settings','invoice-numbering'));
CREATE UNIQUE INDEX private_invoice_numbering_root ON private_record_revisions(workspace_id)
    WHERE read_resource = 'invoice-numbering';

-- +goose Down
DROP INDEX private_invoice_numbering_root;
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_resource_allowed,
    ADD CONSTRAINT private_revisions_resource_allowed CHECK (read_resource IN ('','invoices','expenses','invoice-settings'));
