-- +goose Up
CREATE TABLE private_invoice_review_decisions (
    workspace_id text NOT NULL,
    record_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    request_id uuid NOT NULL,
    reviewer_id text NOT NULL,
    commitment bytea NOT NULL CHECK (octet_length(commitment)=32),
    public_key bytea NOT NULL,
    signature bytea NOT NULL,
    PRIMARY KEY (workspace_id, record_id, revision_id, request_id, reviewer_id),
    FOREIGN KEY (workspace_id, record_id, revision_id)
        REFERENCES private_record_revisions ON DELETE CASCADE
);

-- +goose Down
DROP TABLE private_invoice_review_decisions;
