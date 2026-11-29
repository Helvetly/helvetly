-- +goose Up
-- Storage and provider cleanup must survive a crash after the workspace rows are gone.
CREATE TABLE workspace_purges (
    workspace_id text PRIMARY KEY,
    object_keys  text[] NOT NULL,
    cloudflare_ids text[] NOT NULL,
    next_attempt_at timestamptz NOT NULL
);

CREATE INDEX workspace_purges_due ON workspace_purges (next_attempt_at);
CREATE INDEX workspaces_deleted_due ON workspaces (deleted_at) WHERE deleted_at IS NOT NULL;

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION offer_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' AND current_setting('helvetly.purge', true) = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'offer_audit is append-only';
END;
$$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION offer_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'offer_audit is append-only';
END;
$$;
-- +goose StatementEnd

DROP INDEX workspaces_deleted_due;
DROP TABLE workspace_purges;
