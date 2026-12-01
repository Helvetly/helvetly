-- A whole folder shared with a client's portal (or one participant of a company client) or by a public link: it shows
-- every live file in the folder and in its live subfolders as they are when read, so a file added later appears and a
-- file moved out or trashed is gone. denied: the sharer's source-record restrictions (store.DocumentRestriction) when
-- it was shared, applied to every file read through it, so a folder never opens a file its sharer could not share.

-- +goose Up
CREATE TABLE folder_shares (
    folder_id text NOT NULL REFERENCES document_folders(id) ON DELETE CASCADE,
    client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    contact_id text REFERENCES client_contacts(id) ON DELETE CASCADE, -- a participant's own share; NULL: the client's
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    shared_by text REFERENCES users(id) ON DELETE SET NULL,
    denied smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL,
    expires_at timestamptz,
    UNIQUE NULLS NOT DISTINCT (folder_id, client_id, contact_id)
);
CREATE INDEX folder_shares_client ON folder_shares (workspace_id, client_id);

CREATE TABLE folder_share_links (
    id text PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    folder_id text NOT NULL REFERENCES document_folders(id) ON DELETE CASCADE,
    token_hash bytea NOT NULL UNIQUE,
    denied smallint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL,
    expires_at timestamptz
);
CREATE INDEX folder_share_links_folder ON folder_share_links (folder_id, created_at DESC);

-- +goose Down
DROP TABLE folder_share_links;
DROP TABLE folder_shares;
