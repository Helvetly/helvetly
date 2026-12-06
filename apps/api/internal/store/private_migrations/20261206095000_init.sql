-- +goose Up

-- Fresh private schema. The full application uses its own migration history.

CREATE TABLE users (
    id text NOT NULL,
    email text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    avatar_url text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    language text CHECK (language IN ('en', 'de', 'fr', 'it', 'nl', 'sv', 'cs')),
    notification_prefs jsonb DEFAULT '{}'::jsonb NOT NULL,
    photo_key text,
    photo_type text,
    photo_size bigint,
    photo_sha256 text,
    CONSTRAINT users_photo_complete CHECK ((((photo_key IS NULL) = (photo_type IS NULL)) AND ((photo_key IS NULL) = (photo_size IS NULL)) AND ((photo_key IS NULL) = (photo_sha256 IS NULL)))),
    CONSTRAINT users_photo_sha256_check CHECK ((photo_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT users_email_key UNIQUE (email),
    CONSTRAINT users_pkey PRIMARY KEY (id)
);

CREATE TABLE workspaces (
    id text NOT NULL,
    name text NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    onboarded_at timestamp with time zone,
    deleted_at timestamp with time zone,
    logo_file_id text CHECK (logo_file_id IS NULL),
    require_private_document_uploads boolean NOT NULL DEFAULT true CHECK (require_private_document_uploads),
    private_numbering_only boolean NOT NULL DEFAULT false,
    private_counter_revision bigint NOT NULL DEFAULT 0 CHECK (private_counter_revision >= 0),
    private_counter_envelope bytea CHECK (octet_length(private_counter_envelope) BETWEEN 29 AND 1048576),
    CHECK ((private_counter_revision = 0) = (private_counter_envelope IS NULL)),
    portal_off boolean DEFAULT false NOT NULL,
    reply_to_email text,
    email_footer text DEFAULT ''::text NOT NULL,
    session_reminders boolean DEFAULT true NOT NULL,
    accepted_terms_by text,
    accepted_terms_version text,
    plan_choice_required boolean DEFAULT true NOT NULL,
    plan_chosen_at timestamp with time zone,
    number_format text,
    CONSTRAINT workspaces_number_format_check CHECK ((length(number_format) <= 35)),
    CONSTRAINT workspaces_terms_acceptance_check CHECK ((((accepted_terms_by IS NULL) AND (accepted_terms_version IS NULL)) OR ((accepted_terms_by IS NOT NULL) AND (accepted_terms_version IS NOT NULL) AND (onboarded_at IS NOT NULL)))),
    CONSTRAINT workspaces_pkey PRIMARY KEY (id)
);

CREATE INDEX workspaces_deleted_due ON workspaces (deleted_at) WHERE (deleted_at IS NOT NULL);

CREATE TABLE workspace_members (
    workspace_id text NOT NULL,
    private_review_fingerprint bytea CHECK (octet_length(private_review_fingerprint) = 32),
    user_id text NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    scopes text[],
    CONSTRAINT workspace_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text]))),
    CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX workspace_members_user ON workspace_members (user_id);

CREATE TABLE workspace_invitations (
    id text NOT NULL,
    workspace_id text NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    token_hash text NOT NULL,
    invited_by text,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by text,
    revoked_at timestamp with time zone,
    scopes text[],
    CONSTRAINT workspace_invitations_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text]))),
    CONSTRAINT workspace_invitations_pkey PRIMARY KEY (id),
    CONSTRAINT workspace_invitations_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX workspace_invitations_email ON workspace_invitations (email);

CREATE UNIQUE INDEX workspace_invitations_open ON workspace_invitations (workspace_id, email) WHERE ((accepted_at IS NULL) AND (revoked_at IS NULL));

CREATE TABLE sessions (
    id text NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    user_id text NOT NULL,
    workspace_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    user_agent text DEFAULT ''::text NOT NULL,
    ip text DEFAULT ''::text NOT NULL,
    last_active_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sessions_pkey PRIMARY KEY (id),
    CONSTRAINT sessions_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX sessions_expires ON sessions (expires_at);

CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE user_identities (
    provider text NOT NULL,
    subject text NOT NULL,
    user_id text NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT user_identities_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'email'::text]))),
    CONSTRAINT user_identities_pkey PRIMARY KEY (provider, subject)
);

CREATE INDEX user_identities_user ON user_identities (user_id);

CREATE TABLE email_codes (
    id text NOT NULL,
    email text NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    client text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    CONSTRAINT email_codes_pkey PRIMARY KEY (id)
);

CREATE INDEX email_codes_email ON email_codes (email, created_at);

CREATE TABLE passkey_challenges (
    id text NOT NULL,
    purpose text NOT NULL,
    user_id text,
    session jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT passkey_challenges_purpose_check CHECK ((purpose = ANY (ARRAY['register'::text, 'sign_in'::text]))),
    CONSTRAINT passkey_challenges_pkey PRIMARY KEY (id)
);

CREATE INDEX passkey_challenges_created ON passkey_challenges (created_at);

CREATE TABLE passkeys (
    id text NOT NULL,
    user_id text NOT NULL,
    credential_id text NOT NULL,
    name text NOT NULL,
    credential jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT passkeys_credential_id_key UNIQUE (credential_id),
    CONSTRAINT passkeys_pkey PRIMARY KEY (id)
);

CREATE INDEX passkeys_user ON passkeys (user_id);

