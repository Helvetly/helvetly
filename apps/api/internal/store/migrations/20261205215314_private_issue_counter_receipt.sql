-- +goose Up
ALTER TABLE private_record_revisions ADD COLUMN counter_receipt bytea
    CHECK (counter_receipt IS NULL OR (invoice_number_tag IS NOT NULL AND octet_length(counter_receipt)=32));

-- +goose Down
ALTER TABLE private_record_revisions ADD CHECK (counter_receipt IS NULL);
ALTER TABLE private_record_revisions DROP COLUMN counter_receipt;
