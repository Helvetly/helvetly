-- +goose Up
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_resource_allowed,
    ADD CONSTRAINT private_revisions_resource_allowed CHECK (read_resource IN ('','invoices','expenses','invoice-settings'));

-- +goose Down
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_resource_allowed,
    ADD CONSTRAINT private_revisions_resource_allowed CHECK (read_resource IN ('','invoices','expenses'));
