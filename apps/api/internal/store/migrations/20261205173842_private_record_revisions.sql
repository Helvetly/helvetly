-- +goose Up
CREATE TABLE private_record_revisions (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    record_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 1117 AND 1048576),
    PRIMARY KEY (workspace_id, user_id, record_id, revision_id)
);

-- +goose Down
DROP TABLE private_record_revisions;
