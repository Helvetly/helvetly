-- +goose Up
CREATE TABLE bank_payment_imports (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    transaction_key text NOT NULL,
    PRIMARY KEY (workspace_id, transaction_key)
);

-- +goose Down
DROP TABLE bank_payment_imports;
