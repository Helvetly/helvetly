-- +goose Up
CREATE TABLE private_folder_document_grants (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    object_key text NOT NULL,
    folder_id text NOT NULL REFERENCES document_folders(id) ON DELETE CASCADE,
    client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    participant_id text REFERENCES client_contacts(id) ON DELETE CASCADE,
    share_created_at timestamptz NOT NULL,
    envelope bytea NOT NULL CHECK (octet_length(envelope)=6432 AND get_byte(envelope,0)=2),
    UNIQUE NULLS NOT DISTINCT (document_id, folder_id, client_id, participant_id)
);

-- +goose Down
DROP TABLE private_folder_document_grants;
