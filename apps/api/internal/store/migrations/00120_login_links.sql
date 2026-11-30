-- Login links (auth/login_link.go, `helvetly login-link`): the operator signs a person in for support or a reviewer.
-- Made only on the server's command line, never through the app. One use, kept only as the SHA-256 of its token;
-- using it opens a normal session for the person in the workspace, which must still have them as a member.

-- +goose Up
CREATE TABLE login_links (
    id           text PRIMARY KEY,
    token_hash   text NOT NULL UNIQUE,
    user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    note         text NOT NULL DEFAULT '',
    created_at   timestamp with time zone NOT NULL,
    expires_at   timestamp with time zone NOT NULL,
    used_at      timestamp with time zone
);

-- +goose Down
DROP TABLE login_links;
