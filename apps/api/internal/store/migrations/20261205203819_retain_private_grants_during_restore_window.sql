-- +goose Up
ALTER TABLE private_revision_grants
    DROP CONSTRAINT private_revision_grants_workspace_id_recipient_id_fkey,
    ADD FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE;

-- +goose StatementBegin
CREATE FUNCTION revoke_departing_member_private_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM workspaces WHERE id = OLD.workspace_id AND deleted_at IS NULL) THEN
        DELETE FROM private_revision_grants WHERE workspace_id = OLD.workspace_id AND recipient_id = OLD.user_id;
    END IF;
    RETURN NULL;
END
$$;
-- +goose StatementEnd
CREATE TRIGGER revoke_departing_member_private_grants AFTER DELETE ON workspace_members
    FOR EACH ROW EXECUTE FUNCTION revoke_departing_member_private_grants();

-- +goose Down
DROP TRIGGER revoke_departing_member_private_grants ON workspace_members;
DROP FUNCTION revoke_departing_member_private_grants();
ALTER TABLE private_revision_grants DROP CONSTRAINT private_revision_grants_recipient_id_fkey;
ALTER TABLE private_revision_grants ADD FOREIGN KEY (workspace_id, recipient_id) REFERENCES workspace_members ON DELETE CASCADE;
