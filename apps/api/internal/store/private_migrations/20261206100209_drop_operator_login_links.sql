-- +goose Up
DROP TABLE login_links;

-- +goose Down
CREATE TABLE login_links (
    id text NOT NULL,
    token_hash text NOT NULL,
    user_id text NOT NULL,
    workspace_id text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    CONSTRAINT login_links_pkey PRIMARY KEY (id),
    CONSTRAINT login_links_token_hash_key UNIQUE (token_hash)
);

ALTER TABLE login_links
    ADD CONSTRAINT login_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE login_links
    ADD CONSTRAINT login_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;
