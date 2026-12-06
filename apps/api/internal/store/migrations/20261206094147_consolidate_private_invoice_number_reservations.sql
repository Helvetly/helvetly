-- +goose Up
ALTER TABLE private_record_revisions
    ALTER COLUMN envelope DROP NOT NULL,
    DROP CONSTRAINT private_revisions_resource_allowed,
    DROP CONSTRAINT private_record_revisions_check1,
    ADD CONSTRAINT private_revisions_resource_allowed
        CHECK (read_resource IN ('','invoices','expenses','invoice-settings','invoice-numbering','legacy-invoice-number')),
    ADD CONSTRAINT private_record_revisions_check1
        CHECK (invoice_number_tag IS NULL OR
            (read_resource IN ('invoices','legacy-invoice-number') AND octet_length(invoice_number_tag) = 32)),
    ADD CONSTRAINT private_revisions_legacy_reservation
        CHECK (CASE WHEN read_resource = 'legacy-invoice-number'
            THEN invoice_number_tag IS NOT NULL AND envelope IS NULL AND created_by IS NULL
                AND parent_revision_id IS NULL AND counter_receipt IS NULL AND review_request_id IS NULL
                AND draft_migration_receipt IS NULL AND review_policy_digest IS NULL
            ELSE envelope IS NOT NULL END);

INSERT INTO private_record_revisions(workspace_id,record_id,revision_id,read_resource,invoice_number_tag)
SELECT workspace_id,gen_random_uuid(),gen_random_uuid(),'legacy-invoice-number',number_tag
FROM private_legacy_invoice_numbers;

DROP TABLE private_legacy_invoice_numbers;

-- +goose Down
CREATE TABLE private_legacy_invoice_numbers (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    number_tag bytea NOT NULL CHECK (octet_length(number_tag) = 32),
    PRIMARY KEY (workspace_id, number_tag)
);
INSERT INTO private_legacy_invoice_numbers(workspace_id,number_tag)
SELECT workspace_id,invoice_number_tag FROM private_record_revisions WHERE read_resource='legacy-invoice-number';
DELETE FROM private_record_revisions WHERE read_resource='legacy-invoice-number';

ALTER TABLE private_record_revisions
    ALTER COLUMN envelope SET NOT NULL,
    DROP CONSTRAINT private_revisions_legacy_reservation,
    DROP CONSTRAINT private_revisions_resource_allowed,
    DROP CONSTRAINT private_record_revisions_check1,
    ADD CONSTRAINT private_revisions_resource_allowed
        CHECK (read_resource IN ('','invoices','expenses','invoice-settings','invoice-numbering')),
    ADD CONSTRAINT private_record_revisions_check1
        CHECK (invoice_number_tag IS NULL OR (read_resource='invoices' AND octet_length(invoice_number_tag) = 32));
