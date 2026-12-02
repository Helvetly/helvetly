-- A portal login's own interface language (per client and address, as its photo), so it follows the person to every
-- device; and when the client last chose its language of emails and documents in the portal (cleared when a member
-- changes it).
-- +goose Up
CREATE TABLE portal_languages (
    client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    email text NOT NULL,
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    language text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT portal_languages_email_check CHECK ((email = lower(email))),
    CONSTRAINT portal_languages_language_check CHECK ((language = ANY (ARRAY['en'::text, 'de'::text, 'fr'::text, 'it'::text, 'nl'::text, 'sv'::text, 'cs'::text]))),
    CONSTRAINT portal_languages_pkey PRIMARY KEY (client_id, email)
);
CREATE INDEX portal_languages_workspace ON portal_languages (workspace_id);
ALTER TABLE clients ADD COLUMN language_chosen_in_portal_at timestamp with time zone;

-- +goose Down
ALTER TABLE clients DROP COLUMN language_chosen_in_portal_at;
DROP TABLE portal_languages;
