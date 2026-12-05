-- +goose Up
ALTER TABLE private_record_revisions RENAME COLUMN requires_invoice_read TO read_resource;
ALTER TABLE private_record_revisions ALTER COLUMN read_resource DROP DEFAULT;
ALTER TABLE private_record_revisions ALTER COLUMN read_resource TYPE text
    USING CASE WHEN read_resource THEN 'invoices' ELSE '' END;
ALTER TABLE private_record_revisions ALTER COLUMN read_resource SET DEFAULT '',
    ADD CONSTRAINT private_revisions_resource_allowed CHECK (read_resource IN ('','invoices','expenses'));

-- +goose Down
-- Refuse to discard expense restrictions while expense revisions exist.
ALTER TABLE private_record_revisions ADD CONSTRAINT private_revisions_no_expenses CHECK (read_resource <> 'expenses');
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_resource_allowed;
ALTER TABLE private_record_revisions ALTER COLUMN read_resource DROP DEFAULT;
ALTER TABLE private_record_revisions DROP CONSTRAINT private_revisions_no_expenses;
ALTER TABLE private_record_revisions ALTER COLUMN read_resource TYPE boolean USING read_resource='invoices';
ALTER TABLE private_record_revisions ALTER COLUMN read_resource SET DEFAULT false;
ALTER TABLE private_record_revisions RENAME COLUMN read_resource TO requires_invoice_read;
