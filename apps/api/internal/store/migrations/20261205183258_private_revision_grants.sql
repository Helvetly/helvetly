-- +goose Up
CREATE TABLE private_revision_grants (
    workspace_id text NOT NULL,
    record_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    recipient_id text NOT NULL,
    envelope bytea NOT NULL CHECK (octet_length(envelope) = 6432 AND get_byte(envelope,0) = 2),
    PRIMARY KEY (workspace_id, record_id, revision_id, recipient_id),
    FOREIGN KEY (workspace_id, record_id, revision_id)
        REFERENCES private_record_revisions ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, recipient_id)
        REFERENCES workspace_members ON DELETE CASCADE
);
CREATE INDEX private_revision_grants_recipient ON private_revision_grants (workspace_id, recipient_id);

-- +goose Down
DROP TABLE private_revision_grants;
