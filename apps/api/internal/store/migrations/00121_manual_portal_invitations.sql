-- Portal invitations go out only when a member sends one (a client's or a participant's "Send invitation", or the
-- clients list's bulk action), never when a portal is turned on, so the workspace's switch for automatic invitations
-- goes. A participant's invitation records when it last went out, like a client's.

-- +goose Up
ALTER TABLE workspaces DROP COLUMN portal_invitations;
ALTER TABLE client_contacts ADD COLUMN portal_invited_at timestamp with time zone;

-- +goose Down
ALTER TABLE client_contacts DROP COLUMN portal_invited_at;
ALTER TABLE workspaces ADD COLUMN portal_invitations boolean NOT NULL DEFAULT true;
