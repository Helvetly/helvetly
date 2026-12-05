-- +goose Up
CREATE TABLE private_legacy_invoice_numbers (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    number_tag bytea NOT NULL CHECK (octet_length(number_tag) = 32),
    PRIMARY KEY (workspace_id, number_tag)
);

-- +goose Down
-- An occupied historical number must survive a downgrade.
ALTER TABLE private_legacy_invoice_numbers ADD CHECK (false);
DROP TABLE private_legacy_invoice_numbers;
