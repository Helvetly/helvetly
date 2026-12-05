-- +goose Up
-- The trusted client derives the tag from the final number using a workspace secret.
ALTER TABLE private_record_revisions ADD COLUMN invoice_number_tag bytea
    CHECK (invoice_number_tag IS NULL OR
        (read_resource = 'invoices' AND octet_length(invoice_number_tag) = 32));
CREATE UNIQUE INDEX private_issued_invoice_number ON private_record_revisions (workspace_id, invoice_number_tag)
    WHERE invoice_number_tag IS NOT NULL;
CREATE UNIQUE INDEX private_issued_invoice_record ON private_record_revisions (workspace_id, record_id)
    WHERE invoice_number_tag IS NOT NULL;

-- +goose Down
-- Refuse to discard existing number reservations.
ALTER TABLE private_record_revisions ADD CHECK (invoice_number_tag IS NULL);
ALTER TABLE private_record_revisions DROP COLUMN invoice_number_tag;