CREATE TABLE account_two_factor (
    user_id text NOT NULL,
    secret text NOT NULL,
    pending_secret text,
    pending_expires_at timestamp with time zone,
    enabled boolean DEFAULT false NOT NULL,
    last_step bigint DEFAULT '-1'::integer NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    CONSTRAINT account_two_factor_pkey PRIMARY KEY (user_id)
);

CREATE TABLE account_recovery_codes (
    user_id text NOT NULL,
    code_hash text NOT NULL,
    CONSTRAINT account_recovery_codes_pkey PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE account_login_challenges (
    token_hash text NOT NULL,
    user_id text NOT NULL,
    workspace_id text NOT NULL,
    next_path text DEFAULT '/'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT account_login_challenges_pkey PRIMARY KEY (token_hash)
);

CREATE INDEX account_login_challenges_expires ON account_login_challenges (expires_at);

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

ALTER TABLE account_login_challenges
    ADD CONSTRAINT account_login_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE account_login_challenges
    ADD CONSTRAINT account_login_challenges_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE account_recovery_codes
    ADD CONSTRAINT account_recovery_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE account_two_factor
    ADD CONSTRAINT account_two_factor_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE login_links
    ADD CONSTRAINT login_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE login_links
    ADD CONSTRAINT login_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE passkey_challenges
    ADD CONSTRAINT passkey_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE passkeys
    ADD CONSTRAINT passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE sessions
    ADD CONSTRAINT sessions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE user_identities
    ADD CONSTRAINT user_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE workspace_invitations
    ADD CONSTRAINT workspace_invitations_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE workspace_invitations
    ADD CONSTRAINT workspace_invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE workspace_invitations
    ADD CONSTRAINT workspace_invitations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE workspace_members
    ADD CONSTRAINT workspace_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

CREATE TABLE private_record_revisions (
    workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    record_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    created_by text REFERENCES users(id) ON DELETE SET NULL,
    parent_revision_id uuid,
    envelope bytea CHECK (octet_length(envelope) BETWEEN 1117 AND 1048576),
    read_resource text NOT NULL DEFAULT '' CHECK (read_resource IN
        ('','invoices','expenses','invoice-settings','invoice-numbering','legacy-invoice-number')),
    invoice_number_tag bytea CHECK (invoice_number_tag IS NULL OR (octet_length(invoice_number_tag) = 32
        AND read_resource IN ('invoices','legacy-invoice-number'))),
    counter_receipt bytea CHECK (counter_receipt IS NULL OR (octet_length(counter_receipt) = 32 AND invoice_number_tag IS NOT NULL)),
    review_request_id uuid,
    review_policy_digest bytea CHECK (octet_length(review_policy_digest) = 32),
    draft_migration_receipt bytea CHECK (octet_length(draft_migration_receipt) = 32),
    PRIMARY KEY (workspace_id, record_id, revision_id),
    FOREIGN KEY (workspace_id, record_id, parent_revision_id)
        REFERENCES private_record_revisions (workspace_id, record_id, revision_id),
    CHECK (revision_id <> parent_revision_id),
    CHECK (CASE WHEN read_resource = 'legacy-invoice-number'
        THEN invoice_number_tag IS NOT NULL AND envelope IS NULL AND created_by IS NULL
            AND parent_revision_id IS NULL AND counter_receipt IS NULL AND review_request_id IS NULL
            AND draft_migration_receipt IS NULL AND review_policy_digest IS NULL
        ELSE envelope IS NOT NULL END)
);
CREATE UNIQUE INDEX private_revision_one_successor ON private_record_revisions (workspace_id, record_id, parent_revision_id)
    WHERE parent_revision_id IS NOT NULL;
CREATE UNIQUE INDEX private_issued_invoice_number ON private_record_revisions (workspace_id, invoice_number_tag)
    WHERE invoice_number_tag IS NOT NULL;
CREATE UNIQUE INDEX private_issued_invoice_record ON private_record_revisions (workspace_id, record_id)
    WHERE invoice_number_tag IS NOT NULL;
CREATE UNIQUE INDEX private_invoice_numbering_root ON private_record_revisions (workspace_id)
    WHERE read_resource = 'invoice-numbering';
CREATE UNIQUE INDEX private_draft_one_migration ON private_record_revisions (workspace_id, record_id)
    WHERE draft_migration_receipt IS NOT NULL;

CREATE TABLE private_revision_grants (
    workspace_id text NOT NULL,
    record_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    recipient_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    envelope bytea NOT NULL CHECK (octet_length(envelope) = 6432 AND get_byte(envelope,0) = 2),
    part_grants jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(part_grants) = 'object'),
    PRIMARY KEY (workspace_id, record_id, revision_id, recipient_id),
    FOREIGN KEY (workspace_id,record_id,revision_id)
        REFERENCES private_record_revisions (workspace_id,record_id,revision_id) ON DELETE CASCADE
);
CREATE INDEX private_revision_grants_recipient ON private_revision_grants (workspace_id, recipient_id);
CREATE INDEX private_revision_grants_by_recipient ON private_revision_grants (recipient_id);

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
DROP TABLE private_revision_grants, private_record_revisions, login_links, account_login_challenges, account_recovery_codes, account_two_factor, passkeys, passkey_challenges, email_codes, user_identities, sessions, workspace_invitations, workspace_members, workspaces, users;
DROP FUNCTION revoke_departing_member_private_grants();
