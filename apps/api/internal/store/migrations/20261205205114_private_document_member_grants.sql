-- +goose Up
CREATE TABLE private_document_member_grants (
    document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    recipient_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    envelope bytea NOT NULL CHECK (octet_length(envelope) = 6432 AND get_byte(envelope, 0) = 2),
    PRIMARY KEY (document_id, recipient_id)
);
CREATE INDEX private_document_member_grants_recipient ON private_document_member_grants (recipient_id);

-- +goose StatementBegin
CREATE FUNCTION revoke_departing_member_document_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM workspaces WHERE id = OLD.workspace_id AND deleted_at IS NULL) THEN
        DELETE FROM private_document_member_grants g USING documents d
        WHERE d.id = g.document_id AND d.workspace_id = OLD.workspace_id AND g.recipient_id = OLD.user_id;
    END IF;
    RETURN NULL;
END
$$;
-- +goose StatementEnd
CREATE TRIGGER revoke_departing_member_document_grants AFTER DELETE ON workspace_members
FOR EACH ROW EXECUTE FUNCTION revoke_departing_member_document_grants();

-- +goose Down
DROP TRIGGER revoke_departing_member_document_grants ON workspace_members;
DROP FUNCTION revoke_departing_member_document_grants();
DROP TABLE private_document_member_grants;
