-- The schema and reference data that the numbered migrations 00001 to 00130 produced, squashed into one baseline.
-- Generated from `pg_dump --schema-only` of a database migrated with them (main at 7cdbdf22) and checked against it:
-- the schema dump and the rows below are identical. A database migrated with them is recorded at this version
-- without running it (store.adoptBaseline).

-- +goose Up
-- +goose StatementBegin
CREATE FUNCTION financial_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Deleting a whole workspace sets helvetly.purge for its transaction; nothing else may change the trail.
    IF TG_OP = 'DELETE' AND current_setting('helvetly.purge', true) = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'financial_events is append-only';
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION invoice_xml_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' AND current_setting('helvetly.purge', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'invoice XML archive is append-only';
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION limit_plans_published_now() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Values join an offer only in the transaction that publishes it.
    IF NOT EXISTS (SELECT 1 FROM offer_versions WHERE id = NEW.offer_id AND published_at = now()) THEN
        RAISE EXCEPTION 'limit_plans of a published offer are immutable: publish a new version';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION offer_audit_append_only() RETURNS trigger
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

-- +goose StatementBegin
CREATE FUNCTION offers_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION '% of a published offer is immutable: publish a new version', TG_TABLE_NAME;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION pay_terms_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; -- the API deletes only terms not yet in effect
    RAISE EXCEPTION 'pay terms are append-only';
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION payroll_approved_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_setting('helvetly.purge', true) = 'on' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'approved' THEN RAISE EXCEPTION 'an approved payroll entry cannot be deleted'; END IF;
        RETURN OLD;
    END IF;
    IF OLD.status = 'approved' AND (NEW.status, NEW.employee_id, NEW.employing_entity, NEW.period_start, NEW.period_end,
        NEW.pay_date, NEW.currency, NEW.gross, NEW.deductions, NEW.net, NEW.employer_costs, NEW.source, NEW.source_ref,
        NEW.supersedes_id, NEW.approved_by, NEW.approved_at, NEW.note)
        IS DISTINCT FROM (OLD.status, OLD.employee_id, OLD.employing_entity, OLD.period_start, OLD.period_end,
        OLD.pay_date, OLD.currency, OLD.gross, OLD.deductions, OLD.net, OLD.employer_costs, OLD.source, OLD.source_ref,
        OLD.supersedes_id, OLD.approved_by, OLD.approved_at, OLD.note) THEN
        RAISE EXCEPTION 'an approved payroll entry cannot be changed; record a correction';
    END IF;
    IF OLD.superseded_by IS NOT NULL AND NEW.superseded_by IS DISTINCT FROM OLD.superseded_by THEN
        RAISE EXCEPTION 'a superseded payroll entry stays superseded';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION payroll_components_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE entry text := CASE WHEN TG_OP = 'INSERT' THEN NEW.entry_id ELSE OLD.entry_id END;
BEGIN
    IF current_setting('helvetly.purge', true) = 'on' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    PERFORM 1 FROM payroll_entries WHERE id = entry AND status = 'approved';
    IF FOUND THEN RAISE EXCEPTION 'an approved payroll entry cannot be changed; record a correction'; END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION quote_revisions_as_sent() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
        OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
        OR NEW.sent_to IS DISTINCT FROM OLD.sent_to OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
        OR NEW.pdf_key IS DISTINCT FROM OLD.pdf_key OR NEW.created_at IS DISTINCT FROM OLD.created_at
        OR (OLD.outcome IS NOT NULL AND (NEW.outcome IS DISTINCT FROM OLD.outcome
            OR NEW.outcome_at IS DISTINCT FROM OLD.outcome_at OR NEW.outcome_by IS DISTINCT FROM OLD.outcome_by
            OR NEW.reason IS DISTINCT FROM OLD.reason)) THEN
        RAISE EXCEPTION 'quote_revisions: a sent revision is kept as it was sent';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION require_active_account() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
    PERFORM 1 FROM users WHERE id = NEW.user_id AND deleted_at IS NULL FOR KEY SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account is not active' USING ERRCODE = '23514', CONSTRAINT = 'active_account_reference';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION signature_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Deleting a whole workspace sets helvetly.purge for its transaction; nothing else may change the trail.
    IF TG_OP = 'DELETE' AND current_setting('helvetly.purge', true) = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'signature_events is append-only';
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;
-- +goose StatementEnd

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
CREATE TRIGGER login_challenge_active_account BEFORE INSERT OR UPDATE OF user_id ON account_login_challenges FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE account_recovery_codes (
    user_id text NOT NULL,
    code_hash text NOT NULL,
    CONSTRAINT account_recovery_codes_pkey PRIMARY KEY (user_id, code_hash)
);
CREATE TRIGGER recovery_code_active_account BEFORE INSERT OR UPDATE OF user_id ON account_recovery_codes FOR EACH ROW EXECUTE FUNCTION require_active_account();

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
CREATE TRIGGER two_factor_active_account BEFORE INSERT OR UPDATE OF user_id ON account_two_factor FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE admin_alerts (
    id bigint NOT NULL,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ready_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_alerts_pkey PRIMARY KEY (id)
);
ALTER TABLE admin_alerts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
CREATE INDEX admin_alerts_ready ON admin_alerts (ready_at, id);

CREATE TABLE admin_bot_lease (
    id boolean DEFAULT true NOT NULL,
    holder text NOT NULL,
    until timestamp with time zone NOT NULL,
    update_offset bigint DEFAULT 0 NOT NULL,
    CONSTRAINT admin_bot_lease_id_check CHECK (id),
    CONSTRAINT admin_bot_lease_pkey PRIMARY KEY (id)
);

CREATE TABLE ai_calls (
    id text NOT NULL,
    workspace_id text NOT NULL,
    period text NOT NULL,
    kind text NOT NULL,
    operation text NOT NULL,
    step text NOT NULL,
    call_group text DEFAULT ''::text NOT NULL,
    status text NOT NULL,
    rate_card text NOT NULL,
    model text NOT NULL,
    tier text NOT NULL,
    region text NOT NULL,
    reserved_tokens bigint NOT NULL,
    reserved_micros bigint NOT NULL,
    input_tokens bigint,
    cached_input_tokens bigint,
    output_tokens bigint,
    reasoning_tokens bigint,
    total_tokens bigint,
    cost_micros bigint,
    reported_model text DEFAULT ''::text NOT NULL,
    reported_tier text DEFAULT ''::text NOT NULL,
    request_id text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    settled_at timestamp with time zone,
    pool text NOT NULL,
    failure text DEFAULT ''::text NOT NULL,
    CONSTRAINT ai_calls_period_check CHECK ((period ~ '^[0-9]{4}-[0-9]{2}$'::text)),
    CONSTRAINT ai_calls_pool_check CHECK ((pool = ANY (ARRAY['heidi'::text, 'automation'::text]))),
    CONSTRAINT ai_calls_reserved_micros_check CHECK ((reserved_micros >= 0)),
    CONSTRAINT ai_calls_reserved_tokens_check CHECK ((reserved_tokens >= 0)),
    CONSTRAINT ai_calls_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'settled'::text, 'cost_pending'::text, 'uncertain'::text]))),
    CONSTRAINT ai_calls_pkey PRIMARY KEY (id)
);
CREATE INDEX ai_calls_group ON ai_calls (workspace_id, call_group) WHERE (call_group <> ''::text);
CREATE UNIQUE INDEX ai_calls_in_flight ON ai_calls (workspace_id, pool) WHERE (status = 'reserved'::text);
CREATE INDEX ai_calls_operation ON ai_calls (workspace_id, operation);

CREATE TABLE ai_pack_checkouts (
    id text NOT NULL,
    workspace_id text NOT NULL,
    offer_id text NOT NULL,
    pool text NOT NULL,
    pack text NOT NULL,
    tokens bigint NOT NULL,
    cost_micros bigint NOT NULL,
    currency text NOT NULL,
    amount bigint NOT NULL,
    price_id text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT ai_pack_checkouts_amount_check CHECK ((amount > 0)),
    CONSTRAINT ai_pack_checkouts_cost_micros_check CHECK ((cost_micros > 0)),
    CONSTRAINT ai_pack_checkouts_pool_check CHECK ((pool = ANY (ARRAY['heidi'::text, 'automation'::text]))),
    CONSTRAINT ai_pack_checkouts_tokens_check CHECK ((tokens > 0)),
    CONSTRAINT ai_pack_checkouts_pkey PRIMARY KEY (id)
);
CREATE INDEX ai_pack_checkouts_workspace ON ai_pack_checkouts (workspace_id, created_at);

CREATE TABLE ai_token_packs (
    checkout_session_id text NOT NULL,
    workspace_id text NOT NULL,
    period text NOT NULL,
    tokens bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    revoked bigint DEFAULT 0 NOT NULL,
    revoked_at timestamp with time zone,
    pool text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used bigint DEFAULT 0 NOT NULL,
    cost_micros bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ai_token_packs_cost_check CHECK ((cost_micros >= 0)),
    CONSTRAINT ai_token_packs_period_check CHECK ((period ~ '^[0-9]{4}-[0-9]{2}$'::text)),
    CONSTRAINT ai_token_packs_pool_check CHECK ((pool = ANY (ARRAY['heidi'::text, 'automation'::text]))),
    CONSTRAINT ai_token_packs_revoked_check CHECK (((revoked >= 0) AND (revoked <= tokens))),
    CONSTRAINT ai_token_packs_spent_check CHECK (((used >= 0) AND ((used + revoked) <= tokens))),
    CONSTRAINT ai_token_packs_tokens_check CHECK ((tokens > 0)),
    CONSTRAINT ai_token_packs_pkey PRIMARY KEY (checkout_session_id)
);
CREATE INDEX ai_token_packs_open ON ai_token_packs (workspace_id, pool, expires_at);

CREATE TABLE api_request_windows (
    workspace_id text NOT NULL,
    pool text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    requests bigint NOT NULL,
    CONSTRAINT api_request_windows_pool_check CHECK ((pool = ANY (ARRAY['read'::text, 'write'::text]))),
    CONSTRAINT api_request_windows_pkey PRIMARY KEY (workspace_id, pool, window_start)
);

CREATE TABLE api_tokens (
    id text NOT NULL,
    user_id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    token_hash text NOT NULL,
    prefix text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    last_used_at timestamp with time zone,
    scopes text[] NOT NULL,
    CONSTRAINT api_tokens_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT api_tokens_scopes CHECK ((cardinality(scopes) > 0)),
    CONSTRAINT api_tokens_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT api_tokens_pkey PRIMARY KEY (id),
    CONSTRAINT api_tokens_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX api_tokens_user ON api_tokens (user_id);
CREATE INDEX api_tokens_workspace ON api_tokens (workspace_id);

CREATE TABLE approval_authors (
    workspace_id text NOT NULL,
    doc_id text NOT NULL,
    user_id text NOT NULL,
    CONSTRAINT approval_authors_pkey PRIMARY KEY (doc_id, user_id)
);

CREATE TABLE approval_decisions (
    request_id text NOT NULL,
    user_id text NOT NULL,
    decision text NOT NULL,
    group_ids text[] DEFAULT '{}'::text[] NOT NULL,
    comment text,
    at timestamp with time zone NOT NULL,
    CONSTRAINT approval_decisions_comment_check CHECK ((char_length(comment) <= 1000)),
    CONSTRAINT approval_decisions_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'reject'::text]))),
    CONSTRAINT approval_decisions_pkey PRIMARY KEY (request_id, user_id)
);

CREATE TABLE approval_group_members (
    group_id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    CONSTRAINT approval_group_members_pkey PRIMARY KEY (group_id, user_id)
);
CREATE INDEX approval_group_members_user ON approval_group_members (workspace_id, user_id);

CREATE TABLE approval_groups (
    id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT approval_groups_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT approval_groups_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX approval_groups_name ON approval_groups (workspace_id, lower(name));

CREATE TABLE approval_policies (
    workspace_id text NOT NULL,
    doc_type text NOT NULL,
    enabled boolean NOT NULL,
    min_total numeric(18,2),
    rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT approval_policies_doc_type_check CHECK ((doc_type = ANY (ARRAY['invoice'::text, 'credit_note'::text, 'debit_note'::text, 'corrected'::text, 'quote'::text, 'expense'::text]))),
    CONSTRAINT approval_policies_min_total_check CHECK ((min_total >= (0)::numeric)),
    CONSTRAINT approval_policies_pkey PRIMARY KEY (workspace_id, doc_type)
);

CREATE TABLE approval_requests (
    id text NOT NULL,
    workspace_id text NOT NULL,
    doc_type text NOT NULL,
    doc_id text NOT NULL,
    status text NOT NULL,
    rules jsonb NOT NULL,
    submitted_by text NOT NULL,
    submitted_at timestamp with time zone NOT NULL,
    ended_by text,
    ended_at timestamp with time zone,
    comment text,
    CONSTRAINT approval_requests_comment_check CHECK ((char_length(comment) <= 1000)),
    CONSTRAINT approval_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text, 'reset'::text]))),
    CONSTRAINT approval_requests_pkey PRIMARY KEY (id)
);
CREATE INDEX approval_requests_doc ON approval_requests (workspace_id, doc_id, submitted_at);
CREATE UNIQUE INDEX approval_requests_open ON approval_requests (doc_id) WHERE (status = ANY (ARRAY['pending'::text, 'approved'::text]));
CREATE INDEX approval_requests_pending ON approval_requests (workspace_id) WHERE (status = 'pending'::text);

CREATE TABLE billing_checkouts (
    id text NOT NULL,
    workspace_id text NOT NULL,
    offer_id text NOT NULL,
    plan text NOT NULL,
    billing_interval text NOT NULL,
    currency text NOT NULL,
    price_id text NOT NULL,
    seats bigint NOT NULL,
    trial boolean NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    settled_subscription text,
    settled_at timestamp with time zone,
    CONSTRAINT billing_checkouts_seats_check CHECK ((seats >= 1)),
    CONSTRAINT billing_checkouts_pkey PRIMARY KEY (id)
);
CREATE INDEX billing_checkouts_workspace ON billing_checkouts (workspace_id, created_at);

CREATE TABLE billing_disputes (
    id text NOT NULL,
    workspace_id text NOT NULL,
    status text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT billing_disputes_pkey PRIMARY KEY (id)
);
CREATE INDEX billing_disputes_workspace ON billing_disputes (workspace_id);

CREATE TABLE calendar_adopted_series (
    connection_id text NOT NULL,
    series_id text NOT NULL,
    event_id text NOT NULL,
    CONSTRAINT calendar_adopted_series_pkey PRIMARY KEY (connection_id, series_id)
);
CREATE INDEX calendar_adopted_series_event ON calendar_adopted_series (event_id);

CREATE TABLE calendar_busy (
    connection_id text NOT NULL,
    external_id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    details bytea,
    series_id text,
    CONSTRAINT calendar_busy_check CHECK ((ends_at > starts_at)),
    CONSTRAINT calendar_busy_pkey PRIMARY KEY (connection_id, external_id)
);
CREATE INDEX calendar_busy_host ON calendar_busy (workspace_id, user_id, starts_at);
CREATE INDEX calendar_busy_series ON calendar_busy (connection_id, series_id) WHERE (series_id IS NOT NULL);

CREATE TABLE calendar_connections (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    provider text NOT NULL,
    account_email text NOT NULL,
    external_account_id text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    refresh_token bytea,
    access_token bytea,
    access_expires_at timestamp with time zone,
    push_calendar_id text,
    status text DEFAULT 'active'::text NOT NULL,
    error text,
    last_synced_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT calendar_connections_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text]))),
    CONSTRAINT calendar_connections_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'error'::text]))),
    CONSTRAINT calendar_connections_pkey PRIMARY KEY (id),
    CONSTRAINT calendar_connections_workspace_id_user_id_provider_key UNIQUE (workspace_id, user_id, provider)
);
CREATE UNIQUE INDEX calendar_connections_account ON calendar_connections (workspace_id, provider, external_account_id);

CREATE TABLE calendar_event_links (
    connection_id text NOT NULL,
    occurrence_id text NOT NULL,
    external_id text NOT NULL,
    etag text,
    pushed_sequence integer DEFAULT 0 NOT NULL,
    state text DEFAULT 'ok'::text NOT NULL,
    adopted boolean DEFAULT false NOT NULL,
    CONSTRAINT calendar_event_links_state_check CHECK ((state = ANY (ARRAY['ok'::text, 'detached'::text]))),
    CONSTRAINT calendar_event_links_connection_id_external_id_key UNIQUE (connection_id, external_id),
    CONSTRAINT calendar_event_links_pkey PRIMARY KEY (connection_id, occurrence_id)
);

CREATE TABLE calendar_feeds (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    token_hash bytea NOT NULL,
    token_sealed bytea NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_fetched_at timestamp with time zone,
    CONSTRAINT calendar_feeds_pkey PRIMARY KEY (workspace_id, user_id),
    CONSTRAINT calendar_feeds_token_hash_key UNIQUE (token_hash)
);

CREATE TABLE calendar_link_dismissals (
    connection_id text NOT NULL,
    key text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT calendar_link_dismissals_pkey PRIMARY KEY (connection_id, key)
);

CREATE TABLE calendar_push_queue (
    connection_id text NOT NULL,
    occurrence_id text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    queued_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    leased_until timestamp with time zone,
    CONSTRAINT calendar_push_queue_pkey PRIMARY KEY (connection_id, occurrence_id)
);
CREATE INDEX calendar_push_queue_due ON calendar_push_queue (due_at);

CREATE TABLE calendar_sources (
    connection_id text NOT NULL,
    calendar_id text NOT NULL,
    name text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    busy boolean DEFAULT false NOT NULL,
    sync_token text,
    due_at timestamp with time zone NOT NULL,
    full_resync boolean DEFAULT true NOT NULL,
    color text,
    share_details boolean DEFAULT false NOT NULL,
    CONSTRAINT calendar_sources_color_check CHECK ((color ~ '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT calendar_sources_pkey PRIMARY KEY (connection_id, calendar_id)
);
CREATE INDEX calendar_sources_due ON calendar_sources (due_at) WHERE busy;

CREATE TABLE calendar_watches (
    id text NOT NULL,
    connection_id text NOT NULL,
    calendar_id text NOT NULL,
    provider_id text NOT NULL,
    resource_id text,
    secret_hash bytea NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT calendar_watches_pkey PRIMARY KEY (id),
    CONSTRAINT calendar_watches_provider_id_key UNIQUE (provider_id)
);
CREATE INDEX calendar_watches_expiry ON calendar_watches (expires_at);

CREATE TABLE client_change_requests (
    id text NOT NULL,
    workspace_id text NOT NULL,
    client_id text NOT NULL,
    contact_id text,
    fields jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    decided_by text,
    applied_fields text[],
    reject_reason text,
    CONSTRAINT client_change_requests_reject_reason_check CHECK ((char_length(reject_reason) <= 500)),
    CONSTRAINT client_change_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT client_change_requests_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX client_change_requests_pending ON client_change_requests (client_id) WHERE (status = 'pending'::text);

CREATE TABLE client_contacts (
    id text NOT NULL,
    client_id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    role text,
    email text,
    phone text,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    roles text[] DEFAULT '{contact}'::text[] NOT NULL,
    portal_enabled boolean DEFAULT false NOT NULL,
    street text,
    street_number text,
    zip text,
    city text,
    country text,
    vat_number text,
    portal_invited_at timestamp with time zone,
    CONSTRAINT client_contacts_city_check CHECK ((char_length(city) <= 100)),
    CONSTRAINT client_contacts_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT client_contacts_roles_check CHECK (cardinality(roles) BETWEEN 1 AND 2 AND roles <@ ARRAY['contact'::text, 'participant'::text]),
    CONSTRAINT client_contacts_street_check CHECK ((char_length(street) <= 200)),
    CONSTRAINT client_contacts_street_number_check CHECK ((char_length(street_number) <= 20)),
    CONSTRAINT client_contacts_vat_number_check CHECK ((char_length(vat_number) <= 50)),
    CONSTRAINT client_contacts_zip_check CHECK ((char_length(zip) <= 20)),
    CONSTRAINT client_contacts_pkey PRIMARY KEY (id)
);
CREATE INDEX client_contacts_client ON client_contacts (client_id, created_at);
CREATE UNIQUE INDEX client_contacts_one_primary ON client_contacts (client_id) WHERE is_primary;
CREATE INDEX client_contacts_participant_email ON client_contacts (workspace_id, lower(email)) WHERE ('participant'::text = ANY (roles));

CREATE TABLE clients (
    id text NOT NULL,
    workspace_id text NOT NULL,
    number bigint NOT NULL,
    name text NOT NULL,
    preferred_name text,
    is_company boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    email text,
    billing_email text,
    phone text,
    website text,
    street text,
    street_number text,
    apt text,
    zip text,
    city text,
    country text,
    vat_number text,
    language text,
    currency text,
    payment_terms_days integer,
    internal_id text,
    note text,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    electronic_address jsonb,
    registration_number text,
    dunning_enabled boolean DEFAULT true NOT NULL,
    einvoice_format text DEFAULT 'none'::text NOT NULL,
    leitweg_id text,
    region text,
    portal_enabled boolean DEFAULT false NOT NULL,
    portal_invited_at timestamp with time zone,
    portal_signed_in_at timestamp with time zone,
    verified_uid text,
    uid_verified_at timestamp with time zone,
    time_zone text,
    documents_to text DEFAULT 'company'::text NOT NULL,
    merged_into text,
    merged_participant text,
    archived_at timestamp with time zone,
    CONSTRAINT clients_documents_to_check CHECK ((documents_to = ANY (ARRAY['company'::text, 'participants'::text]))),
    CONSTRAINT clients_einvoice_format_check CHECK ((einvoice_format = ANY (ARRAY['none'::text, 'xrechnung_ubl'::text, 'xrechnung_cii'::text, 'peppol'::text, 'factur_x'::text]))),
    CONSTRAINT clients_electronic_address_object CHECK (((electronic_address IS NULL) OR (jsonb_typeof(electronic_address) = 'object'::text))),
    CONSTRAINT clients_language_check CHECK ((language = ANY (ARRAY['de'::text, 'fr'::text, 'it'::text, 'en'::text]))),
    CONSTRAINT clients_payment_terms_days_check CHECK (((payment_terms_days >= 0) AND (payment_terms_days <= 365))),
    CONSTRAINT clients_time_zone_check CHECK ((char_length(time_zone) <= 64)),
    CONSTRAINT clients_uid_verified_together CHECK (((verified_uid IS NULL) = (uid_verified_at IS NULL))),
    CONSTRAINT clients_verified_uid_check CHECK ((verified_uid ~ '^CHE-[0-9]{3}\.[0-9]{3}\.[0-9]{3}$'::text)),
    CONSTRAINT clients_pkey PRIMARY KEY (id),
    CONSTRAINT clients_workspace_id_number_key UNIQUE (workspace_id, number)
);
CREATE INDEX clients_workspace_created ON clients (workspace_id, created_at) WHERE (deleted_at IS NULL);

CREATE TABLE closed_periods (
    workspace_id text NOT NULL,
    month text NOT NULL,
    closed_at timestamp with time zone NOT NULL,
    closed_by text,
    CONSTRAINT closed_periods_month_check CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT closed_periods_pkey PRIMARY KEY (workspace_id, month)
);

CREATE TABLE contract_counters (
    workspace_id text NOT NULL,
    year integer NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT contract_counters_pkey PRIMARY KEY (workspace_id, year)
);

CREATE TABLE digest_days (
    workspace_id text NOT NULL,
    day date NOT NULL,
    keys text[],
    roundup boolean DEFAULT true NOT NULL,
    CONSTRAINT digest_days_pkey PRIMARY KEY (workspace_id, day)
);

CREATE TABLE digest_deliveries (
    workspace_id text NOT NULL,
    occurrence text NOT NULL,
    user_id text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    message jsonb,
    CONSTRAINT digest_deliveries_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'uncertain'::text, 'accepted'::text]))),
    CONSTRAINT digest_deliveries_pkey PRIMARY KEY (workspace_id, occurrence, user_id)
);
CREATE INDEX digest_deliveries_pending ON digest_deliveries (workspace_id) WHERE (state = 'pending'::text);

CREATE TABLE document_filings (
    document_id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    may_move boolean NOT NULL,
    status text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    due_at timestamp with time zone NOT NULL,
    from_folder_id text,
    folder_id text,
    created_folder boolean DEFAULT false NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    contract_reason text,
    language text,
    CONSTRAINT document_filings_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'filed'::text, 'skipped'::text, 'undone'::text]))),
    CONSTRAINT document_filings_pkey PRIMARY KEY (document_id)
);
CREATE INDEX document_filings_due ON document_filings (due_at) WHERE (status = 'queued'::text);

CREATE TABLE document_folder_stars (
    user_id text NOT NULL,
    folder_id text NOT NULL,
    workspace_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT document_folder_stars_pkey PRIMARY KEY (user_id, folder_id)
);

CREATE TABLE document_folders (
    id text NOT NULL,
    workspace_id text NOT NULL,
    parent_id text,
    name text NOT NULL,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by text,
    trashed_with text,
    system_kind text,
    system_ref text,
    CONSTRAINT document_folders_system_kind_check CHECK ((system_kind = ANY (ARRAY['clients'::text, 'expenses'::text, 'bank_statements'::text, 'tax_documents'::text, 'client'::text, 'invoices'::text, 'quotes'::text, 'engagements'::text, 'signatures'::text, 'documents'::text, 'contracts'::text, 'client_bank_statements'::text, 'year'::text, 'expense_category'::text]))),
    CONSTRAINT document_folders_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX document_folders_name ON document_folders (workspace_id, COALESCE(parent_id, ''::text), lower(name)) WHERE (deleted_at IS NULL);
CREATE INDEX document_folders_parent ON document_folders (parent_id);
CREATE INDEX document_folders_system ON document_folders (workspace_id, parent_id, system_kind) WHERE (system_kind IS NOT NULL);
CREATE INDEX document_folders_trashed_with ON document_folders (trashed_with) WHERE (trashed_with IS NOT NULL);

CREATE TABLE document_links (
    document_id text NOT NULL,
    workspace_id text NOT NULL,
    target_type text NOT NULL,
    target_id text NOT NULL,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT document_links_target_type_check CHECK ((target_type = ANY (ARRAY['client'::text, 'invoice'::text, 'expense'::text, 'signature'::text, 'payment'::text, 'refund'::text]))),
    CONSTRAINT document_links_pkey PRIMARY KEY (document_id, target_type, target_id)
);
CREATE INDEX document_links_target ON document_links (target_type, target_id);

CREATE TABLE document_participant_shares (
    document_id text NOT NULL,
    contact_id text NOT NULL,
    client_id text NOT NULL,
    workspace_id text NOT NULL,
    shared_by text,
    created_at timestamp with time zone NOT NULL,
    auto boolean DEFAULT false NOT NULL,
    CONSTRAINT document_participant_shares_pkey PRIMARY KEY (document_id, contact_id)
);
CREATE INDEX document_participant_shares_contact ON document_participant_shares (workspace_id, contact_id, created_at DESC);

CREATE TABLE document_share_links (
    id text NOT NULL,
    workspace_id text NOT NULL,
    document_id text NOT NULL,
    token_hash bytea NOT NULL,
    single_use boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    used_at timestamp with time zone,
    CONSTRAINT document_share_links_pkey PRIMARY KEY (id),
    CONSTRAINT document_share_links_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX document_share_links_document ON document_share_links (document_id, created_at DESC);

CREATE TABLE document_shares (
    document_id text NOT NULL,
    client_id text NOT NULL,
    workspace_id text NOT NULL,
    shared_by text,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    auto boolean DEFAULT false NOT NULL,
    CONSTRAINT document_shares_pkey PRIMARY KEY (document_id, client_id)
);
CREATE INDEX document_shares_client ON document_shares (workspace_id, client_id, created_at DESC);

CREATE TABLE document_zip_exports (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    query text NOT NULL,
    zone text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    claimed_until timestamp with time zone,
    object_key text,
    files integer DEFAULT 0 NOT NULL,
    bytes bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    expires_at timestamp with time zone,
    CONSTRAINT document_zip_exports_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT document_zip_exports_pkey PRIMARY KEY (id)
);
CREATE INDEX document_zip_exports_member ON document_zip_exports (workspace_id, user_id, created_at);
CREATE UNIQUE INDEX document_zip_exports_one_pending ON document_zip_exports (workspace_id, user_id) WHERE (status = 'pending'::text);
CREATE INDEX document_zip_exports_pending ON document_zip_exports (created_at) WHERE (status = 'pending'::text);

CREATE TABLE documents (
    id text NOT NULL,
    workspace_id text NOT NULL,
    folder_id text,
    name text NOT NULL,
    size bigint NOT NULL,
    content_type text NOT NULL,
    sha256 text,
    object_key text NOT NULL,
    uploaded_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by text,
    trashed_with text,
    employee_id text,
    hr_private boolean DEFAULT false NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    auto_tags text[] DEFAULT '{}'::text[] NOT NULL,
    removed_auto_tags text[] DEFAULT '{}'::text[] NOT NULL,
    auto_tagged_at timestamp with time zone,
    record_tags_current boolean DEFAULT false NOT NULL,
    locked_tags text[] DEFAULT '{}'::text[] NOT NULL,
    filed_kind text,
    auto_linked_client text,
    auto_shared_with text,
    CONSTRAINT documents_employee_private CHECK (((employee_id IS NULL) OR hr_private)),
    CONSTRAINT documents_object_key_key UNIQUE (object_key),
    CONSTRAINT documents_pkey PRIMARY KEY (id)
);
CREATE INDEX documents_auto_untagged ON documents (id) WHERE ((auto_tagged_at IS NULL) AND (deleted_at IS NULL));
CREATE INDEX documents_employee ON documents (employee_id) WHERE (employee_id IS NOT NULL);
CREATE INDEX documents_folder ON documents (workspace_id, folder_id) WHERE (deleted_at IS NULL);
CREATE INDEX documents_object_key ON documents (object_key);
CREATE INDEX documents_record_tags_pending ON documents (id) WHERE (((NOT record_tags_current) OR (auto_tagged_at IS NULL)) AND (deleted_at IS NULL) AND (NOT hr_private));
CREATE INDEX documents_tags ON documents USING gin (tags) WHERE (deleted_at IS NULL);
CREATE INDEX documents_trash ON documents (workspace_id, deleted_at) WHERE (deleted_at IS NOT NULL);
CREATE INDEX documents_trashed_with ON documents (trashed_with) WHERE (trashed_with IS NOT NULL);
CREATE INDEX documents_workspace_sha256 ON documents (workspace_id, sha256) WHERE ((sha256 IS NOT NULL) AND (deleted_at IS NULL));

CREATE TABLE dunning_notices (
    workspace_id text NOT NULL,
    invoice_id text NOT NULL,
    level integer NOT NULL,
    levels integer NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    sent_on date NOT NULL,
    open_amount bigint NOT NULL,
    fee bigint NOT NULL,
    interest bigint NOT NULL,
    interest_rate integer NOT NULL,
    interest_from date,
    total bigint NOT NULL,
    email text NOT NULL,
    sent_by text,
    title text,
    qr_bill boolean DEFAULT true NOT NULL,
    confirmed boolean DEFAULT true NOT NULL,
    CONSTRAINT dunning_notices_check CHECK (((levels >= level) AND (levels <= 10))),
    CONSTRAINT dunning_notices_level_check CHECK (((level >= 1) AND (level <= 10))),
    CONSTRAINT dunning_notices_pkey PRIMARY KEY (invoice_id, level)
);
CREATE INDEX dunning_notices_recent ON dunning_notices (workspace_id, sent_at);

CREATE TABLE einvoice_transmissions (
    id text NOT NULL,
    workspace_id text NOT NULL,
    invoice_id text NOT NULL,
    channel text NOT NULL,
    format text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    external_id text,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    next_attempt_at timestamp with time zone,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT einvoice_transmissions_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'accepted'::text, 'rejected'::text, 'failed'::text]))),
    CONSTRAINT einvoice_transmissions_pkey PRIMARY KEY (id)
);
CREATE INDEX einvoice_transmissions_due ON einvoice_transmissions (next_attempt_at) WHERE (status = 'queued'::text);
CREATE INDEX einvoice_transmissions_invoice ON einvoice_transmissions (workspace_id, invoice_id);
CREATE UNIQUE INDEX einvoice_transmissions_once ON einvoice_transmissions (invoice_id, channel, format);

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

CREATE TABLE email_templates (
    workspace_id text NOT NULL,
    kind text NOT NULL,
    language text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT email_templates_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'credit_note'::text, 'proforma'::text, 'quote'::text, 'document'::text, 'signature_request'::text, 'signature_reminder'::text, 'payment_confirmation'::text]))),
    CONSTRAINT email_templates_language_check CHECK ((language = ANY (ARRAY['de'::text, 'fr'::text, 'it'::text, 'en'::text]))),
    CONSTRAINT email_templates_pkey PRIMARY KEY (workspace_id, kind, language)
);

CREATE TABLE employee_documents (
    document_id text NOT NULL,
    workspace_id text NOT NULL,
    employee_id text NOT NULL,
    type text NOT NULL,
    document_date date,
    retain_until date,
    retention_rule text,
    legal_hold boolean DEFAULT false NOT NULL,
    manual_retain_until date,
    CONSTRAINT employee_documents_type_check CHECK ((type = ANY (ARRAY['employment_contract'::text, 'contract_amendment'::text, 'termination_document'::text, 'personnel_file'::text, 'payslip'::text, 'payroll_record'::text, 'tax_withholding_record'::text, 'social_security_record'::text, 'time_record'::text, 'work_permit_copy'::text, 'id_document_copy'::text, 'other'::text]))),
    CONSTRAINT employee_documents_pkey PRIMARY KEY (document_id)
);
CREATE INDEX employee_documents_employee ON employee_documents (employee_id);

CREATE TABLE employee_pay_terms (
    id text NOT NULL,
    workspace_id text NOT NULL,
    employee_id text NOT NULL,
    effective_from date NOT NULL,
    basis text NOT NULL,
    amount bigint NOT NULL,
    currency text NOT NULL,
    frequency text NOT NULL,
    note text,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT employee_pay_terms_amount_check CHECK ((amount > 0)),
    CONSTRAINT employee_pay_terms_basis_check CHECK ((basis = ANY (ARRAY['monthly'::text, 'hourly'::text]))),
    CONSTRAINT employee_pay_terms_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT employee_pay_terms_frequency_check CHECK ((frequency = ANY (ARRAY['monthly'::text, 'semimonthly'::text, 'biweekly'::text, 'weekly'::text]))),
    CONSTRAINT employee_pay_terms_employee_id_effective_from_key UNIQUE (employee_id, effective_from),
    CONSTRAINT employee_pay_terms_pkey PRIMARY KEY (id)
);
CREATE TRIGGER pay_terms_append_only BEFORE UPDATE ON employee_pay_terms FOR EACH ROW EXECUTE FUNCTION pay_terms_append_only();

CREATE TABLE employees (
    id text NOT NULL,
    workspace_id text NOT NULL,
    member_user_id text,
    employee_number text,
    first_name text NOT NULL,
    last_name text NOT NULL,
    email text,
    phone text,
    street text,
    postal_code text,
    city text,
    address_country text,
    "position" text,
    department text,
    employment_type text NOT NULL,
    working_time_percent integer,
    weekly_hours_milli integer,
    notice_period text,
    thirteenth_salary boolean DEFAULT false NOT NULL,
    withholding_tax boolean DEFAULT false NOT NULL,
    withholding_tax_canton text,
    pension_insurer text,
    accident_insurer text,
    sickness_insurer text,
    free_transport boolean DEFAULT false NOT NULL,
    canteen_meals boolean DEFAULT false NOT NULL,
    employment_start date NOT NULL,
    employment_end date,
    employing_entity text NOT NULL,
    employer_country text NOT NULL,
    work_country text NOT NULL,
    work_region text,
    work_locality text,
    place_of_work text,
    residence_country text,
    social_security_country text,
    cross_border boolean DEFAULT false NOT NULL,
    cross_border_note text,
    bank_account_sealed bytea,
    bank_account_hint text,
    tax_id_sealed bytea,
    tax_id_hint text,
    social_security_number_sealed bytea,
    social_security_number_hint text,
    legal_hold boolean DEFAULT false NOT NULL,
    legal_hold_reason text,
    restricted boolean DEFAULT false NOT NULL,
    erased_at timestamp with time zone,
    archived_at timestamp with time zone,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    street_number text,
    apt text,
    CONSTRAINT employees_address_country_check CHECK ((address_country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employees_check CHECK ((employment_end >= employment_start)),
    CONSTRAINT employees_employer_country_check CHECK ((employer_country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employees_employment_type_check CHECK ((employment_type = ANY (ARRAY['permanent'::text, 'fixed_term'::text, 'hourly'::text, 'temporary'::text, 'apprentice'::text, 'other'::text]))),
    CONSTRAINT employees_residence_country_check CHECK ((residence_country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employees_social_security_country_check CHECK ((social_security_country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employees_weekly_hours_milli_check CHECK (((weekly_hours_milli >= 1) AND (weekly_hours_milli <= 168000))),
    CONSTRAINT employees_work_country_check CHECK ((work_country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employees_working_time_percent_check CHECK (((working_time_percent >= 1) AND (working_time_percent <= 10000))),
    CONSTRAINT employees_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX employees_member ON employees (workspace_id, member_user_id) WHERE (member_user_id IS NOT NULL);
CREATE UNIQUE INDEX employees_number ON employees (workspace_id, lower(employee_number)) WHERE (employee_number IS NOT NULL);
CREATE INDEX employees_workspace ON employees (workspace_id, lower(last_name), lower(first_name));

CREATE TABLE employment_settings (
    workspace_id text NOT NULL,
    employing_entity text,
    country text,
    region text,
    require_second_approver boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT employment_settings_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT employment_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE engagement_entries (
    id text NOT NULL,
    engagement_id text NOT NULL,
    period_id text NOT NULL,
    date date NOT NULL,
    quantity bigint NOT NULL,
    note text,
    performed_by text,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    client_performance text,
    client_performance_on_invoice boolean DEFAULT false NOT NULL,
    participant_contact_id text,
    CONSTRAINT engagement_entries_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT engagement_entries_pkey PRIMARY KEY (id)
);
CREATE INDEX engagement_entries_period ON engagement_entries (period_id, date DESC);

CREATE TABLE engagement_entry_allocations (
    entry_id text NOT NULL,
    invoice_id text NOT NULL,
    quantity bigint NOT NULL,
    historical_estimate boolean DEFAULT false NOT NULL,
    CONSTRAINT engagement_entry_allocations_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT engagement_entry_allocations_pkey PRIMARY KEY (entry_id, invoice_id)
);
CREATE INDEX engagement_entry_allocations_invoice ON engagement_entry_allocations (invoice_id);

CREATE TABLE engagement_invoices (
    period_id text NOT NULL,
    invoice_id text NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT engagement_invoices_kind_check CHECK ((kind = ANY (ARRAY['advance'::text, 'usage'::text]))),
    CONSTRAINT engagement_invoices_pkey PRIMARY KEY (period_id, invoice_id)
);

CREATE TABLE engagement_notices (
    id text NOT NULL,
    engagement_id text NOT NULL,
    period_id text NOT NULL,
    kind text NOT NULL,
    invoice_id text,
    created_at timestamp with time zone NOT NULL,
    notified_at timestamp with time zone,
    CONSTRAINT engagement_notices_kind_check CHECK ((kind = ANY (ARRAY['ending_soon'::text, 'period_closed'::text, 'draft_created'::text, 'under_pace'::text]))),
    CONSTRAINT engagement_notices_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX engagement_notices_once ON engagement_notices (period_id, kind, COALESCE(invoice_id, ''::text));
CREATE INDEX engagement_notices_pending ON engagement_notices (engagement_id) WHERE (notified_at IS NULL);

CREATE TABLE engagement_periods (
    id text NOT NULL,
    engagement_id text NOT NULL,
    idx integer NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    quantity bigint NOT NULL,
    unit_price bigint NOT NULL,
    overage_unit_price bigint NOT NULL,
    natural_ends_on date NOT NULL,
    full_quantity bigint NOT NULL,
    quantity_manual boolean DEFAULT false NOT NULL,
    CONSTRAINT engagement_periods_idx_check CHECK ((idx >= 1)),
    CONSTRAINT engagement_periods_overage_unit_price_check CHECK ((overage_unit_price >= 0)),
    CONSTRAINT engagement_periods_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT engagement_periods_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT engagement_periods_engagement_id_idx_key UNIQUE (engagement_id, idx),
    CONSTRAINT engagement_periods_pkey PRIMARY KEY (id)
);

CREATE TABLE engagement_settings (
    workspace_id text NOT NULL,
    digest boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    digest_frequency text DEFAULT 'weekly'::text NOT NULL,
    digest_weekday smallint DEFAULT 1 NOT NULL,
    CONSTRAINT engagement_settings_digest_frequency_check CHECK ((digest_frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'biweekly'::text, 'monthly'::text]))),
    CONSTRAINT engagement_settings_digest_weekday_check CHECK (((digest_weekday >= 0) AND (digest_weekday <= 6))),
    CONSTRAINT engagement_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE engagements (
    id text NOT NULL,
    workspace_id text NOT NULL,
    number bigint NOT NULL,
    client_id text NOT NULL,
    title text NOT NULL,
    description text,
    product_id text,
    unit text,
    quantity bigint NOT NULL,
    billing text NOT NULL,
    price_basis text NOT NULL,
    unit_price bigint NOT NULL,
    overage_unit_price bigint,
    currency text NOT NULL,
    vat_category text NOT NULL,
    vat_rate integer NOT NULL,
    start_date date NOT NULL,
    recurrence text NOT NULL,
    "interval" integer NOT NULL,
    end_date date,
    reference text,
    document_id text,
    cancelled_on date,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    rollover boolean DEFAULT false NOT NULL,
    auto_invoice boolean DEFAULT false NOT NULL,
    invoice_detail text DEFAULT 'summary'::text NOT NULL,
    participant_contact_id text,
    done_on date,
    CONSTRAINT engagements_billing_check CHECK ((billing = ANY (ARRAY['advance'::text, 'arrears'::text]))),
    CONSTRAINT engagements_interval_check CHECK ((("interval" >= 1) AND ("interval" <= 12))),
    CONSTRAINT engagements_invoice_detail_check CHECK ((invoice_detail = ANY (ARRAY['summary'::text, 'per_entry'::text]))),
    CONSTRAINT engagements_overage_unit_price_check CHECK ((overage_unit_price >= 0)),
    CONSTRAINT engagements_price_basis_check CHECK ((price_basis = ANY (ARRAY['net'::text, 'gross'::text]))),
    CONSTRAINT engagements_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT engagements_recurrence_check CHECK ((recurrence = ANY (ARRAY['none'::text, 'weekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text]))),
    CONSTRAINT engagements_unit_check CHECK ((unit = ANY (ARRAY['hour'::text, 'day'::text, 'piece'::text, 'month'::text, 'km'::text, 'flat'::text]))),
    CONSTRAINT engagements_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT engagements_vat_category_check CHECK ((vat_category = ANY (ARRAY['S'::text, 'Z'::text, 'E'::text, 'AE'::text, 'K'::text, 'G'::text, 'O'::text]))),
    CONSTRAINT engagements_vat_rate_check CHECK (((vat_rate >= 0) AND (vat_rate <= 10000))),
    CONSTRAINT engagements_pkey PRIMARY KEY (id),
    CONSTRAINT engagements_workspace_id_number_key UNIQUE (workspace_id, number)
);
CREATE INDEX engagements_document ON engagements (workspace_id, document_id) WHERE (document_id IS NOT NULL);
CREATE INDEX engagements_workspace_client ON engagements (workspace_id, client_id) WHERE (deleted_at IS NULL);

CREATE TABLE expense_categories (
    id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    account_code text NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    preset text,
    vat_treatment text,
    chart_account boolean DEFAULT true NOT NULL,
    CONSTRAINT expense_categories_vat_treatment_check CHECK ((vat_treatment = ANY (ARRAY['standard'::text, 'reduced'::text, 'lodging'::text, 'exempt'::text, 'none'::text]))),
    CONSTRAINT expense_categories_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX expense_categories_name ON expense_categories (workspace_id, lower(name));
CREATE UNIQUE INDEX expense_categories_preset ON expense_categories (workspace_id, preset) WHERE (preset IS NOT NULL);

CREATE TABLE expense_lines (
    id text NOT NULL,
    expense_id text NOT NULL,
    "position" integer NOT NULL,
    description text,
    amount bigint NOT NULL,
    vat_rate integer NOT NULL,
    category_id text,
    quantity bigint,
    unit_price bigint,
    CONSTRAINT expense_lines_amount_check CHECK ((amount >= 0)),
    CONSTRAINT expense_lines_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT expense_lines_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT expense_lines_vat_rate_check CHECK (((vat_rate >= 0) AND (vat_rate <= 10000))),
    CONSTRAINT expense_lines_expense_id_position_key UNIQUE (expense_id, "position"),
    CONSTRAINT expense_lines_pkey PRIMARY KEY (id)
);
CREATE INDEX expense_lines_category ON expense_lines (category_id) WHERE (category_id IS NOT NULL);

CREATE TABLE expense_receipts (
    id text NOT NULL,
    expense_id text NOT NULL,
    workspace_id text NOT NULL,
    object_key text NOT NULL,
    name text NOT NULL,
    size bigint NOT NULL,
    content_type text NOT NULL,
    uploaded_by text,
    created_at timestamp with time zone NOT NULL,
    sha256 text,
    CONSTRAINT expense_receipts_sha256_check CHECK (((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT expense_receipts_object_key_key UNIQUE (object_key),
    CONSTRAINT expense_receipts_pkey PRIMARY KEY (id)
);
CREATE INDEX expense_receipts_expense ON expense_receipts (expense_id, created_at);
CREATE INDEX expense_receipts_workspace_sha256 ON expense_receipts (workspace_id, sha256) WHERE (sha256 IS NOT NULL);

CREATE TABLE expenses (
    id text NOT NULL,
    workspace_id text NOT NULL,
    number bigint NOT NULL,
    status text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    supplier_name text,
    supplier_vat_number text,
    reference text,
    description text,
    category_id text,
    document_date date,
    due_date date,
    currency text NOT NULL,
    amount_mode text NOT NULL,
    input_tax text NOT NULL,
    deductible_percent integer NOT NULL,
    net_total bigint NOT NULL,
    vat_total bigint NOT NULL,
    total bigint NOT NULL,
    deductible_vat bigint NOT NULL,
    vat_breakdown jsonb NOT NULL,
    exchange_rate bigint NOT NULL,
    exchange_rate_date date,
    exchange_rate_source text,
    base_currency text NOT NULL,
    base_net_total bigint NOT NULL,
    base_vat_total bigint NOT NULL,
    base_total bigint NOT NULL,
    base_deductible_vat bigint NOT NULL,
    payment_status text NOT NULL,
    paid_on date,
    payment_method text,
    paid_by text,
    reimbursed_on date,
    note text,
    receipt_missing_reason text,
    created_by text,
    booked_at timestamp with time zone,
    booked_by text,
    voided_at timestamp with time zone,
    voided_by text,
    void_reason text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    supplier_country text DEFAULT 'CH'::text NOT NULL,
    reverse_charge boolean DEFAULT false NOT NULL,
    input_tax_box text,
    entry_mode text DEFAULT 'single'::text NOT NULL,
    paid_base_total bigint,
    CONSTRAINT expenses_amount_mode_check CHECK ((amount_mode = ANY (ARRAY['gross'::text, 'net'::text]))),
    CONSTRAINT expenses_check CHECK (((status = 'draft'::text) = (booked_at IS NULL))),
    CONSTRAINT expenses_check1 CHECK (((deleted_at IS NULL) OR (status = 'draft'::text))),
    CONSTRAINT expenses_deductible_percent_check CHECK (((deductible_percent >= 0) AND (deductible_percent <= 10000))),
    CONSTRAINT expenses_entry_mode_check CHECK ((entry_mode = ANY (ARRAY['single'::text, 'itemised'::text]))),
    CONSTRAINT expenses_exchange_rate_check CHECK ((exchange_rate > 0)),
    CONSTRAINT expenses_exchange_rate_source_check CHECK ((exchange_rate_source = ANY (ARRAY['estv_monthly'::text, 'estv_daily'::text, 'bank'::text, 'manual'::text, 'paid_amount'::text]))),
    CONSTRAINT expenses_input_tax_box_check CHECK ((input_tax_box = ANY (ARRAY['400'::text, '405'::text]))),
    CONSTRAINT expenses_input_tax_check CHECK ((input_tax = ANY (ARRAY['full'::text, 'partial'::text, 'none'::text]))),
    CONSTRAINT expenses_paid_base_total_check CHECK ((paid_base_total > 0)),
    CONSTRAINT expenses_payment_method_check CHECK ((payment_method = ANY (ARRAY['bank_transfer'::text, 'cash'::text, 'card'::text, 'twint'::text, 'other'::text]))),
    CONSTRAINT expenses_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'paid'::text]))),
    CONSTRAINT expenses_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text]))),
    CONSTRAINT expenses_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'booked'::text, 'void'::text]))),
    CONSTRAINT expenses_pkey PRIMARY KEY (id),
    CONSTRAINT expenses_workspace_id_number_key UNIQUE (workspace_id, number)
);
CREATE INDEX expenses_category ON expenses (category_id) WHERE (category_id IS NOT NULL);
CREATE INDEX expenses_workspace_date ON expenses (workspace_id, document_date DESC, number DESC) WHERE (deleted_at IS NULL);

CREATE TABLE financial_events (
    workspace_id text NOT NULL,
    seq bigint NOT NULL,
    kind text NOT NULL,
    subject_type text NOT NULL,
    subject_id text NOT NULL,
    actor_id text,
    at timestamp with time zone NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    prev_hash bytea NOT NULL,
    hash bytea NOT NULL,
    CONSTRAINT financial_events_pkey PRIMARY KEY (workspace_id, seq)
);
CREATE TRIGGER financial_events_append_only BEFORE DELETE OR UPDATE ON financial_events FOR EACH ROW EXECUTE FUNCTION financial_events_append_only();
CREATE TRIGGER financial_events_no_truncate BEFORE TRUNCATE ON financial_events FOR EACH STATEMENT EXECUTE FUNCTION financial_events_append_only();

CREATE TABLE folder_share_links (
    id text NOT NULL,
    workspace_id text NOT NULL,
    folder_id text NOT NULL,
    token_hash bytea NOT NULL,
    denied smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT folder_share_links_pkey PRIMARY KEY (id),
    CONSTRAINT folder_share_links_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX folder_share_links_folder ON folder_share_links (folder_id, created_at DESC);

CREATE TABLE folder_shares (
    folder_id text NOT NULL,
    client_id text NOT NULL,
    contact_id text,
    workspace_id text NOT NULL,
    shared_by text,
    denied smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT folder_shares_folder_id_client_id_contact_id_key UNIQUE NULLS NOT DISTINCT (folder_id, client_id, contact_id)
);
CREATE INDEX folder_shares_client ON folder_shares (workspace_id, client_id);

CREATE TABLE heidi_confirmations (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    conversation_id text NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT heidi_confirmations_kind_check CHECK ((kind = ANY (ARRAY['log_entry'::text, 'select_engagement'::text, 'workspace_operation'::text]))),
    CONSTRAINT heidi_confirmations_pkey PRIMARY KEY (id),
    CONSTRAINT heidi_confirmations_workspace_id_user_id_conversation_id_key UNIQUE (workspace_id, user_id, conversation_id)
);

CREATE TABLE heidi_conversations (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT heidi_conversations_id_check CHECK ((id ~ '^[A-Za-z0-9_-]{1,32}$'::text)),
    CONSTRAINT heidi_conversations_pkey PRIMARY KEY (workspace_id, user_id, id)
);

CREATE TABLE heidi_memory (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    topics jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT heidi_memory_topics_check CHECK ((jsonb_typeof(topics) = 'object'::text)),
    CONSTRAINT heidi_memory_pkey PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE heidi_messages (
    "position" bigint NOT NULL,
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    conversation_id text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT heidi_messages_id_key UNIQUE (id),
    CONSTRAINT heidi_messages_pkey PRIMARY KEY ("position")
);
ALTER TABLE heidi_messages ALTER COLUMN "position" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME heidi_messages_position_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
CREATE INDEX heidi_messages_conversation ON heidi_messages (workspace_id, user_id, conversation_id, "position");

CREATE TABLE heidi_usage (
    workspace_id text NOT NULL,
    period text NOT NULL,
    tokens_used bigint DEFAULT 0 NOT NULL,
    uncertain boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    tokens_reserved bigint DEFAULT 0 NOT NULL,
    cost_micros bigint DEFAULT 0 NOT NULL,
    cost_reserved_micros bigint DEFAULT 0 NOT NULL,
    pool text NOT NULL,
    plan_tokens bigint,
    pack_tokens bigint DEFAULT 0 NOT NULL,
    pack_micros bigint DEFAULT 0 NOT NULL,
    CONSTRAINT heidi_usage_cost_micros_check CHECK ((cost_micros >= 0)),
    CONSTRAINT heidi_usage_cost_reserved_micros_check CHECK ((cost_reserved_micros >= 0)),
    CONSTRAINT heidi_usage_packs_check CHECK (((pack_tokens >= 0) AND (pack_micros >= 0))),
    CONSTRAINT heidi_usage_period_check CHECK ((period ~ '^[0-9]{4}-[0-9]{2}$'::text)),
    CONSTRAINT heidi_usage_pool_check CHECK ((pool = ANY (ARRAY['heidi'::text, 'automation'::text]))),
    CONSTRAINT heidi_usage_tokens_reserved_check CHECK ((tokens_reserved >= 0)),
    CONSTRAINT heidi_usage_tokens_used_check CHECK ((tokens_used >= 0)),
    CONSTRAINT heidi_usage_pkey PRIMARY KEY (workspace_id, period, pool)
);

CREATE TABLE import_batches (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    client_id text,
    CONSTRAINT import_batches_kind_check CHECK ((kind = ANY (ARRAY['clients'::text, 'products'::text, 'expenses'::text, 'invoices'::text, 'engagements'::text, 'auto'::text, 'payroll'::text, 'quotes'::text]))),
    CONSTRAINT import_batches_pkey PRIMARY KEY (id)
);
CREATE INDEX import_batches_owner ON import_batches (workspace_id, user_id, kind, created_at DESC);

CREATE TABLE import_files (
    id text NOT NULL,
    batch_id text NOT NULL,
    workspace_id text NOT NULL,
    "position" integer NOT NULL,
    name text NOT NULL,
    size bigint NOT NULL,
    content_type text NOT NULL,
    object_key text,
    entry_index integer,
    document_id text,
    reused boolean DEFAULT false NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    error text,
    chunks_done integer DEFAULT 0 NOT NULL,
    chunks_total integer,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone,
    claimed_until timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    document_type text,
    CONSTRAINT import_files_size_check CHECK ((size >= 0)),
    CONSTRAINT import_files_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'extracting'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT import_files_batch_id_position_key UNIQUE (batch_id, "position"),
    CONSTRAINT import_files_pkey PRIMARY KEY (id)
);
CREATE INDEX import_files_due ON import_files (next_attempt_at) WHERE (status = ANY (ARRAY['queued'::text, 'extracting'::text]));

CREATE TABLE import_records (
    id text NOT NULL,
    batch_id text NOT NULL,
    file_id text NOT NULL,
    workspace_id text NOT NULL,
    "position" integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    data jsonb NOT NULL,
    issues jsonb DEFAULT '{}'::jsonb NOT NULL,
    duplicate jsonb,
    entity_id text,
    error text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    generated_by text DEFAULT 'model'::text NOT NULL,
    kind text,
    CONSTRAINT import_records_check CHECK (((status = 'created'::text) = (entity_id IS NOT NULL))),
    CONSTRAINT import_records_generated_by_check CHECK ((generated_by = ANY (ARRAY['model'::text, 'helvetly'::text]))),
    CONSTRAINT import_records_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'created'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT import_records_batch_id_position_key UNIQUE (batch_id, "position"),
    CONSTRAINT import_records_pkey PRIMARY KEY (id)
);

CREATE TABLE instalment_plan_items (
    plan_id text NOT NULL,
    seq integer NOT NULL,
    due_date date NOT NULL,
    issue_on date NOT NULL,
    invoice_id text,
    issued_at timestamp with time zone,
    CONSTRAINT instalment_plan_items_seq_check CHECK ((seq > 0)),
    CONSTRAINT instalment_plan_items_pkey PRIMARY KEY (plan_id, seq)
);
CREATE INDEX instalment_plan_items_due ON instalment_plan_items (issue_on) WHERE (invoice_id IS NULL);

CREATE TABLE instalment_plans (
    id text NOT NULL,
    workspace_id text NOT NULL,
    source_invoice_id text NOT NULL,
    client_id text NOT NULL,
    count integer NOT NULL,
    instalment_interval text NOT NULL,
    first_due_date date NOT NULL,
    lead_days integer NOT NULL,
    auto_send boolean NOT NULL,
    status text NOT NULL,
    reminders_enabled boolean DEFAULT true NOT NULL,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT instalment_plans_count_check CHECK (((count >= 2) AND (count <= 12))),
    CONSTRAINT instalment_plans_instalment_interval_check CHECK ((instalment_interval = ANY (ARRAY['weekly'::text, 'biweekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text]))),
    CONSTRAINT instalment_plans_lead_days_check CHECK ((lead_days >= 0)),
    CONSTRAINT instalment_plans_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'cancelled'::text, 'done'::text]))),
    CONSTRAINT instalment_plans_pkey PRIMARY KEY (id)
);
CREATE INDEX instalment_plans_source ON instalment_plans (source_invoice_id);
CREATE INDEX instalment_plans_workspace ON instalment_plans (workspace_id, client_id);

CREATE TABLE invoice_counters (
    workspace_id text NOT NULL,
    kind text NOT NULL,
    year integer NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT invoice_counters_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'credit_note'::text, 'proforma'::text, 'self_billed'::text]))),
    CONSTRAINT invoice_counters_pkey PRIMARY KEY (workspace_id, kind, year)
);

CREATE TABLE invoice_deliveries (
    id text NOT NULL,
    invoice_id text NOT NULL,
    recipients text[] NOT NULL,
    cc text[] DEFAULT '{}'::text[] NOT NULL,
    sent_by text,
    sent_at timestamp with time zone NOT NULL,
    bcc text[] DEFAULT '{}'::text[] NOT NULL,
    kind text DEFAULT 'invoice'::text NOT NULL,
    CONSTRAINT invoice_deliveries_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'payment_confirmation'::text]))),
    CONSTRAINT invoice_deliveries_pkey PRIMARY KEY (id)
);
CREATE INDEX invoice_deliveries_invoice ON invoice_deliveries (invoice_id, sent_at);

CREATE TABLE invoice_instalments (
    invoice_id text NOT NULL,
    seq integer NOT NULL,
    due_date date NOT NULL,
    amount bigint NOT NULL,
    reference text,
    CONSTRAINT invoice_instalments_seq_check CHECK ((seq > 0)),
    CONSTRAINT invoice_instalments_pkey PRIMARY KEY (invoice_id, seq)
);

CREATE TABLE invoice_lines (
    id text NOT NULL,
    invoice_id text NOT NULL,
    "position" integer NOT NULL,
    description text NOT NULL,
    quantity bigint NOT NULL,
    unit text,
    unit_price bigint NOT NULL,
    discount_percent integer NOT NULL,
    vat_category text NOT NULL,
    vat_rate integer NOT NULL,
    amount bigint NOT NULL,
    vat_exemption_code text,
    vat_exemption_reason text,
    catalogue_price_basis text,
    catalogue_unit_price bigint,
    catalogue_currency text,
    CONSTRAINT invoice_lines_catalogue_price CHECK (((num_nonnulls(catalogue_price_basis, catalogue_unit_price, catalogue_currency) = 0) OR ((num_nonnulls(catalogue_price_basis, catalogue_unit_price, catalogue_currency) = 3) AND (catalogue_price_basis = ANY (ARRAY['gross'::text, 'net'::text])) AND (catalogue_unit_price >= 0)))),
    CONSTRAINT invoice_lines_discount_percent_check CHECK (((discount_percent >= 0) AND (discount_percent <= 10000))),
    CONSTRAINT invoice_lines_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT invoice_lines_unit_check CHECK ((unit = ANY (ARRAY['hour'::text, 'day'::text, 'piece'::text, 'month'::text, 'km'::text, 'flat'::text]))),
    CONSTRAINT invoice_lines_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT invoice_lines_vat_category_check CHECK ((vat_category = ANY (ARRAY['S'::text, 'Z'::text, 'E'::text, 'AE'::text, 'K'::text, 'G'::text, 'O'::text]))),
    CONSTRAINT invoice_lines_vat_rate_check CHECK (((vat_rate >= 0) AND (vat_rate <= 10000))),
    CONSTRAINT invoice_lines_invoice_id_position_key UNIQUE (invoice_id, "position"),
    CONSTRAINT invoice_lines_pkey PRIMARY KEY (id)
);

CREATE TABLE invoice_payment_requests (
    invoice_id text NOT NULL,
    request_id text NOT NULL,
    params_hash bytea NOT NULL,
    CONSTRAINT invoice_payment_requests_pkey PRIMARY KEY (invoice_id, request_id)
);

CREATE TABLE invoice_payments (
    id text NOT NULL,
    invoice_id text NOT NULL,
    amount bigint NOT NULL,
    paid_on date NOT NULL,
    method text NOT NULL,
    note text,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT invoice_payments_amount_check CHECK ((amount > 0)),
    CONSTRAINT invoice_payments_method_check CHECK ((method = ANY (ARRAY['bank_transfer'::text, 'cash'::text, 'card'::text, 'twint'::text, 'other'::text]))),
    CONSTRAINT invoice_payments_pkey PRIMARY KEY (id)
);
CREATE INDEX invoice_payments_invoice ON invoice_payments (invoice_id, paid_on);

CREATE TABLE invoice_prepayments (
    invoice_id text NOT NULL,
    prepayment_id text NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT invoice_prepayments_pkey PRIMARY KEY (invoice_id, prepayment_id)
);

CREATE TABLE invoice_refunds (
    id text NOT NULL,
    invoice_id text NOT NULL,
    amount bigint NOT NULL,
    refunded_on date NOT NULL,
    method text NOT NULL,
    note text,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT invoice_refunds_amount_check CHECK ((amount > 0)),
    CONSTRAINT invoice_refunds_method_check CHECK ((method = ANY (ARRAY['bank_transfer'::text, 'cash'::text, 'card'::text, 'twint'::text, 'other'::text]))),
    CONSTRAINT invoice_refunds_pkey PRIMARY KEY (id)
);
CREATE INDEX invoice_refunds_invoice ON invoice_refunds (invoice_id, refunded_on);

CREATE TABLE invoice_settings (
    workspace_id text NOT NULL,
    settings jsonb NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT invoice_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE invoice_xml_exports (
    invoice_id text NOT NULL,
    format text NOT NULL,
    serializer_version text NOT NULL,
    object_key text NOT NULL,
    sha256 text NOT NULL,
    size bigint NOT NULL,
    filename text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    created_by text,
    CONSTRAINT invoice_xml_exports_format_check CHECK ((format = ANY (ARRAY['xrechnung-ubl'::text, 'xrechnung-cii'::text, 'peppol'::text, 'ksef-fa3'::text, 'ro-cius'::text, 'factur-x'::text]))),
    CONSTRAINT invoice_xml_exports_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT invoice_xml_exports_size_check CHECK ((size > 0)),
    CONSTRAINT invoice_xml_exports_object_key_key UNIQUE (object_key),
    CONSTRAINT invoice_xml_exports_pkey PRIMARY KEY (invoice_id, format)
);
CREATE TRIGGER invoice_xml_exports_append_only BEFORE DELETE OR UPDATE ON invoice_xml_exports FOR EACH ROW EXECUTE FUNCTION invoice_xml_append_only();
CREATE TRIGGER invoice_xml_exports_no_truncate BEFORE TRUNCATE ON invoice_xml_exports FOR EACH STATEMENT EXECUTE FUNCTION invoice_xml_append_only();

CREATE TABLE invoice_xml_retention (
    invoice_id text NOT NULL,
    format text NOT NULL,
    applied_at timestamp with time zone NOT NULL,
    CONSTRAINT invoice_xml_retention_pkey PRIMARY KEY (invoice_id, format)
);
CREATE TRIGGER invoice_xml_retention_append_only BEFORE DELETE OR UPDATE ON invoice_xml_retention FOR EACH ROW EXECUTE FUNCTION invoice_xml_append_only();
CREATE TRIGGER invoice_xml_retention_no_truncate BEFORE TRUNCATE ON invoice_xml_retention FOR EACH STATEMENT EXECUTE FUNCTION invoice_xml_append_only();

CREATE TABLE invoices (
    id text NOT NULL,
    workspace_id text NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    number text,
    seq bigint,
    client_id text NOT NULL,
    credited_invoice_id text,
    issue_date date NOT NULL,
    due_date date NOT NULL,
    service_date date,
    service_date_end date,
    currency text NOT NULL,
    language text NOT NULL,
    vat_mode text NOT NULL,
    reference text,
    intro text,
    footer text,
    note text,
    discount_percent integer NOT NULL,
    subtotal bigint NOT NULL,
    discount_amount bigint NOT NULL,
    net_total bigint NOT NULL,
    vat_total bigint NOT NULL,
    total bigint NOT NULL,
    rounding_amount bigint NOT NULL,
    vat_breakdown jsonb NOT NULL,
    amount_paid bigint DEFAULT 0 NOT NULL,
    amount_credited bigint DEFAULT 0 NOT NULL,
    iban text,
    reference_type text,
    payment_reference text,
    qr_bill boolean DEFAULT false NOT NULL,
    seller jsonb,
    buyer jsonb,
    pdf_key text,
    issued_at timestamp with time zone,
    sent_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    amount_refunded bigint DEFAULT 0 NOT NULL,
    pay_qr_bill boolean DEFAULT false NOT NULL,
    pay_revolut boolean DEFAULT false NOT NULL,
    revolut_url text,
    prepaid_total bigint DEFAULT 0 NOT NULL,
    deducted_on_invoice_id text,
    instalment_interval text,
    reminders_enabled boolean DEFAULT true NOT NULL,
    plan_id text,
    plan_seq integer,
    send_claimed_at timestamp with time zone,
    dunning_paused boolean DEFAULT false NOT NULL,
    tax_currency_rate numeric(18,6),
    origin text DEFAULT 'helvetly'::text NOT NULL,
    source_document_id text,
    client_number_display text,
    contract_reference text,
    contract_document_id text,
    send_uncertain_at timestamp with time zone,
    send_started_at timestamp with time zone,
    participant_contact_id text,
    sales_tax jsonb,
    send_skipped_at timestamp with time zone,
    CONSTRAINT invoices_check CHECK (((status = 'draft'::text) = (number IS NULL))),
    CONSTRAINT invoices_client_number_display_check CHECK ((char_length(client_number_display) <= 40)),
    CONSTRAINT invoices_contract_reference_check CHECK ((char_length(contract_reference) <= 100)),
    CONSTRAINT invoices_discount_percent_check CHECK (((discount_percent >= 0) AND (discount_percent <= 10000))),
    CONSTRAINT invoices_imported_original CHECK (((origin = 'helvetly'::text) OR (status = 'draft'::text) OR (source_document_id IS NOT NULL))),
    CONSTRAINT invoices_instalment_interval_check CHECK ((instalment_interval = ANY (ARRAY['weekly'::text, 'biweekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text]))),
    CONSTRAINT invoices_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'partial'::text, 'prepayment'::text, 'debit_note'::text, 'corrected'::text, 'credit_note'::text, 'proforma'::text, 'self_billed'::text]))),
    CONSTRAINT invoices_language_check CHECK ((language = ANY (ARRAY['de'::text, 'fr'::text, 'it'::text, 'en'::text]))),
    CONSTRAINT invoices_origin_check CHECK ((origin = ANY (ARRAY['helvetly'::text, 'imported'::text]))),
    CONSTRAINT invoices_reference_type_check CHECK ((reference_type = ANY (ARRAY['QRR'::text, 'SCOR'::text, 'NON'::text]))),
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'paid'::text, 'void'::text, 'replaced'::text]))),
    CONSTRAINT invoices_tax_currency_rate_check CHECK ((tax_currency_rate > (0)::numeric)),
    CONSTRAINT invoices_vat_mode_check CHECK ((vat_mode = ANY (ARRAY['exclusive'::text, 'inclusive'::text, 'none'::text]))),
    CONSTRAINT invoices_pkey PRIMARY KEY (id),
    CONSTRAINT invoices_workspace_id_kind_number_key UNIQUE (workspace_id, kind, number),
    CONSTRAINT invoices_workspace_id_payment_reference_key UNIQUE (workspace_id, payment_reference)
);
CREATE INDEX invoices_client ON invoices (client_id);
CREATE INDEX invoices_credited ON invoices (credited_invoice_id) WHERE (credited_invoice_id IS NOT NULL);
CREATE INDEX invoices_open_plan ON invoices (plan_id) WHERE ((status = 'open'::text) AND (plan_id IS NOT NULL));
CREATE INDEX invoices_open_scheduled ON invoices (id) WHERE ((status = 'open'::text) AND (instalment_interval IS NOT NULL));
CREATE INDEX invoices_participant ON invoices (participant_contact_id) WHERE (participant_contact_id IS NOT NULL);
CREATE INDEX invoices_sales_tax_unrecorded ON invoices (workspace_id) WHERE ((sales_tax IS NOT NULL) AND ((sales_tax ->> 'record'::text))::boolean AND ((sales_tax ->> 'transaction'::text) IS NULL));
CREATE INDEX invoices_workspace_issue ON invoices (workspace_id, issue_date DESC, created_at DESC);
CREATE INDEX invoices_workspace_pdf ON invoices (workspace_id, pdf_key) WHERE (pdf_key IS NOT NULL);
CREATE INDEX invoices_workspace_source_document ON invoices (workspace_id, source_document_id) WHERE (source_document_id IS NOT NULL);

CREATE TABLE ledger_settings (
    workspace_id text NOT NULL,
    accounts jsonb NOT NULL,
    updated_by text,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT ledger_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE limit_plans (
    limit_key text NOT NULL,
    plan_id text NOT NULL,
    value bigint,
    offer_id text NOT NULL,
    state text NOT NULL,
    per_additional_paid_seat bigint DEFAULT 0 NOT NULL,
    CONSTRAINT limit_plans_per_additional_paid_seat_check CHECK ((per_additional_paid_seat >= 0)),
    CONSTRAINT limit_plans_plan_id_check CHECK ((plan_id = ANY (ARRAY['free'::text, 'basic'::text, 'pro'::text, 'business'::text]))),
    CONSTRAINT limit_plans_state_check CHECK ((((state = ANY (ARRAY['enabled'::text, 'disabled'::text])) AND (value IS NULL) AND (per_additional_paid_seat = 0)) OR ((state = 'limited'::text) AND (value >= 0)) OR ((state = 'unlimited'::text) AND (value IS NULL) AND (per_additional_paid_seat = 0)))),
    CONSTRAINT limit_plans_pkey PRIMARY KEY (offer_id, plan_id, limit_key)
);
CREATE TRIGGER limit_plans_immutable BEFORE DELETE OR UPDATE ON limit_plans FOR EACH ROW EXECUTE FUNCTION offers_immutable();
CREATE TRIGGER limit_plans_no_truncate BEFORE TRUNCATE ON limit_plans FOR EACH STATEMENT EXECUTE FUNCTION offers_immutable();
CREATE TRIGGER limit_plans_published_now BEFORE INSERT ON limit_plans FOR EACH ROW EXECUTE FUNCTION limit_plans_published_now();

CREATE TABLE limit_workspaces (
    limit_key text NOT NULL,
    workspace_id text NOT NULL,
    value bigint,
    reason text CONSTRAINT limit_workspaces_note_not_null NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    offer_id text NOT NULL,
    state text NOT NULL,
    expires_at timestamp with time zone,
    set_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT limit_workspaces_reason_check CHECK ((btrim(reason) <> ''::text)),
    CONSTRAINT limit_workspaces_state_check CHECK ((((state = ANY (ARRAY['enabled'::text, 'disabled'::text, 'unlimited'::text])) AND (value IS NULL)) OR ((state = 'limited'::text) AND (value >= 0)))),
    CONSTRAINT limit_workspaces_pkey PRIMARY KEY (workspace_id, offer_id, limit_key)
);

CREATE TABLE limits (
    key text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    unit text NOT NULL,
    scope text NOT NULL,
    period text,
    requires_features text[] DEFAULT '{}'::text[] NOT NULL,
    allow_unlimited boolean DEFAULT true NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT limits_access_check CHECK (((kind <> 'access'::text) OR (period IS NULL))),
    CONSTRAINT limits_kind_check CHECK ((kind = ANY (ARRAY['access'::text, 'resource_state'::text, 'period_counter'::text, 'cost_budget'::text, 'technical_guard'::text]))),
    CONSTRAINT limits_pkey PRIMARY KEY (key)
);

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

CREATE TABLE member_signatures (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    object_key text,
    content_type text,
    sha256 text,
    place text,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT member_signatures_pkey PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE name_suggestion_uses (
    id bigint NOT NULL,
    requested_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT name_suggestion_uses_pkey PRIMARY KEY (id)
);
ALTER TABLE name_suggestion_uses ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME name_suggestion_uses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
CREATE INDEX name_suggestion_uses_person ON name_suggestion_uses (requested_by, created_at);

CREATE TABLE notifications (
    id bigint NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    event text NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    in_app boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    read_at timestamp with time zone,
    emailed_at timestamp with time zone,
    once_key text,
    CONSTRAINT notifications_pkey PRIMARY KEY (id)
);
ALTER TABLE notifications ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
CREATE INDEX notifications_email_due ON notifications (created_at) WHERE (emailed_at IS NULL);
CREATE INDEX notifications_inbox ON notifications (user_id, workspace_id, id DESC) WHERE in_app;
CREATE UNIQUE INDEX notifications_once ON notifications (user_id, workspace_id, once_key) WHERE (once_key IS NOT NULL);
CREATE INDEX notifications_unread ON notifications (user_id, workspace_id) WHERE (in_app AND (read_at IS NULL));

CREATE TABLE object_retention (
    object_key text NOT NULL,
    workspace_id text NOT NULL,
    status text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    requested_until timestamp with time zone,
    requested_mode text,
    version_id text,
    locked_mode text,
    locked_until timestamp with time zone,
    confirmed_at timestamp with time zone,
    next_attempt_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    CONSTRAINT object_retention_check CHECK (((status <> 'confirmed'::text) OR ((locked_mode IS NOT NULL) AND (locked_until IS NOT NULL) AND (confirmed_at IS NOT NULL)))),
    CONSTRAINT object_retention_requested_mode_check CHECK ((requested_mode = ANY (ARRAY['GOVERNANCE'::text, 'COMPLIANCE'::text]))),
    CONSTRAINT object_retention_status_check CHECK ((status = ANY (ARRAY['not_requested'::text, 'pending'::text, 'failed'::text, 'confirmed'::text]))),
    CONSTRAINT object_retention_pkey PRIMARY KEY (object_key)
);
CREATE INDEX object_retention_due ON object_retention (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));
CREATE INDEX object_retention_workspace ON object_retention (workspace_id, status);

CREATE TABLE object_versions (
    object_key text NOT NULL,
    version_id text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT object_versions_version_id_check CHECK (((version_id <> ''::text) AND (version_id <> 'null'::text))),
    CONSTRAINT object_versions_pkey PRIMARY KEY (object_key)
);

CREATE TABLE offer_audit (
    id bigint NOT NULL,
    actor text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    before jsonb,
    after jsonb,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_audit_actor_check CHECK ((btrim(actor) <> ''::text)),
    CONSTRAINT offer_audit_reason_check CHECK ((btrim(reason) <> ''::text)),
    CONSTRAINT offer_audit_pkey PRIMARY KEY (id)
);
ALTER TABLE offer_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME offer_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
CREATE TRIGGER offer_audit_append_only BEFORE DELETE OR UPDATE ON offer_audit FOR EACH ROW EXECUTE FUNCTION offer_audit_append_only();
CREATE TRIGGER offer_audit_no_truncate BEFORE TRUNCATE ON offer_audit FOR EACH STATEMENT EXECUTE FUNCTION offer_audit_append_only();

CREATE TABLE offer_versions (
    id text NOT NULL,
    schema_version integer NOT NULL,
    checksum text NOT NULL,
    document jsonb NOT NULL,
    published_at timestamp with time zone NOT NULL,
    CONSTRAINT offer_versions_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9.-]{0,63}$'::text)),
    CONSTRAINT offer_versions_pkey PRIMARY KEY (id)
);
CREATE TRIGGER offer_versions_immutable BEFORE DELETE OR UPDATE ON offer_versions FOR EACH ROW EXECUTE FUNCTION offers_immutable();
CREATE TRIGGER offer_versions_no_truncate BEFORE TRUNCATE ON offer_versions FOR EACH STATEMENT EXECUTE FUNCTION offers_immutable();

CREATE TABLE operator_ai_usage (
    day date NOT NULL,
    tokens bigint DEFAULT 0 NOT NULL,
    cost_micros bigint DEFAULT 0 NOT NULL,
    CONSTRAINT operator_ai_usage_cost_micros_check CHECK ((cost_micros >= 0)),
    CONSTRAINT operator_ai_usage_tokens_check CHECK ((tokens >= 0)),
    CONSTRAINT operator_ai_usage_pkey PRIMARY KEY (day)
);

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
CREATE TRIGGER passkey_challenge_active_account BEFORE INSERT OR UPDATE OF user_id ON passkey_challenges FOR EACH ROW EXECUTE FUNCTION require_active_account();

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
CREATE TRIGGER passkey_active_account BEFORE INSERT OR UPDATE OF user_id ON passkeys FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE payment_confirmations (
    payment_id text NOT NULL,
    workspace_id text NOT NULL,
    invoice_id text NOT NULL,
    recorded_by text,
    open bigint NOT NULL,
    next_amount bigint,
    next_due date,
    state text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    retry_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT payment_confirmations_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'uncertain'::text, 'sent'::text, 'skipped'::text, 'failed'::text]))),
    CONSTRAINT payment_confirmations_pkey PRIMARY KEY (payment_id)
);
CREATE INDEX payment_confirmations_pending ON payment_confirmations (created_at) WHERE (state = 'pending'::text);

CREATE TABLE payroll_booking_items (
    booking_id text NOT NULL,
    entry_id text NOT NULL,
    kind text NOT NULL,
    CONSTRAINT payroll_booking_items_kind_check CHECK ((kind = ANY (ARRAY['accrual'::text, 'payment'::text, 'reversal'::text]))),
    CONSTRAINT payroll_booking_items_pkey PRIMARY KEY (entry_id, kind)
);
CREATE INDEX payroll_booking_items_booking ON payroll_booking_items (booking_id);

CREATE TABLE payroll_bookings (
    id text NOT NULL,
    workspace_id text NOT NULL,
    up_to date NOT NULL,
    base_currency text NOT NULL,
    accounts jsonb NOT NULL,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT payroll_bookings_pkey PRIMARY KEY (id)
);

CREATE TABLE payroll_components (
    entry_id text NOT NULL,
    "position" integer NOT NULL,
    kind text NOT NULL,
    label text NOT NULL,
    amount bigint NOT NULL,
    CONSTRAINT payroll_components_amount_check CHECK ((amount >= 0)),
    CONSTRAINT payroll_components_kind_check CHECK ((kind = ANY (ARRAY['earning'::text, 'deduction'::text, 'employer_cost'::text]))),
    CONSTRAINT payroll_components_pkey PRIMARY KEY (entry_id, "position")
);
CREATE TRIGGER payroll_components_immutable BEFORE INSERT OR DELETE OR UPDATE ON payroll_components FOR EACH ROW EXECUTE FUNCTION payroll_components_immutable();

CREATE TABLE payroll_entries (
    id text NOT NULL,
    workspace_id text NOT NULL,
    employee_id text NOT NULL,
    employing_entity text NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    pay_date date,
    currency text NOT NULL,
    gross bigint,
    deductions bigint,
    net bigint,
    employer_costs bigint,
    source text NOT NULL,
    source_ref text,
    document_id text,
    status text DEFAULT 'draft'::text NOT NULL,
    payment_status text DEFAULT 'unpaid'::text NOT NULL,
    paid_on date,
    approved_by text,
    approved_at timestamp with time zone,
    supersedes_id text,
    superseded_by text,
    version integer DEFAULT 1 NOT NULL,
    note text,
    created_by text,
    updated_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT payroll_entries_check CHECK ((period_end >= period_start)),
    CONSTRAINT payroll_entries_check1 CHECK (((payment_status = 'paid'::text) = (paid_on IS NOT NULL))),
    CONSTRAINT payroll_entries_check2 CHECK (((payment_status = 'unpaid'::text) OR (status = 'approved'::text))),
    CONSTRAINT payroll_entries_check3 CHECK (((status = 'approved'::text) = (approved_at IS NOT NULL))),
    CONSTRAINT payroll_entries_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT payroll_entries_deductions_check CHECK ((deductions >= 0)),
    CONSTRAINT payroll_entries_employer_costs_check CHECK ((employer_costs >= 0)),
    CONSTRAINT payroll_entries_gross_check CHECK ((gross >= 0)),
    CONSTRAINT payroll_entries_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'paid'::text]))),
    CONSTRAINT payroll_entries_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text, 'external'::text]))),
    CONSTRAINT payroll_entries_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text]))),
    CONSTRAINT payroll_entries_pkey PRIMARY KEY (id),
    CONSTRAINT payroll_entries_supersedes_id_key UNIQUE (supersedes_id)
);
CREATE INDEX payroll_entries_month ON payroll_entries (workspace_id, period_end);
CREATE UNIQUE INDEX payroll_entries_period ON payroll_entries (workspace_id, employee_id, period_start, period_end) WHERE (supersedes_id IS NULL);
CREATE TRIGGER payroll_approved_immutable BEFORE DELETE OR UPDATE ON payroll_entries FOR EACH ROW EXECUTE FUNCTION payroll_approved_immutable();

CREATE TABLE portal_avatars (
    client_id text NOT NULL,
    email text NOT NULL,
    workspace_id text NOT NULL,
    object_key text NOT NULL,
    content_type text NOT NULL,
    size bigint NOT NULL,
    sha256 text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT portal_avatars_email_check CHECK ((email = lower(email))),
    CONSTRAINT portal_avatars_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT portal_avatars_pkey PRIMARY KEY (client_id, email)
);
CREATE INDEX portal_avatars_workspace ON portal_avatars (workspace_id);

CREATE TABLE portal_preview_links (
    token_hash text NOT NULL,
    workspace_id text NOT NULL,
    client_id text NOT NULL,
    user_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT portal_preview_links_pkey PRIMARY KEY (token_hash)
);

CREATE TABLE portal_sessions (
    id text NOT NULL,
    token_hash text NOT NULL,
    csrf_token text NOT NULL,
    client_id text NOT NULL,
    workspace_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_active_at timestamp with time zone NOT NULL,
    email text NOT NULL,
    scoped boolean DEFAULT false NOT NULL,
    preview_by text,
    participant_id text,
    CONSTRAINT portal_sessions_pkey PRIMARY KEY (id),
    CONSTRAINT portal_sessions_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX portal_sessions_client ON portal_sessions (client_id);

CREATE TABLE portal_slugs (
    slug text NOT NULL,
    workspace_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT portal_slugs_slug_check CHECK (((slug ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$'::text) AND ((char_length(slug) >= 3) AND (char_length(slug) <= 32)))),
    CONSTRAINT portal_slugs_pkey PRIMARY KEY (slug)
);
CREATE UNIQUE INDEX portal_slugs_current ON portal_slugs (workspace_id) WHERE (retired_at IS NULL);

CREATE TABLE product_feedback (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    description text NOT NULL,
    page_path text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    emailed_at timestamp with time zone,
    CONSTRAINT product_feedback_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 5000))),
    CONSTRAINT product_feedback_kind_check CHECK ((kind = ANY (ARRAY['problem'::text, 'feature'::text]))),
    CONSTRAINT product_feedback_pkey PRIMARY KEY (id)
);
CREATE INDEX product_feedback_user ON product_feedback (user_id, created_at);

CREATE TABLE product_feedback_files (
    feedback_id text NOT NULL,
    "position" integer NOT NULL,
    object_key text NOT NULL,
    content_type text NOT NULL,
    size bigint NOT NULL,
    sha256 text NOT NULL,
    CONSTRAINT product_feedback_files_position_check CHECK ((("position" >= 0) AND ("position" <= 4))),
    CONSTRAINT product_feedback_files_feedback_id_sha256_key UNIQUE (feedback_id, sha256),
    CONSTRAINT product_feedback_files_pkey PRIMARY KEY (feedback_id, "position")
);

CREATE TABLE products (
    id text NOT NULL,
    workspace_id text NOT NULL,
    type text NOT NULL,
    name text NOT NULL,
    description text,
    sku text,
    gtin text,
    unit text,
    price_basis text NOT NULL,
    unit_price bigint NOT NULL,
    currency text NOT NULL,
    vat_category text NOT NULL,
    vat_rate integer NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT products_check CHECK (((gtin IS NULL) OR (type = 'product'::text))),
    CONSTRAINT products_price_basis_check CHECK ((price_basis = ANY (ARRAY['net'::text, 'gross'::text]))),
    CONSTRAINT products_type_check CHECK ((type = ANY (ARRAY['product'::text, 'service'::text]))),
    CONSTRAINT products_unit_check CHECK ((unit = ANY (ARRAY['hour'::text, 'day'::text, 'piece'::text, 'month'::text, 'km'::text, 'flat'::text]))),
    CONSTRAINT products_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT products_vat_category_check CHECK ((vat_category = ANY (ARRAY['S'::text, 'Z'::text, 'E'::text, 'AE'::text, 'K'::text, 'G'::text, 'O'::text]))),
    CONSTRAINT products_vat_rate_check CHECK (((vat_rate >= 0) AND (vat_rate <= 10000))),
    CONSTRAINT products_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX products_sku ON products (workspace_id, lower(sku)) WHERE ((sku IS NOT NULL) AND (deleted_at IS NULL) AND (archived_at IS NULL));
CREATE INDEX products_workspace_name ON products (workspace_id, lower(name)) WHERE (deleted_at IS NULL);

CREATE TABLE quote_contracts (
    workspace_id text NOT NULL,
    quote_id text NOT NULL,
    document_id text NOT NULL,
    number text NOT NULL,
    template_id text,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    sections jsonb,
    CONSTRAINT quote_contracts_pkey PRIMARY KEY (quote_id, document_id)
);
CREATE INDEX quote_contracts_document ON quote_contracts (document_id);
CREATE UNIQUE INDEX quote_contracts_number ON quote_contracts (workspace_id, number);
CREATE INDEX quote_contracts_workspace ON quote_contracts (workspace_id, quote_id, created_at DESC);

CREATE TABLE quote_counters (
    workspace_id text NOT NULL,
    year integer NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT quote_counters_pkey PRIMARY KEY (workspace_id, year)
);

CREATE TABLE quote_revisions (
    workspace_id text NOT NULL,
    quote_id text NOT NULL,
    revision integer NOT NULL,
    sent_at timestamp with time zone,
    sent_to text[] DEFAULT '{}'::text[] NOT NULL,
    outcome text,
    outcome_at timestamp with time zone,
    outcome_by text,
    reason text,
    snapshot jsonb,
    pdf_key text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT quote_revisions_outcome_by_check CHECK ((outcome_by = ANY (ARRAY['staff'::text, 'client'::text]))),
    CONSTRAINT quote_revisions_outcome_check CHECK ((outcome = ANY (ARRAY['accepted'::text, 'declined'::text, 'expired'::text]))),
    CONSTRAINT quote_revisions_revision_check CHECK ((revision >= 1)),
    CONSTRAINT quote_revisions_pkey PRIMARY KEY (quote_id, revision)
);
CREATE INDEX quote_revisions_pdf ON quote_revisions (pdf_key) WHERE (pdf_key IS NOT NULL);
CREATE INDEX quote_revisions_workspace ON quote_revisions (workspace_id);
CREATE TRIGGER quote_revisions_as_sent BEFORE UPDATE ON quote_revisions FOR EACH ROW EXECUTE FUNCTION quote_revisions_as_sent();

CREATE TABLE quotes (
    id text NOT NULL,
    workspace_id text NOT NULL,
    client_id text NOT NULL,
    number text,
    revision integer DEFAULT 1 NOT NULL,
    status text NOT NULL,
    issue_date date NOT NULL,
    valid_until date NOT NULL,
    currency text NOT NULL,
    language text NOT NULL,
    vat_mode text NOT NULL,
    reference text,
    intro text,
    footer text,
    note text,
    discount_percent integer NOT NULL,
    lines jsonb NOT NULL,
    subtotal bigint NOT NULL,
    discount_amount bigint NOT NULL,
    net_total bigint NOT NULL,
    vat_total bigint NOT NULL,
    total bigint NOT NULL,
    rounding_amount bigint NOT NULL,
    vat_breakdown jsonb NOT NULL,
    pdf_key text,
    sent_at timestamp with time zone,
    decided_at timestamp with time zone,
    decided_by text,
    decision_note text,
    invoice_id text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    client_number_display text,
    contract_reference text,
    contract_document_id text,
    instalments jsonb,
    CONSTRAINT quotes_check CHECK ((valid_until >= issue_date)),
    CONSTRAINT quotes_check1 CHECK (((status = 'draft'::text) OR (number IS NOT NULL))),
    CONSTRAINT quotes_check2 CHECK (((status = ANY (ARRAY['accepted'::text, 'declined'::text])) = (decided_at IS NOT NULL))),
    CONSTRAINT quotes_check3 CHECK (((invoice_id IS NULL) OR (status = 'accepted'::text))),
    CONSTRAINT quotes_client_number_display_check CHECK ((char_length(client_number_display) <= 40)),
    CONSTRAINT quotes_contract_reference_check CHECK ((char_length(contract_reference) <= 100)),
    CONSTRAINT quotes_decided_by_check CHECK ((decided_by = ANY (ARRAY['staff'::text, 'client'::text]))),
    CONSTRAINT quotes_discount_percent_check CHECK (((discount_percent >= 0) AND (discount_percent <= 10000))),
    CONSTRAINT quotes_language_check CHECK ((language = ANY (ARRAY['de'::text, 'fr'::text, 'it'::text, 'en'::text]))),
    CONSTRAINT quotes_revision_check CHECK ((revision >= 1)),
    CONSTRAINT quotes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'accepted'::text, 'declined'::text]))),
    CONSTRAINT quotes_vat_mode_check CHECK ((vat_mode = ANY (ARRAY['exclusive'::text, 'inclusive'::text, 'none'::text]))),
    CONSTRAINT quotes_invoice_id_key UNIQUE (invoice_id),
    CONSTRAINT quotes_pkey PRIMARY KEY (id),
    CONSTRAINT quotes_workspace_id_number_key UNIQUE (workspace_id, number)
);
CREATE INDEX quotes_client ON quotes (client_id);
CREATE INDEX quotes_workspace ON quotes (workspace_id, created_at DESC);
CREATE INDEX quotes_workspace_pdf ON quotes (workspace_id, pdf_key) WHERE (pdf_key IS NOT NULL);

CREATE TABLE reminder_log (
    workspace_id text NOT NULL,
    target_id text NOT NULL,
    seq integer NOT NULL,
    kind text NOT NULL,
    offset_days integer NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    confirmed boolean DEFAULT true NOT NULL,
    CONSTRAINT reminder_log_kind_check CHECK ((kind = ANY (ARRAY['before'::text, 'after'::text]))),
    CONSTRAINT reminder_log_pkey PRIMARY KEY (target_id, seq, kind, offset_days)
);

CREATE TABLE scheduling_availability (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    weekday smallint NOT NULL,
    starts time without time zone NOT NULL,
    ends time without time zone NOT NULL,
    CONSTRAINT scheduling_availability_check CHECK ((starts < ends)),
    CONSTRAINT scheduling_availability_weekday_check CHECK (((weekday >= 1) AND (weekday <= 7))),
    CONSTRAINT scheduling_availability_pkey PRIMARY KEY (workspace_id, user_id, weekday, starts)
);

CREATE TABLE scheduling_availability_overrides (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    day date NOT NULL,
    starts time without time zone,
    ends time without time zone,
    CONSTRAINT scheduling_availability_overrides_check CHECK ((((starts IS NULL) = (ends IS NULL)) AND ((starts IS NULL) OR (starts < ends)))),
    CONSTRAINT scheduling_availability_overrides_window UNIQUE NULLS NOT DISTINCT (workspace_id, user_id, day, starts)
);

CREATE TABLE scheduling_booking_links (
    id text NOT NULL,
    workspace_id text NOT NULL,
    host_user_id text,
    event_type_id text,
    token_hash bytea NOT NULL,
    token_sealed bytea NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT scheduling_booking_links_check CHECK (((host_user_id IS NOT NULL) OR (event_type_id IS NOT NULL))),
    CONSTRAINT scheduling_booking_links_pkey PRIMARY KEY (id),
    CONSTRAINT scheduling_booking_links_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX scheduling_booking_links_workspace ON scheduling_booking_links (workspace_id, created_at);

CREATE TABLE scheduling_event_types (
    id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    description text,
    duration_minutes integer NOT NULL,
    mode text NOT NULL,
    meeting_provider text,
    location text,
    product_id text,
    unit_price bigint,
    currency text,
    host_ids text[] DEFAULT '{}'::text[] NOT NULL,
    buffer_before integer DEFAULT 0 NOT NULL,
    buffer_after integer DEFAULT 0 NOT NULL,
    min_notice_minutes integer DEFAULT 720 NOT NULL,
    max_horizon_days integer DEFAULT 60 NOT NULL,
    slot_step_minutes integer,
    bookable boolean DEFAULT true NOT NULL,
    color text,
    archived_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT scheduling_event_types_buffer_after_check CHECK (((buffer_after >= 0) AND (buffer_after <= 240))),
    CONSTRAINT scheduling_event_types_buffer_before_check CHECK (((buffer_before >= 0) AND (buffer_before <= 240))),
    CONSTRAINT scheduling_event_types_color_check CHECK ((char_length(color) <= 20)),
    CONSTRAINT scheduling_event_types_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT scheduling_event_types_description_check CHECK ((char_length(description) <= 2000)),
    CONSTRAINT scheduling_event_types_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 720))),
    CONSTRAINT scheduling_event_types_location_check CHECK ((char_length(location) <= 500)),
    CONSTRAINT scheduling_event_types_max_horizon_days_check CHECK (((max_horizon_days >= 1) AND (max_horizon_days <= 365))),
    CONSTRAINT scheduling_event_types_meeting_provider_check CHECK ((meeting_provider = ANY (ARRAY['manual'::text, 'google_meet'::text, 'teams'::text, 'zoom'::text]))),
    CONSTRAINT scheduling_event_types_min_notice_minutes_check CHECK (((min_notice_minutes >= 0) AND (min_notice_minutes <= 525600))),
    CONSTRAINT scheduling_event_types_mode_check CHECK ((mode = ANY (ARRAY['online'::text, 'live'::text]))),
    CONSTRAINT scheduling_event_types_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT scheduling_event_types_slot_step_minutes_check CHECK (((slot_step_minutes >= 5) AND (slot_step_minutes <= 720))),
    CONSTRAINT scheduling_event_types_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT scheduling_event_types_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX scheduling_event_types_name ON scheduling_event_types (workspace_id, lower(name)) WHERE (archived_at IS NULL);

CREATE TABLE scheduling_events (
    id text NOT NULL,
    workspace_id text NOT NULL,
    client_id text NOT NULL,
    engagement_id text,
    event_type_id text,
    host_user_id text,
    title text NOT NULL,
    description text,
    client_note text,
    mode text NOT NULL,
    meeting_provider text,
    meeting_url text,
    meeting_ref text,
    location text,
    time_zone text NOT NULL,
    starts_local timestamp without time zone NOT NULL,
    duration_minutes integer NOT NULL,
    rrule text,
    until_date date,
    count integer,
    skip_holidays boolean DEFAULT false NOT NULL,
    attendees text[] DEFAULT '{}'::text[] NOT NULL,
    units_per_session bigint,
    unit_price bigint,
    currency text,
    sequence integer DEFAULT 0 NOT NULL,
    materialised_until timestamp with time zone,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    participant_contact_id text,
    make_up text,
    CONSTRAINT scheduling_events_attendees_check CHECK ((cardinality(attendees) <= 10)),
    CONSTRAINT scheduling_events_check CHECK ((NOT ((until_date IS NOT NULL) AND (count IS NOT NULL)))),
    CONSTRAINT scheduling_events_check1 CHECK (((rrule IS NOT NULL) OR ((until_date IS NULL) AND (count IS NULL)))),
    CONSTRAINT scheduling_events_client_note_check CHECK ((char_length(client_note) <= 2000)),
    CONSTRAINT scheduling_events_count_check CHECK (((count >= 1) AND (count <= 520))),
    CONSTRAINT scheduling_events_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT scheduling_events_description_check CHECK ((char_length(description) <= 4000)),
    CONSTRAINT scheduling_events_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 720))),
    CONSTRAINT scheduling_events_location_check CHECK ((char_length(location) <= 500)),
    CONSTRAINT scheduling_events_make_up_check CHECK ((make_up = ANY (ARRAY['on'::text, 'off'::text]))),
    CONSTRAINT scheduling_events_meeting_provider_check CHECK ((meeting_provider = ANY (ARRAY['manual'::text, 'google_meet'::text, 'teams'::text, 'zoom'::text]))),
    CONSTRAINT scheduling_events_meeting_url_check CHECK ((char_length(meeting_url) <= 2000)),
    CONSTRAINT scheduling_events_mode_check CHECK ((mode = ANY (ARRAY['online'::text, 'live'::text]))),
    CONSTRAINT scheduling_events_time_zone_check CHECK ((char_length(time_zone) <= 64)),
    CONSTRAINT scheduling_events_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200))),
    CONSTRAINT scheduling_events_unit_price_check CHECK ((unit_price >= 0)),
    CONSTRAINT scheduling_events_units_per_session_check CHECK ((units_per_session > 0)),
    CONSTRAINT scheduling_events_pkey PRIMARY KEY (id)
);
CREATE INDEX scheduling_events_client ON scheduling_events (workspace_id, client_id);
CREATE INDEX scheduling_events_materialise ON scheduling_events (materialised_until) WHERE (rrule IS NOT NULL);

CREATE TABLE scheduling_holidays (
    workspace_id text NOT NULL,
    day date NOT NULL,
    name text NOT NULL,
    CONSTRAINT scheduling_holidays_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT scheduling_holidays_pkey PRIMARY KEY (workspace_id, day)
);

CREATE TABLE scheduling_hosts (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    time_zone text,
    bookable boolean DEFAULT true NOT NULL,
    color text,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT scheduling_hosts_color_check CHECK ((char_length(color) <= 20)),
    CONSTRAINT scheduling_hosts_time_zone_check CHECK ((char_length(time_zone) <= 64)),
    CONSTRAINT scheduling_hosts_pkey PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE scheduling_occurrence_entries (
    occurrence_id text NOT NULL,
    entry_id text NOT NULL,
    reason text NOT NULL,
    CONSTRAINT scheduling_occurrence_entries_reason_check CHECK ((reason = ANY (ARRAY['attended'::text, 'no_show'::text, 'late_cancel'::text, 'late_reschedule'::text]))),
    CONSTRAINT scheduling_occurrence_entries_entry_id_key UNIQUE (entry_id),
    CONSTRAINT scheduling_occurrence_entries_pkey PRIMARY KEY (occurrence_id, reason)
);

CREATE TABLE scheduling_occurrences (
    id text NOT NULL,
    workspace_id text NOT NULL,
    event_id text NOT NULL,
    host_user_id text,
    client_id text NOT NULL,
    engagement_id text,
    original_start timestamp with time zone NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    late boolean DEFAULT false NOT NULL,
    waived_by text,
    waived_at timestamp with time zone,
    waive_reason text,
    is_exception boolean DEFAULT false NOT NULL,
    title text,
    location text,
    meeting_url text,
    sequence integer DEFAULT 0 NOT NULL,
    invoice_id text,
    timed_at timestamp with time zone NOT NULL,
    status_changed_by text,
    status_changed_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT scheduling_occurrences_check CHECK (((ends_at > starts_at) AND (ends_at <= (starts_at + '24:00:00'::interval)))),
    CONSTRAINT scheduling_occurrences_location_check CHECK ((char_length(location) <= 500)),
    CONSTRAINT scheduling_occurrences_meeting_url_check CHECK ((char_length(meeting_url) <= 2000)),
    CONSTRAINT scheduling_occurrences_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'scheduled'::text, 'rescheduled'::text, 'attended'::text, 'no_show'::text, 'cancelled_on_time'::text, 'cancelled_late'::text, 'declined'::text]))),
    CONSTRAINT scheduling_occurrences_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200))),
    CONSTRAINT scheduling_occurrences_waive_reason_check CHECK ((char_length(waive_reason) <= 500)),
    CONSTRAINT scheduling_occurrences_event_id_original_start_key UNIQUE (event_id, original_start),
    CONSTRAINT scheduling_occurrences_pkey PRIMARY KEY (id)
);
CREATE INDEX scheduling_occurrences_client ON scheduling_occurrences (workspace_id, client_id, starts_at);
CREATE INDEX scheduling_occurrences_engagement ON scheduling_occurrences (engagement_id);
CREATE INDEX scheduling_occurrences_host ON scheduling_occurrences (workspace_id, host_user_id, starts_at);
CREATE INDEX scheduling_occurrences_open ON scheduling_occurrences (starts_at) WHERE (status = ANY (ARRAY['requested'::text, 'scheduled'::text, 'rescheduled'::text]));

CREATE TABLE scheduling_reminders (
    occurrence_id text NOT NULL,
    offset_minutes integer NOT NULL,
    audience text NOT NULL,
    sent_at timestamp with time zone NOT NULL,
    CONSTRAINT scheduling_reminders_audience_check CHECK ((audience = ANY (ARRAY['client'::text, 'host'::text]))),
    CONSTRAINT scheduling_reminders_pkey PRIMARY KEY (occurrence_id, offset_minutes, audience)
);

CREATE TABLE scheduling_requests (
    id text NOT NULL,
    workspace_id text NOT NULL,
    occurrence_id text NOT NULL,
    client_id text NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    late boolean DEFAULT false NOT NULL,
    proposed_times timestamp with time zone[] DEFAULT '{}'::timestamp with time zone[] NOT NULL,
    staff_proposal timestamp with time zone,
    chosen timestamp with time zone,
    note text,
    reason text,
    requested_by_email text,
    created_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    decided_by text,
    make_up boolean DEFAULT false NOT NULL,
    CONSTRAINT scheduling_requests_kind_check CHECK ((kind = ANY (ARRAY['cancel'::text, 'reschedule'::text, 'booking'::text]))),
    CONSTRAINT scheduling_requests_note_check CHECK ((char_length(note) <= 500)),
    CONSTRAINT scheduling_requests_proposed_times_check CHECK ((cardinality(proposed_times) <= 3)),
    CONSTRAINT scheduling_requests_reason_check CHECK ((char_length(reason) <= 500)),
    CONSTRAINT scheduling_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'proposed'::text, 'approved'::text, 'declined'::text, 'accepted'::text, 'withdrawn'::text, 'expired'::text]))),
    CONSTRAINT scheduling_requests_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX scheduling_requests_open ON scheduling_requests (occurrence_id) WHERE (status = ANY (ARRAY['pending'::text, 'proposed'::text]));
CREATE INDEX scheduling_requests_status ON scheduling_requests (workspace_id, status);

CREATE TABLE scheduling_settings (
    workspace_id text NOT NULL,
    booking_mode text DEFAULT 'staff'::text NOT NULL,
    confirmation text DEFAULT 'auto'::text NOT NULL,
    notice_minutes integer DEFAULT 1440 NOT NULL,
    cutoff_time time without time zone,
    cutoff_days smallint[] DEFAULT '{1,2,3,4,5}'::smallint[] NOT NULL,
    cutoff_skips_holidays boolean DEFAULT true NOT NULL,
    auto_approve_on_time boolean DEFAULT true NOT NULL,
    late_cancel_counts boolean DEFAULT true NOT NULL,
    no_show_counts boolean DEFAULT true NOT NULL,
    late_reschedule_counts boolean DEFAULT false NOT NULL,
    client_reminders integer[] DEFAULT '{1440,60}'::integer[] NOT NULL,
    host_reminders integer[] DEFAULT '{}'::integer[] NOT NULL,
    auto_attended_after_hours integer,
    feed_details text DEFAULT 'full'::text NOT NULL,
    default_location text,
    updated_by text,
    updated_at timestamp with time zone NOT NULL,
    holiday_canton text,
    make_up_offer boolean DEFAULT false NOT NULL,
    notice_unit text,
    cancel_policy text DEFAULT 'move_to_end'::text NOT NULL,
    CONSTRAINT scheduling_settings_auto_attended_after_hours_check CHECK (((auto_attended_after_hours >= 1) AND (auto_attended_after_hours <= 720))),
    CONSTRAINT scheduling_settings_booking_mode_check CHECK ((booking_mode = ANY (ARRAY['staff'::text, 'clients'::text]))),
    CONSTRAINT scheduling_settings_cancel_policy_check CHECK ((cancel_policy = ANY (ARRAY['move_to_end'::text, 'cancel'::text]))),
    CONSTRAINT scheduling_settings_client_reminders_check CHECK ((cardinality(client_reminders) <= 5)),
    CONSTRAINT scheduling_settings_confirmation_check CHECK ((confirmation = ANY (ARRAY['auto'::text, 'manual'::text]))),
    CONSTRAINT scheduling_settings_cutoff_days_check CHECK ((cutoff_days <@ '{1,2,3,4,5,6,7}'::smallint[])),
    CONSTRAINT scheduling_settings_default_location_check CHECK ((char_length(default_location) <= 500)),
    CONSTRAINT scheduling_settings_feed_details_check CHECK ((feed_details = ANY (ARRAY['full'::text, 'busy'::text]))),
    CONSTRAINT scheduling_settings_holiday_canton_check CHECK (((holiday_canton = ''::text) OR (holiday_canton ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT scheduling_settings_host_reminders_check CHECK ((cardinality(host_reminders) <= 5)),
    CONSTRAINT scheduling_settings_notice_minutes_check CHECK (((notice_minutes >= 0) AND (notice_minutes <= 20160))),
    CONSTRAINT scheduling_settings_notice_unit_check CHECK ((notice_unit = ANY (ARRAY['hours'::text, 'days'::text]))),
    CONSTRAINT scheduling_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE self_billing_agreements (
    id text NOT NULL,
    workspace_id text NOT NULL,
    client_id text NOT NULL,
    starts_on date NOT NULL,
    ends_on date,
    accepted_at timestamp with time zone,
    accepted_by text,
    note text,
    first_used_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT self_billing_agreements_check CHECK ((ends_on >= starts_on)),
    CONSTRAINT self_billing_agreements_pkey PRIMARY KEY (id)
);
CREATE INDEX self_billing_agreements_client ON self_billing_agreements (workspace_id, client_id, starts_on);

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
CREATE TRIGGER session_active_account BEFORE INSERT OR UPDATE OF user_id ON sessions FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE signature_events (
    request_id text NOT NULL,
    seq integer NOT NULL,
    type text NOT NULL,
    signer_id text,
    at timestamp with time zone NOT NULL,
    ip text,
    user_agent text,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    hash text NOT NULL,
    CONSTRAINT signature_events_pkey PRIMARY KEY (request_id, seq)
);
CREATE TRIGGER signature_events_append_only BEFORE DELETE OR UPDATE ON signature_events FOR EACH ROW EXECUTE FUNCTION signature_events_append_only();
CREATE TRIGGER signature_events_no_truncate BEFORE TRUNCATE ON signature_events FOR EACH STATEMENT EXECUTE FUNCTION signature_events_append_only();

CREATE TABLE signature_fields (
    id text NOT NULL,
    request_id text NOT NULL,
    signer_id text NOT NULL,
    "position" integer NOT NULL,
    page integer NOT NULL,
    kind text NOT NULL,
    x double precision NOT NULL,
    y double precision NOT NULL,
    w double precision NOT NULL,
    h double precision NOT NULL,
    label text,
    value text,
    CONSTRAINT signature_fields_check CHECK (((w >= (0.01)::double precision) AND ((x + w) <= (1.000001)::double precision))),
    CONSTRAINT signature_fields_check1 CHECK (((h >= (0.01)::double precision) AND ((y + h) <= (1.000001)::double precision))),
    CONSTRAINT signature_fields_kind_check CHECK ((kind = ANY (ARRAY['signature'::text, 'date'::text, 'name'::text, 'text'::text]))),
    CONSTRAINT signature_fields_page_check CHECK ((page >= 1)),
    CONSTRAINT signature_fields_x_check CHECK (((x >= (0)::double precision) AND (x <= (1)::double precision))),
    CONSTRAINT signature_fields_y_check CHECK (((y >= (0)::double precision) AND (y <= (1)::double precision))),
    CONSTRAINT signature_fields_pkey PRIMARY KEY (id)
);
CREATE INDEX signature_fields_request ON signature_fields (request_id, "position");

CREATE TABLE signature_requests (
    id text NOT NULL,
    workspace_id text NOT NULL,
    document_id text,
    folder_id text,
    title text NOT NULL,
    message text,
    signing_order text NOT NULL,
    status text NOT NULL,
    original_key text NOT NULL,
    original_sha256 text NOT NULL,
    page_count integer NOT NULL,
    signed_document_id text,
    final_sha256 text,
    expires_at timestamp with time zone NOT NULL,
    created_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    language text,
    CONSTRAINT signature_requests_language_check CHECK ((language = ANY (ARRAY['de'::text, 'fr'::text, 'it'::text, 'en'::text]))),
    CONSTRAINT signature_requests_signing_order_check CHECK ((signing_order = ANY (ARRAY['parallel'::text, 'sequential'::text]))),
    CONSTRAINT signature_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'declined'::text, 'revoked'::text]))),
    CONSTRAINT signature_requests_pkey PRIMARY KEY (id)
);
CREATE INDEX signature_requests_document ON signature_requests (document_id);
CREATE INDEX signature_requests_signed_document ON signature_requests (signed_document_id) WHERE (signed_document_id IS NOT NULL);
CREATE INDEX signature_requests_workspace ON signature_requests (workspace_id, created_at DESC);

CREATE TABLE signature_signers (
    id text NOT NULL,
    request_id text NOT NULL,
    "position" integer NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    token_hash text,
    sent_at timestamp with time zone,
    viewed_at timestamp with time zone,
    viewed_ip text,
    viewed_ua text,
    signed_at timestamp with time zone,
    signed_ip text,
    signed_ua text,
    signature_method text,
    signature_png bytea,
    declined_at timestamp with time zone,
    decline_reason text,
    CONSTRAINT signature_signers_signature_method_check CHECK ((signature_method = ANY (ARRAY['typed'::text, 'drawn'::text, 'uploaded'::text, 'saved'::text]))),
    CONSTRAINT signature_signers_pkey PRIMARY KEY (id),
    CONSTRAINT signature_signers_request_id_position_key UNIQUE (request_id, "position"),
    CONSTRAINT signature_signers_token_hash_key UNIQUE (token_hash)
);

CREATE TABLE staged_uploads (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    purpose text NOT NULL,
    batch_id text NOT NULL,
    name text NOT NULL,
    size bigint NOT NULL,
    content_type text NOT NULL,
    sha256 text NOT NULL,
    object_key text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT staged_uploads_purpose_check CHECK ((purpose = ANY (ARRAY['documents'::text, 'import'::text]))),
    CONSTRAINT staged_uploads_size_check CHECK ((size >= 0)),
    CONSTRAINT staged_uploads_object_key_key UNIQUE (object_key),
    CONSTRAINT staged_uploads_pkey PRIMARY KEY (id)
);
CREATE INDEX staged_uploads_batch ON staged_uploads (workspace_id, user_id, batch_id);
CREATE INDEX staged_uploads_created ON staged_uploads (created_at);

CREATE TABLE stored_objects (
    object_key text NOT NULL,
    workspace_id text NOT NULL,
    size bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    CONSTRAINT stored_objects_size_check CHECK ((size >= 0)),
    CONSTRAINT stored_objects_pkey PRIMARY KEY (object_key)
);
CREATE INDEX stored_objects_unverified ON stored_objects (created_at) WHERE (verified_at IS NULL);
CREATE INDEX stored_objects_workspace ON stored_objects (workspace_id);

CREATE TABLE stripe_events (
    id text NOT NULL,
    type text NOT NULL,
    received_at timestamp with time zone NOT NULL,
    CONSTRAINT stripe_events_pkey PRIMARY KEY (id)
);

CREATE TABLE templates (
    id text NOT NULL,
    workspace_id text NOT NULL,
    name text NOT NULL,
    description text,
    document_id text,
    signers jsonb NOT NULL,
    fields jsonb NOT NULL,
    used_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT templates_description_check CHECK ((char_length(description) <= 500)),
    CONSTRAINT templates_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT templates_pkey PRIMARY KEY (id)
);
CREATE INDEX templates_document ON templates (document_id);
CREATE INDEX templates_workspace ON templates (workspace_id, updated_at DESC);

CREATE TABLE transmission_credentials (
    workspace_id text NOT NULL,
    channel text NOT NULL,
    sealed bytea NOT NULL,
    updated_by text,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT transmission_credentials_pkey PRIMARY KEY (workspace_id, channel)
);

CREATE TABLE trial_claims (
    kind text NOT NULL,
    digest text NOT NULL,
    workspace_id text NOT NULL,
    claimed_at timestamp with time zone NOT NULL,
    CONSTRAINT trial_claims_kind_check CHECK ((kind = ANY (ARRAY['user'::text, 'email'::text, 'card'::text]))),
    CONSTRAINT trial_claims_pkey PRIMARY KEY (kind, digest)
);

CREATE TABLE usage_events (
    workspace_id text NOT NULL,
    resource text NOT NULL,
    operation text NOT NULL,
    params_hash text NOT NULL,
    period text NOT NULL,
    reserved bigint NOT NULL,
    consumed bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT usage_events_consumed_check CHECK ((consumed >= 0)),
    CONSTRAINT usage_events_period_check CHECK ((period ~ '^[0-9]{4}-[0-9]{2}$'::text)),
    CONSTRAINT usage_events_reserved_check CHECK ((reserved >= 0)),
    CONSTRAINT usage_events_pkey PRIMARY KEY (workspace_id, resource, operation)
);
CREATE INDEX usage_events_period ON usage_events (workspace_id, resource, period);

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
CREATE TRIGGER identity_active_account BEFORE INSERT OR UPDATE OF user_id ON user_identities FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE users (
    id text NOT NULL,
    email text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    avatar_url text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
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

CREATE TABLE vat_return_settings (
    workspace_id text NOT NULL,
    method text NOT NULL,
    period text NOT NULL,
    basis text NOT NULL,
    net_rates jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by text,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT vat_return_settings_basis_check CHECK ((basis = ANY (ARRAY['agreed'::text, 'received'::text]))),
    CONSTRAINT vat_return_settings_method_check CHECK ((method = ANY (ARRAY['effective'::text, 'net_tax_rate'::text]))),
    CONSTRAINT vat_return_settings_period_check CHECK ((period = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'half_yearly'::text, 'yearly'::text]))),
    CONSTRAINT vat_return_settings_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE workspace_ai_consents (
    id bigint NOT NULL,
    workspace_id text NOT NULL,
    granted boolean NOT NULL,
    user_id text NOT NULL,
    at timestamp with time zone NOT NULL,
    version text,
    CONSTRAINT workspace_ai_consents_pkey PRIMARY KEY (id)
);
ALTER TABLE workspace_ai_consents ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME workspace_ai_consents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);
ALTER TABLE workspace_ai_consents
    ADD CONSTRAINT workspace_ai_consents_version_check CHECK (((NOT granted) OR (version IS NOT NULL))) NOT VALID;
CREATE INDEX workspace_ai_consents_latest ON workspace_ai_consents (workspace_id, id DESC);

CREATE TABLE workspace_audit_claims (
    workspace_id text NOT NULL,
    document_id text NOT NULL,
    language text NOT NULL,
    token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT workspace_audit_claims_pkey PRIMARY KEY (workspace_id, document_id, language)
);

CREATE TABLE workspace_audit_evidence (
    workspace_id text NOT NULL,
    document_id text NOT NULL,
    language text NOT NULL,
    fingerprint text NOT NULL,
    status text NOT NULL,
    facts jsonb NOT NULL,
    checked_at timestamp with time zone NOT NULL,
    CONSTRAINT workspace_audit_evidence_status_check CHECK ((status = ANY (ARRAY['read'::text, 'unsupported'::text, 'oversize'::text, 'missing'::text, 'integrity'::text]))),
    CONSTRAINT workspace_audit_evidence_pkey PRIMARY KEY (workspace_id, document_id, language)
);

CREATE TABLE workspace_billing (
    workspace_id text NOT NULL,
    stripe_customer_id text,
    stripe_subscription_id text,
    status text DEFAULT ''::text NOT NULL,
    plan text DEFAULT ''::text NOT NULL,
    billing_interval text DEFAULT ''::text NOT NULL,
    current_period_end timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    trial_end timestamp with time zone,
    trial_used boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    discount jsonb,
    per_seat boolean DEFAULT false NOT NULL,
    seats integer,
    plan_expires_at timestamp with time zone,
    seats_changed_at timestamp with time zone,
    offer_id text,
    trial_start timestamp with time zone,
    paid_seats bigint,
    pending_plan text DEFAULT ''::text NOT NULL,
    pending_interval text DEFAULT ''::text NOT NULL,
    pending_at timestamp with time zone,
    allowance_period text DEFAULT ''::text NOT NULL,
    allowances jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT workspace_billing_billing_interval_check CHECK ((billing_interval = ANY (ARRAY[''::text, 'month'::text, 'year'::text]))),
    CONSTRAINT workspace_billing_paid_seats_check CHECK ((paid_seats >= 0)),
    CONSTRAINT workspace_billing_plan_check CHECK ((plan = ANY (ARRAY[''::text, 'basic'::text, 'pro'::text, 'business'::text]))),
    CONSTRAINT workspace_billing_seats_check CHECK ((seats >= 0)),
    CONSTRAINT workspace_billing_pkey PRIMARY KEY (workspace_id),
    CONSTRAINT workspace_billing_stripe_customer_id_key UNIQUE (stripe_customer_id)
);

CREATE TABLE workspace_counters (
    workspace_id text NOT NULL,
    clients_seq bigint DEFAULT 0 NOT NULL,
    expenses_seq bigint DEFAULT 0 NOT NULL,
    engagements_seq bigint DEFAULT 0 NOT NULL,
    CONSTRAINT workspace_counters_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE workspace_deletions (
    id text NOT NULL,
    workspace_id text NOT NULL,
    deleted_by text NOT NULL,
    deleted_at timestamp with time zone NOT NULL,
    members jsonb NOT NULL,
    backup_key text,
    backup_size bigint,
    backed_up_at timestamp with time zone,
    backup_tried_at timestamp with time zone,
    backup_error text,
    restored_at timestamp with time zone,
    CONSTRAINT workspace_deletions_pkey PRIMARY KEY (id)
);
CREATE INDEX workspace_deletions_backup ON workspace_deletions (deleted_at) WHERE (backed_up_at IS NULL);
CREATE INDEX workspace_deletions_by ON workspace_deletions (deleted_by, deleted_at DESC) WHERE (restored_at IS NULL);

CREATE TABLE workspace_domains (
    id text NOT NULL,
    workspace_id text NOT NULL,
    hostname text NOT NULL,
    status text NOT NULL,
    problem text DEFAULT ''::text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    checks integer DEFAULT 0 NOT NULL,
    next_check_at timestamp with time zone NOT NULL,
    last_checked_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    removed_at timestamp with time zone,
    verified_at timestamp with time zone,
    status_since timestamp with time zone NOT NULL,
    cf_hostname_id text,
    cf_status text DEFAULT ''::text NOT NULL,
    ssl_status text DEFAULT ''::text NOT NULL,
    ownership_name text DEFAULT ''::text NOT NULL,
    ownership_value text DEFAULT ''::text NOT NULL,
    CONSTRAINT workspace_domains_hostname_check CHECK (((hostname = lower(hostname)) AND ((char_length(hostname) >= 4) AND (char_length(hostname) <= 253)))),
    CONSTRAINT workspace_domains_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'failed'::text, 'removed'::text]))),
    CONSTRAINT workspace_domains_pkey PRIMARY KEY (id)
);
CREATE INDEX workspace_domains_cf_hostname ON workspace_domains (cf_hostname_id) WHERE (cf_hostname_id IS NOT NULL);
CREATE INDEX workspace_domains_due ON workspace_domains (next_check_at) WHERE (status <> 'removed'::text);
CREATE UNIQUE INDEX workspace_domains_hostname ON workspace_domains (hostname) WHERE (status <> 'removed'::text);
CREATE INDEX workspace_domains_hostname_any ON workspace_domains (hostname);
CREATE UNIQUE INDEX workspace_domains_workspace ON workspace_domains (workspace_id) WHERE (status <> 'removed'::text);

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

CREATE TABLE workspace_members (
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    scopes text[],
    CONSTRAINT workspace_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text]))),
    CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user ON workspace_members (user_id);
CREATE TRIGGER workspace_member_active_account BEFORE INSERT OR UPDATE OF user_id ON workspace_members FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TABLE workspace_name_suggestions (
    workspace_id text NOT NULL,
    requested_by text NOT NULL,
    company_name text NOT NULL,
    consented_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    suggestion text DEFAULT ''::text NOT NULL,
    rate_card text NOT NULL,
    model text NOT NULL,
    input_tokens bigint,
    output_tokens bigint,
    cost_micros bigint,
    created_at timestamp with time zone NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT workspace_name_suggestions_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'done'::text, 'failed'::text, 'unaccounted'::text]))),
    CONSTRAINT workspace_name_suggestions_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE workspace_purges (
    workspace_id text NOT NULL,
    object_keys text[] NOT NULL,
    cloudflare_ids text[] NOT NULL,
    next_attempt_at timestamp with time zone NOT NULL,
    CONSTRAINT workspace_purges_pkey PRIMARY KEY (workspace_id)
);
CREATE INDEX workspace_purges_due ON workspace_purges (next_attempt_at);

CREATE TABLE workspace_stripe_accounts (
    workspace_id text NOT NULL,
    account_id text NOT NULL,
    details_submitted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT workspace_stripe_accounts_account_id_key UNIQUE (account_id),
    CONSTRAINT workspace_stripe_accounts_pkey PRIMARY KEY (workspace_id)
);

CREATE TABLE workspaces (
    id text NOT NULL,
    name text NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    onboarded_at timestamp with time zone,
    deleted_at timestamp with time zone,
    logo_file_id text,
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

CREATE TABLE zoom_connections (
    id text NOT NULL,
    workspace_id text NOT NULL,
    user_id text NOT NULL,
    account_email text NOT NULL,
    external_account_id text NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    refresh_token bytea,
    access_token bytea,
    access_expires_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT zoom_connections_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text]))),
    CONSTRAINT zoom_connections_pkey PRIMARY KEY (id),
    CONSTRAINT zoom_connections_workspace_id_user_id_key UNIQUE (workspace_id, user_id)
);
CREATE INDEX zoom_connections_account ON zoom_connections (external_account_id);

CREATE TABLE zoom_meeting_queue (
    workspace_id text NOT NULL,
    meeting_id text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    queued_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_until timestamp with time zone,
    last_error text,
    CONSTRAINT zoom_meeting_queue_pkey PRIMARY KEY (workspace_id, meeting_id)
);
CREATE INDEX zoom_meeting_queue_due ON zoom_meeting_queue (due_at);

CREATE TABLE zoom_meetings (
    workspace_id text NOT NULL,
    meeting_id text NOT NULL,
    connection_id text NOT NULL,
    event_id text NOT NULL,
    recurring boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT zoom_meetings_pkey PRIMARY KEY (workspace_id, meeting_id)
);
CREATE INDEX zoom_meetings_event ON zoom_meetings (workspace_id, event_id);

ALTER TABLE ONLY account_login_challenges
    ADD CONSTRAINT account_login_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY account_login_challenges
    ADD CONSTRAINT account_login_challenges_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY account_recovery_codes
    ADD CONSTRAINT account_recovery_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY account_two_factor
    ADD CONSTRAINT account_two_factor_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY ai_calls
    ADD CONSTRAINT ai_calls_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY ai_pack_checkouts
    ADD CONSTRAINT ai_pack_checkouts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY ai_token_packs
    ADD CONSTRAINT ai_token_packs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY api_request_windows
    ADD CONSTRAINT api_request_windows_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY api_tokens
    ADD CONSTRAINT api_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY api_tokens
    ADD CONSTRAINT api_tokens_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_authors
    ADD CONSTRAINT approval_authors_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_decisions
    ADD CONSTRAINT approval_decisions_request_id_fkey FOREIGN KEY (request_id) REFERENCES approval_requests(id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_group_members
    ADD CONSTRAINT approval_group_members_group_id_fkey FOREIGN KEY (group_id) REFERENCES approval_groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY approval_group_members
    ADD CONSTRAINT approval_group_members_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_groups
    ADD CONSTRAINT approval_groups_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_policies
    ADD CONSTRAINT approval_policies_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY approval_requests
    ADD CONSTRAINT approval_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY billing_checkouts
    ADD CONSTRAINT billing_checkouts_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES offer_versions(id);
ALTER TABLE ONLY billing_checkouts
    ADD CONSTRAINT billing_checkouts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY billing_disputes
    ADD CONSTRAINT billing_disputes_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_adopted_series
    ADD CONSTRAINT calendar_adopted_series_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;
ALTER TABLE ONLY calendar_adopted_series
    ADD CONSTRAINT calendar_adopted_series_event_id_fkey FOREIGN KEY (event_id) REFERENCES scheduling_events(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_busy
    ADD CONSTRAINT calendar_busy_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_connections
    ADD CONSTRAINT calendar_connections_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY calendar_connections
    ADD CONSTRAINT calendar_connections_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_event_links
    ADD CONSTRAINT calendar_event_links_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;
ALTER TABLE ONLY calendar_event_links
    ADD CONSTRAINT calendar_event_links_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES scheduling_occurrences(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_feeds
    ADD CONSTRAINT calendar_feeds_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_link_dismissals
    ADD CONSTRAINT calendar_link_dismissals_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_push_queue
    ADD CONSTRAINT calendar_push_queue_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_sources
    ADD CONSTRAINT calendar_sources_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY calendar_watches
    ADD CONSTRAINT calendar_watches_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY client_change_requests
    ADD CONSTRAINT client_change_requests_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY client_change_requests
    ADD CONSTRAINT client_change_requests_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY client_change_requests
    ADD CONSTRAINT client_change_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY client_change_requests
    ADD CONSTRAINT client_change_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY client_contacts
    ADD CONSTRAINT client_contacts_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY client_contacts
    ADD CONSTRAINT client_contacts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY clients
    ADD CONSTRAINT clients_merged_into_fkey FOREIGN KEY (merged_into) REFERENCES clients(id);
ALTER TABLE ONLY clients
    ADD CONSTRAINT clients_merged_participant_fkey FOREIGN KEY (merged_participant) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY clients
    ADD CONSTRAINT clients_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY closed_periods
    ADD CONSTRAINT closed_periods_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY closed_periods
    ADD CONSTRAINT closed_periods_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY contract_counters
    ADD CONSTRAINT contract_counters_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY digest_days
    ADD CONSTRAINT digest_days_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY digest_deliveries
    ADD CONSTRAINT digest_deliveries_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY document_filings
    ADD CONSTRAINT document_filings_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_filings
    ADD CONSTRAINT document_filings_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_filings
    ADD CONSTRAINT document_filings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_folder_stars
    ADD CONSTRAINT document_folder_stars_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES document_folders(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_folder_stars
    ADD CONSTRAINT document_folder_stars_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_folder_stars
    ADD CONSTRAINT document_folder_stars_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_folders
    ADD CONSTRAINT document_folders_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_folders
    ADD CONSTRAINT document_folders_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_folders
    ADD CONSTRAINT document_folders_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES document_folders(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_folders
    ADD CONSTRAINT document_folders_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_links
    ADD CONSTRAINT document_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_links
    ADD CONSTRAINT document_links_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_links
    ADD CONSTRAINT document_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_participant_shares
    ADD CONSTRAINT document_participant_shares_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_participant_shares
    ADD CONSTRAINT document_participant_shares_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_participant_shares
    ADD CONSTRAINT document_participant_shares_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_participant_shares
    ADD CONSTRAINT document_participant_shares_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_participant_shares
    ADD CONSTRAINT document_participant_shares_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_share_links
    ADD CONSTRAINT document_share_links_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_share_links
    ADD CONSTRAINT document_share_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_shares
    ADD CONSTRAINT document_shares_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_shares
    ADD CONSTRAINT document_shares_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_shares
    ADD CONSTRAINT document_shares_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY document_shares
    ADD CONSTRAINT document_shares_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY document_zip_exports
    ADD CONSTRAINT document_zip_exports_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY document_zip_exports
    ADD CONSTRAINT document_zip_exports_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY documents
    ADD CONSTRAINT documents_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY documents
    ADD CONSTRAINT documents_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
ALTER TABLE ONLY documents
    ADD CONSTRAINT documents_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES document_folders(id) ON DELETE SET NULL;
ALTER TABLE ONLY documents
    ADD CONSTRAINT documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY documents
    ADD CONSTRAINT documents_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY dunning_notices
    ADD CONSTRAINT dunning_notices_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY dunning_notices
    ADD CONSTRAINT dunning_notices_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY dunning_notices
    ADD CONSTRAINT dunning_notices_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY einvoice_transmissions
    ADD CONSTRAINT einvoice_transmissions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
ALTER TABLE ONLY einvoice_transmissions
    ADD CONSTRAINT einvoice_transmissions_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY einvoice_transmissions
    ADD CONSTRAINT einvoice_transmissions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY email_templates
    ADD CONSTRAINT email_templates_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY employee_documents
    ADD CONSTRAINT employee_documents_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY employee_documents
    ADD CONSTRAINT employee_documents_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
ALTER TABLE ONLY employee_documents
    ADD CONSTRAINT employee_documents_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY employee_pay_terms
    ADD CONSTRAINT employee_pay_terms_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY employee_pay_terms
    ADD CONSTRAINT employee_pay_terms_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
ALTER TABLE ONLY employee_pay_terms
    ADD CONSTRAINT employee_pay_terms_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY employees
    ADD CONSTRAINT employees_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY employees
    ADD CONSTRAINT employees_member_user_id_fkey FOREIGN KEY (member_user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY employees
    ADD CONSTRAINT employees_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY employment_settings
    ADD CONSTRAINT employment_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_entries
    ADD CONSTRAINT engagement_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagement_entries
    ADD CONSTRAINT engagement_entries_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES engagements(id) ON DELETE CASCADE;
ALTER TABLE ONLY engagement_entries
    ADD CONSTRAINT engagement_entries_participant_contact_id_fkey FOREIGN KEY (participant_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagement_entries
    ADD CONSTRAINT engagement_entries_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagement_entries
    ADD CONSTRAINT engagement_entries_period_id_fkey FOREIGN KEY (period_id) REFERENCES engagement_periods(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_entry_allocations
    ADD CONSTRAINT engagement_entry_allocations_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES engagement_entries(id) ON DELETE CASCADE;
ALTER TABLE ONLY engagement_entry_allocations
    ADD CONSTRAINT engagement_entry_allocations_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_invoices
    ADD CONSTRAINT engagement_invoices_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
ALTER TABLE ONLY engagement_invoices
    ADD CONSTRAINT engagement_invoices_period_id_fkey FOREIGN KEY (period_id) REFERENCES engagement_periods(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_notices
    ADD CONSTRAINT engagement_notices_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES engagements(id) ON DELETE CASCADE;
ALTER TABLE ONLY engagement_notices
    ADD CONSTRAINT engagement_notices_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagement_notices
    ADD CONSTRAINT engagement_notices_period_id_fkey FOREIGN KEY (period_id) REFERENCES engagement_periods(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_periods
    ADD CONSTRAINT engagement_periods_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES engagements(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagement_settings
    ADD CONSTRAINT engagement_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY engagements
    ADD CONSTRAINT engagements_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY engagements
    ADD CONSTRAINT engagements_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagements
    ADD CONSTRAINT engagements_participant_contact_id_fkey FOREIGN KEY (participant_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagements
    ADD CONSTRAINT engagements_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY engagements
    ADD CONSTRAINT engagements_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY expense_categories
    ADD CONSTRAINT expense_categories_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY expense_lines
    ADD CONSTRAINT expense_lines_category_id_fkey FOREIGN KEY (category_id) REFERENCES expense_categories(id);
ALTER TABLE ONLY expense_lines
    ADD CONSTRAINT expense_lines_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;

ALTER TABLE ONLY expense_receipts
    ADD CONSTRAINT expense_receipts_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE;
ALTER TABLE ONLY expense_receipts
    ADD CONSTRAINT expense_receipts_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY expense_receipts
    ADD CONSTRAINT expense_receipts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES expense_categories(id);
ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY expenses
    ADD CONSTRAINT expenses_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY financial_events
    ADD CONSTRAINT financial_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY folder_share_links
    ADD CONSTRAINT folder_share_links_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES document_folders(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_share_links
    ADD CONSTRAINT folder_share_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY folder_shares
    ADD CONSTRAINT folder_shares_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_shares
    ADD CONSTRAINT folder_shares_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_shares
    ADD CONSTRAINT folder_shares_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES document_folders(id) ON DELETE CASCADE;
ALTER TABLE ONLY folder_shares
    ADD CONSTRAINT folder_shares_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY folder_shares
    ADD CONSTRAINT folder_shares_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY heidi_confirmations
    ADD CONSTRAINT heidi_confirmations_workspace_id_user_id_conversation_id_fkey FOREIGN KEY (workspace_id, user_id, conversation_id) REFERENCES heidi_conversations(workspace_id, user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY heidi_conversations
    ADD CONSTRAINT heidi_conversations_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY heidi_conversations
    ADD CONSTRAINT heidi_conversations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY heidi_memory
    ADD CONSTRAINT heidi_memory_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY heidi_messages
    ADD CONSTRAINT heidi_messages_workspace_id_user_id_conversation_id_fkey FOREIGN KEY (workspace_id, user_id, conversation_id) REFERENCES heidi_conversations(workspace_id, user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY heidi_usage
    ADD CONSTRAINT heidi_usage_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY import_batches
    ADD CONSTRAINT import_batches_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL;
ALTER TABLE ONLY import_batches
    ADD CONSTRAINT import_batches_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE ONLY import_batches
    ADD CONSTRAINT import_batches_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY import_files
    ADD CONSTRAINT import_files_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE;
ALTER TABLE ONLY import_files
    ADD CONSTRAINT import_files_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY import_records
    ADD CONSTRAINT import_records_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE;
ALTER TABLE ONLY import_records
    ADD CONSTRAINT import_records_file_id_fkey FOREIGN KEY (file_id) REFERENCES import_files(id) ON DELETE CASCADE;
ALTER TABLE ONLY import_records
    ADD CONSTRAINT import_records_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY instalment_plan_items
    ADD CONSTRAINT instalment_plan_items_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY instalment_plan_items
    ADD CONSTRAINT instalment_plan_items_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES instalment_plans(id) ON DELETE CASCADE;

ALTER TABLE ONLY instalment_plans
    ADD CONSTRAINT instalment_plans_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY instalment_plans
    ADD CONSTRAINT instalment_plans_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY instalment_plans
    ADD CONSTRAINT instalment_plans_source_invoice_id_fkey FOREIGN KEY (source_invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY instalment_plans
    ADD CONSTRAINT instalment_plans_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_counters
    ADD CONSTRAINT invoice_counters_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_deliveries
    ADD CONSTRAINT invoice_deliveries_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
ALTER TABLE ONLY invoice_deliveries
    ADD CONSTRAINT invoice_deliveries_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE ONLY invoice_instalments
    ADD CONSTRAINT invoice_instalments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_lines
    ADD CONSTRAINT invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_payment_requests
    ADD CONSTRAINT invoice_payment_requests_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_payments
    ADD CONSTRAINT invoice_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY invoice_payments
    ADD CONSTRAINT invoice_payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_prepayments
    ADD CONSTRAINT invoice_prepayments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
ALTER TABLE ONLY invoice_prepayments
    ADD CONSTRAINT invoice_prepayments_prepayment_id_fkey FOREIGN KEY (prepayment_id) REFERENCES invoices(id);

ALTER TABLE ONLY invoice_refunds
    ADD CONSTRAINT invoice_refunds_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY invoice_refunds
    ADD CONSTRAINT invoice_refunds_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_settings
    ADD CONSTRAINT invoice_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_xml_exports
    ADD CONSTRAINT invoice_xml_exports_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;

ALTER TABLE ONLY invoice_xml_retention
    ADD CONSTRAINT invoice_xml_retention_invoice_id_format_fkey FOREIGN KEY (invoice_id, format) REFERENCES invoice_xml_exports(invoice_id, format) ON DELETE CASCADE;

ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_credited_invoice_id_fkey FOREIGN KEY (credited_invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_deducted_on_invoice_id_fkey FOREIGN KEY (deducted_on_invoice_id) REFERENCES invoices(id);
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_participant_contact_id_fkey FOREIGN KEY (participant_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES instalment_plans(id);
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_source_document_id_fkey FOREIGN KEY (source_document_id) REFERENCES documents(id);
ALTER TABLE ONLY invoices
    ADD CONSTRAINT invoices_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY ledger_settings
    ADD CONSTRAINT ledger_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY ledger_settings
    ADD CONSTRAINT ledger_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY limit_plans
    ADD CONSTRAINT limit_plans_limit_key_fkey FOREIGN KEY (limit_key) REFERENCES limits(key) ON DELETE CASCADE;
ALTER TABLE ONLY limit_plans
    ADD CONSTRAINT limit_plans_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES offer_versions(id);

ALTER TABLE ONLY limit_workspaces
    ADD CONSTRAINT limit_workspaces_limit_key_fkey FOREIGN KEY (limit_key) REFERENCES limits(key) ON DELETE CASCADE;
ALTER TABLE ONLY limit_workspaces
    ADD CONSTRAINT limit_workspaces_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES offer_versions(id);
ALTER TABLE ONLY limit_workspaces
    ADD CONSTRAINT limit_workspaces_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY login_links
    ADD CONSTRAINT login_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY login_links
    ADD CONSTRAINT login_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY member_signatures
    ADD CONSTRAINT member_signatures_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY name_suggestion_uses
    ADD CONSTRAINT name_suggestion_uses_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY notifications
    ADD CONSTRAINT notifications_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY passkey_challenges
    ADD CONSTRAINT passkey_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY passkeys
    ADD CONSTRAINT passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY payment_confirmations
    ADD CONSTRAINT payment_confirmations_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
ALTER TABLE ONLY payment_confirmations
    ADD CONSTRAINT payment_confirmations_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES invoice_payments(id) ON DELETE CASCADE;
ALTER TABLE ONLY payment_confirmations
    ADD CONSTRAINT payment_confirmations_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY payment_confirmations
    ADD CONSTRAINT payment_confirmations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY payroll_booking_items
    ADD CONSTRAINT payroll_booking_items_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES payroll_bookings(id) ON DELETE CASCADE;
ALTER TABLE ONLY payroll_booking_items
    ADD CONSTRAINT payroll_booking_items_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES payroll_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY payroll_bookings
    ADD CONSTRAINT payroll_bookings_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY payroll_bookings
    ADD CONSTRAINT payroll_bookings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY payroll_components
    ADD CONSTRAINT payroll_components_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES payroll_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_superseded_by_fkey FOREIGN KEY (superseded_by) REFERENCES payroll_entries(id) ON DELETE CASCADE;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_supersedes_id_fkey FOREIGN KEY (supersedes_id) REFERENCES payroll_entries(id) ON DELETE CASCADE;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY payroll_entries
    ADD CONSTRAINT payroll_entries_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY portal_avatars
    ADD CONSTRAINT portal_avatars_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_avatars
    ADD CONSTRAINT portal_avatars_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY portal_preview_links
    ADD CONSTRAINT portal_preview_links_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_preview_links
    ADD CONSTRAINT portal_preview_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_preview_links
    ADD CONSTRAINT portal_preview_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY portal_sessions
    ADD CONSTRAINT portal_sessions_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_sessions
    ADD CONSTRAINT portal_sessions_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES client_contacts(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_sessions
    ADD CONSTRAINT portal_sessions_preview_by_fkey FOREIGN KEY (preview_by) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY portal_sessions
    ADD CONSTRAINT portal_sessions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY portal_slugs
    ADD CONSTRAINT portal_slugs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY product_feedback
    ADD CONSTRAINT product_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE ONLY product_feedback
    ADD CONSTRAINT product_feedback_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY product_feedback_files
    ADD CONSTRAINT product_feedback_files_feedback_id_fkey FOREIGN KEY (feedback_id) REFERENCES product_feedback(id) ON DELETE CASCADE;

ALTER TABLE ONLY products
    ADD CONSTRAINT products_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY quote_contracts
    ADD CONSTRAINT quote_contracts_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY quote_contracts
    ADD CONSTRAINT quote_contracts_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE;
ALTER TABLE ONLY quote_contracts
    ADD CONSTRAINT quote_contracts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY quote_counters
    ADD CONSTRAINT quote_counters_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY quote_revisions
    ADD CONSTRAINT quote_revisions_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE;
ALTER TABLE ONLY quote_revisions
    ADD CONSTRAINT quote_revisions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY quotes
    ADD CONSTRAINT quotes_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY quotes
    ADD CONSTRAINT quotes_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE ONLY quotes
    ADD CONSTRAINT quotes_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY reminder_log
    ADD CONSTRAINT reminder_log_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_availability
    ADD CONSTRAINT scheduling_availability_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES scheduling_hosts(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_availability_overrides
    ADD CONSTRAINT scheduling_availability_overrides_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES scheduling_hosts(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_booking_links
    ADD CONSTRAINT scheduling_booking_links_event_type_id_fkey FOREIGN KEY (event_type_id) REFERENCES scheduling_event_types(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_booking_links
    ADD CONSTRAINT scheduling_booking_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_booking_links
    ADD CONSTRAINT scheduling_booking_links_workspace_id_host_user_id_fkey FOREIGN KEY (workspace_id, host_user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_event_types
    ADD CONSTRAINT scheduling_event_types_product_id_fkey FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY scheduling_event_types
    ADD CONSTRAINT scheduling_event_types_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_events
    ADD CONSTRAINT scheduling_events_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY scheduling_events
    ADD CONSTRAINT scheduling_events_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES engagements(id);
ALTER TABLE ONLY scheduling_events
    ADD CONSTRAINT scheduling_events_event_type_id_fkey FOREIGN KEY (event_type_id) REFERENCES scheduling_event_types(id) ON DELETE SET NULL;
ALTER TABLE ONLY scheduling_events
    ADD CONSTRAINT scheduling_events_participant_contact_id_fkey FOREIGN KEY (participant_contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL;
ALTER TABLE ONLY scheduling_events
    ADD CONSTRAINT scheduling_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_holidays
    ADD CONSTRAINT scheduling_holidays_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_hosts
    ADD CONSTRAINT scheduling_hosts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_hosts
    ADD CONSTRAINT scheduling_hosts_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_occurrence_entries
    ADD CONSTRAINT scheduling_occurrence_entries_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES engagement_entries(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_occurrence_entries
    ADD CONSTRAINT scheduling_occurrence_entries_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES scheduling_occurrences(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_occurrences
    ADD CONSTRAINT scheduling_occurrences_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY scheduling_occurrences
    ADD CONSTRAINT scheduling_occurrences_engagement_id_fkey FOREIGN KEY (engagement_id) REFERENCES engagements(id);
ALTER TABLE ONLY scheduling_occurrences
    ADD CONSTRAINT scheduling_occurrences_event_id_fkey FOREIGN KEY (event_id) REFERENCES scheduling_events(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_occurrences
    ADD CONSTRAINT scheduling_occurrences_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;
ALTER TABLE ONLY scheduling_occurrences
    ADD CONSTRAINT scheduling_occurrences_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_reminders
    ADD CONSTRAINT scheduling_reminders_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES scheduling_occurrences(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_requests
    ADD CONSTRAINT scheduling_requests_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id);
ALTER TABLE ONLY scheduling_requests
    ADD CONSTRAINT scheduling_requests_occurrence_id_fkey FOREIGN KEY (occurrence_id) REFERENCES scheduling_occurrences(id) ON DELETE CASCADE;
ALTER TABLE ONLY scheduling_requests
    ADD CONSTRAINT scheduling_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY scheduling_settings
    ADD CONSTRAINT scheduling_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY self_billing_agreements
    ADD CONSTRAINT self_billing_agreements_client_id_fkey FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE;
ALTER TABLE ONLY self_billing_agreements
    ADD CONSTRAINT self_billing_agreements_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY signature_events
    ADD CONSTRAINT signature_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES signature_requests(id) ON DELETE CASCADE;

ALTER TABLE ONLY signature_fields
    ADD CONSTRAINT signature_fields_request_id_fkey FOREIGN KEY (request_id) REFERENCES signature_requests(id) ON DELETE CASCADE;
ALTER TABLE ONLY signature_fields
    ADD CONSTRAINT signature_fields_signer_id_fkey FOREIGN KEY (signer_id) REFERENCES signature_signers(id) ON DELETE CASCADE;

ALTER TABLE ONLY signature_requests
    ADD CONSTRAINT signature_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY signature_requests
    ADD CONSTRAINT signature_requests_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE ONLY signature_requests
    ADD CONSTRAINT signature_requests_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES document_folders(id) ON DELETE SET NULL;
ALTER TABLE ONLY signature_requests
    ADD CONSTRAINT signature_requests_signed_document_id_fkey FOREIGN KEY (signed_document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE ONLY signature_requests
    ADD CONSTRAINT signature_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY signature_signers
    ADD CONSTRAINT signature_signers_request_id_fkey FOREIGN KEY (request_id) REFERENCES signature_requests(id) ON DELETE CASCADE;

ALTER TABLE ONLY staged_uploads
    ADD CONSTRAINT staged_uploads_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY templates
    ADD CONSTRAINT templates_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE ONLY templates
    ADD CONSTRAINT templates_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY transmission_credentials
    ADD CONSTRAINT transmission_credentials_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);
ALTER TABLE ONLY transmission_credentials
    ADD CONSTRAINT transmission_credentials_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY usage_events
    ADD CONSTRAINT usage_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY user_identities
    ADD CONSTRAINT user_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY vat_return_settings
    ADD CONSTRAINT vat_return_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY vat_return_settings
    ADD CONSTRAINT vat_return_settings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_ai_consents
    ADD CONSTRAINT workspace_ai_consents_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);
ALTER TABLE ONLY workspace_ai_consents
    ADD CONSTRAINT workspace_ai_consents_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id);

ALTER TABLE ONLY workspace_audit_claims
    ADD CONSTRAINT workspace_audit_claims_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY workspace_audit_claims
    ADD CONSTRAINT workspace_audit_claims_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_audit_evidence
    ADD CONSTRAINT workspace_audit_evidence_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE;
ALTER TABLE ONLY workspace_audit_evidence
    ADD CONSTRAINT workspace_audit_evidence_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_billing
    ADD CONSTRAINT workspace_billing_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES offer_versions(id);
ALTER TABLE ONLY workspace_billing
    ADD CONSTRAINT workspace_billing_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_counters
    ADD CONSTRAINT workspace_counters_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_deletions
    ADD CONSTRAINT workspace_deletions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_domains
    ADD CONSTRAINT workspace_domains_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_invitations
    ADD CONSTRAINT workspace_invitations_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY workspace_invitations
    ADD CONSTRAINT workspace_invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY workspace_invitations
    ADD CONSTRAINT workspace_invitations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_members
    ADD CONSTRAINT workspace_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE ONLY workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_name_suggestions
    ADD CONSTRAINT workspace_name_suggestions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY workspace_stripe_accounts
    ADD CONSTRAINT workspace_stripe_accounts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY zoom_connections
    ADD CONSTRAINT zoom_connections_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;
ALTER TABLE ONLY zoom_connections
    ADD CONSTRAINT zoom_connections_workspace_id_user_id_fkey FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE;

ALTER TABLE ONLY zoom_meeting_queue
    ADD CONSTRAINT zoom_meeting_queue_workspace_id_meeting_id_fkey FOREIGN KEY (workspace_id, meeting_id) REFERENCES zoom_meetings(workspace_id, meeting_id) ON DELETE CASCADE;

ALTER TABLE ONLY zoom_meetings
    ADD CONSTRAINT zoom_meetings_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES zoom_connections(id) ON DELETE CASCADE;
ALTER TABLE ONLY zoom_meetings
    ADD CONSTRAINT zoom_meetings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE;

-- Reference data: the limits catalogue, the published offers with every plan's values, and their audit.
-- Offers are published in this transaction (limit_plans_published_now requires it).

INSERT INTO limits (key, description, kind, unit, scope, period, requires_features, allow_unlimited, position) VALUES
    ('identity_security', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 1),
    ('workspace_roles', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 2),
    ('clients_contacts', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 3),
    ('products_catalog', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 4),
    ('quotes', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 5),
    ('invoice_documents', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 6),
    ('invoice_corrections', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 7),
    ('swiss_qr', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 8),
    ('revolut_payment_link', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 9),
    ('invoice_payments', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 10),
    ('invoice_delivery', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 11),
    ('automations', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 12),
    ('invoice_reminders', '', 'access', 'boolean', 'workspace', NULL, '{automations}', true, 13),
    ('invoice_instalments', '', 'access', 'boolean', 'workspace', NULL, '{automations}', true, 14),
    ('einvoice_xml', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 15),
    ('expenses', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 16),
    ('engagement_management', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 17),
    ('engagement_automation', '', 'access', 'boolean', 'workspace', NULL, '{automations}', true, 18),
    ('document_library', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 19),
    ('document_templates', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 20),
    ('simple_signatures', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 21),
    ('recipient_document_access', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 22),
    ('ai_import', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 23),
    ('dashboard_reports', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 24),
    ('vat_returns', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 25),
    ('ledger_exports', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 26),
    ('period_closing_audit', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 27),
    ('data_export', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 28),
    ('api_access', 'Creating personal API tokens (1 on, 0 off)', 'access', 'boolean', 'workspace', NULL, '{}', true, 29),
    ('notifications', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 30),
    ('heidi', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 31),
    ('client_portal', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 32),
    ('qualified_signatures', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 33),
    ('einvoice_network_delivery', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 34),
    ('bank_sync', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 35),
    ('payroll_inventory', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 36),
    ('receivables_card_checkout', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 37),
    ('seats', '', 'resource_state', 'seat', 'workspace', NULL, '{}', true, 38),
    ('clients', 'Clients not deleted', 'resource_state', 'client', 'workspace', NULL, '{}', true, 39),
    ('products', 'Catalogue entries not deleted (archived ones too)', 'resource_state', 'catalog_item', 'workspace', NULL, '{}', true, 40),
    ('automation_actions_per_month', '', 'period_counter', 'automation_action', 'workspace', 'calendar_month_utc', '{automations}', true, 41),
    ('invoices_per_month', 'Invoices (not credit notes) created per calendar month', 'period_counter', 'issued_document', 'workspace', 'calendar_month_utc', '{}', true, 42),
    ('quotes_per_month', '', 'period_counter', 'issued_quote', 'workspace', 'calendar_month_utc', '{}', true, 43),
    ('expenses_per_month', 'Expenses created per calendar month', 'period_counter', 'expense', 'workspace', 'calendar_month_utc', '{expenses}', true, 44),
    ('invoice_drafts', '', 'resource_state', 'draft', 'workspace', NULL, '{}', true, 45),
    ('quotes_retained', '', 'resource_state', 'quote', 'workspace', NULL, '{}', true, 46),
    ('engagements', 'Engagements not cancelled and not ended', 'resource_state', 'engagement', 'workspace', NULL, '{}', true, 47),
    ('signatures_per_month', 'Signature requests sent per calendar month', 'period_counter', 'signature_envelope', 'workspace', 'calendar_month_utc', '{simple_signatures}', true, 48),
    ('storage_bytes', 'Documents and expense receipts, in bytes', 'resource_state', 'byte', 'workspace', NULL, '{}', false, 49),
    ('emails_per_month', '', 'period_counter', 'recipient_message', 'workspace', 'calendar_month_utc', '{}', false, 50),
    ('ai_tokens_per_month', 'Model tokens Heidi uses per calendar month', 'period_counter', 'token', 'workspace', 'calendar_month_utc', '{ai_import}', false, 51),
    ('ai_cost_usd_micros', '', 'cost_budget', 'USD_micro', 'workspace', 'calendar_month_utc', '{}', false, 52),
    ('ai_automation_tokens_per_month', 'Model tokens AI import and automatic document filing use per calendar month', 'period_counter', 'token', 'workspace', 'calendar_month_utc', '{ai_import}', false, 53),
    ('ai_automation_cost_usd_micros', 'The internal model cost guard of AI import and automatic filing, in micro-USD', 'cost_budget', 'USD_micro', 'workspace', 'calendar_month_utc', '{}', false, 54),
    ('max_upload_bytes', '', 'technical_guard', 'byte', 'file', NULL, '{}', true, 55),
    ('max_ai_attachment_bytes', '', 'technical_guard', 'byte', 'file', NULL, '{}', true, 56),
    ('max_signature_signers', '', 'technical_guard', 'signer', 'signature_envelope', NULL, '{}', true, 57),
    ('ai_concurrency', '', 'technical_guard', 'call', 'workspace_pool', NULL, '{}', true, 58),
    ('ai_import_call_max_usd_micros', '', 'technical_guard', 'USD_micro', 'provider_call', NULL, '{}', true, 59),
    ('ai_heidi_operation_max_usd_micros', '', 'technical_guard', 'USD_micro', 'operation', NULL, '{}', true, 60),
    ('ai_input_tokens_max', '', 'technical_guard', 'input_token', 'provider_call', NULL, '{}', true, 61),
    ('max_self_service_seats', '', 'technical_guard', 'seat', 'workspace', NULL, '{}', true, 62),
    ('max_email_attachment_bytes', '', 'technical_guard', 'byte', 'message_recipient', NULL, '{}', true, 63),
    ('ai_import_file_max_usd_micros', '', 'technical_guard', 'USD_micro', 'import_file', NULL, '{}', true, 64),
    ('ai_import_batch_max_usd_micros', '', 'technical_guard', 'USD_micro', 'import_batch', NULL, '{}', true, 65),
    ('api_write_requests_per_minute', '', 'technical_guard', 'request', 'workspace', 'rolling_minute', '{}', true, 66),
    ('api_read_requests_per_minute', '', 'technical_guard', 'request', 'workspace', 'rolling_minute', '{}', true, 67),
    ('employees', '', 'access', 'boolean', 'workspace', NULL, '{}', true, 68),
    ('custom_portal_domain', 'The client portal on the workspace''s own domain', 'access', 'boolean', 'workspace', NULL, '{client_portal}', true, 69),
    ('document_approvals', 'Approval by team members before a document is issued', 'access', 'boolean', 'workspace', NULL, '{}', true, 70),
    ('scheduling', 'Sessions with clients, calendar sync and booking in the client portal', 'access', 'boolean', 'workspace', NULL, '{}', true, 71),
    ('scheduled_events_per_month', 'Sessions and series scheduled, and client bookings, this month', 'period_counter', 'scheduled_event', 'workspace', 'calendar_month_utc', '{scheduling}', true, 72),
    ('remove_branding', 'No "Sent with Helvetly" on client email and PDFs', 'access', 'boolean', 'workspace', NULL, '{}', true, 73),
    ('calendar_sync', 'Google and Microsoft calendar sync', 'access', 'boolean', 'workspace', NULL, '{scheduling}', true, 74),
    ('workspace_audit', 'AI audit of workspace records and document originals', 'access', 'boolean', 'workspace', NULL, '{}', true, 75),
    ('workspace_audits_per_month', 'AI audit runs started per UTC calendar month', 'period_counter', 'audit_run', 'workspace', 'calendar_month_utc', '{workspace_audit}', true, 76);

INSERT INTO offer_versions (id, schema_version, checksum, document, published_at) VALUES
    ('helvetly-v1', 1, '1a723d6233607cd07a61e993098bcbde3ece48878f66024a64d3af36f167a2ea', '{"trial": {"days": 14, "seats": 2, "overrides": {}, "access_plan": "pro"}, "billing": {"plans": {"pro": {"year_minor": 47100, "month_minor": 4900, "included_people": 2, "extra_person_year_minor": 14400, "extra_person_month_minor": 1500}, "basic": {"year_minor": 18300, "month_minor": 1900, "included_people": 1, "extra_person_year_minor": 9600, "extra_person_month_minor": 1000}, "business": {"year_minor": 143100, "month_minor": 14900, "included_people": 5, "extra_person_year_minor": 19200, "extra_person_month_minor": 2000}}, "currencies": ["CHF", "EUR", "USD"]}, "records": [{"key": "identity_security", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "workspace_roles", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "clients_contacts", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "products_catalog", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "quotes", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_documents", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_corrections", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "swiss_qr", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "revolut_payment_link", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_payments", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_delivery", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "automations", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_reminders", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "invoice_instalments", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "einvoice_xml", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "expenses", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "engagement_management", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "engagement_automation", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "document_library", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "document_templates", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "simple_signatures", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "recipient_document_access", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "ai_import", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "dashboard_reports", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "vat_returns", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "ledger_exports", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "period_closing_audit", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "data_export", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "api_access", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "notifications", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "heidi", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "client_portal", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "qualified_signatures", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "einvoice_network_delivery", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "bank_sync", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "payroll_inventory", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "receivables_card_checkout", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "seats", "type": "resource_state", "unit": "seat", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 1}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 1}, "business": {"state": "limited", "value": 1}}, "per_additional_paid_seat": {"pro": 1, "free": 1, "basic": 1, "business": 1}}, {"key": "clients", "type": "resource_state", "unit": "client", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 5}, "basic": {"state": "limited", "value": 30}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "products", "type": "resource_state", "unit": "catalog_item", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 250}, "free": {"state": "limited", "value": 10}, "basic": {"state": "limited", "value": 25}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "automation_actions_per_month", "type": "period_counter", "unit": "automation_action", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 1500}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 6000}}, "requires_features": ["automations"], "per_additional_paid_seat": {"pro": 1500, "free": 0, "basic": 0, "business": 6000}}, {"key": "invoices_per_month", "type": "period_counter", "unit": "issued_document", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 15}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 100, "free": 3, "basic": 15, "business": 0}}, {"key": "quotes_per_month", "type": "period_counter", "unit": "issued_quote", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 5}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 100, "free": 3, "basic": 5, "business": 0}}, {"key": "expenses_per_month", "type": "period_counter", "unit": "expense", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 10}, "business": {"state": "unlimited"}}, "requires_features": ["expenses"], "per_additional_paid_seat": {"pro": 300, "free": 1, "basic": 10, "business": 0}}, {"key": "invoice_drafts", "type": "resource_state", "unit": "draft", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 1000}, "free": {"state": "limited", "value": 50}, "basic": {"state": "limited", "value": 100}, "business": {"state": "limited", "value": 5000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "quotes_retained", "type": "resource_state", "unit": "quote", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 5000}, "free": {"state": "limited", "value": 100}, "basic": {"state": "limited", "value": 500}, "business": {"state": "limited", "value": 25000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "engagements", "type": "resource_state", "unit": "engagement", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 20}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 3}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "signatures_per_month", "type": "period_counter", "unit": "signature_envelope", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 50}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "unlimited"}}, "requires_features": ["simple_signatures"], "per_additional_paid_seat": {"pro": 50, "free": 0, "basic": 0, "business": 0}}, {"key": "storage_bytes", "type": "resource_state", "unit": "byte", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 5000000000}, "free": {"state": "limited", "value": 100000000}, "basic": {"state": "limited", "value": 500000000}, "business": {"state": "limited", "value": 20000000000}}, "per_additional_paid_seat": {"pro": 5000000000, "free": 100000000, "basic": 500000000, "business": 20000000000}}, {"key": "emails_per_month", "type": "period_counter", "unit": "recipient_message", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 500}, "free": {"state": "limited", "value": 20}, "basic": {"state": "limited", "value": 100}, "business": {"state": "limited", "value": 2000}}, "per_additional_paid_seat": {"pro": 500, "free": 20, "basic": 100, "business": 2000}}, {"key": "ai_tokens_per_month", "type": "period_counter", "unit": "token", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 20000000}}, "requires_features": ["ai_import"], "per_additional_paid_seat": {"pro": 5000000, "free": 0, "basic": 0, "business": 20000000}}, {"key": "ai_cost_usd_micros", "type": "cost_budget", "unit": "USD_micro", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 3000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 12000000}}, "per_additional_paid_seat": {"pro": 3000000, "free": 0, "basic": 0, "business": 12000000}}, {"key": "ai_automation_tokens_per_month", "type": "period_counter", "unit": "token", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 20000000}}, "requires_features": ["ai_import"], "per_additional_paid_seat": {"pro": 5000000, "free": 0, "basic": 0, "business": 20000000}}, {"key": "ai_automation_cost_usd_micros", "type": "cost_budget", "unit": "USD_micro", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 3000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 12000000}}, "per_additional_paid_seat": {"pro": 3000000, "free": 0, "basic": 0, "business": 12000000}}, {"key": "max_upload_bytes", "type": "technical_guard", "unit": "byte", "scope": "file", "period": null, "values": {"pro": {"state": "limited", "value": 26214400}, "free": {"state": "limited", "value": 26214400}, "basic": {"state": "limited", "value": 26214400}, "business": {"state": "limited", "value": 26214400}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_ai_attachment_bytes", "type": "technical_guard", "unit": "byte", "scope": "file", "period": null, "values": {"pro": {"state": "limited", "value": 8388608}, "free": {"state": "limited", "value": 8388608}, "basic": {"state": "limited", "value": 8388608}, "business": {"state": "limited", "value": 8388608}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_signature_signers", "type": "technical_guard", "unit": "signer", "scope": "signature_envelope", "period": null, "values": {"pro": {"state": "limited", "value": 10}, "free": {"state": "limited", "value": 10}, "basic": {"state": "limited", "value": 10}, "business": {"state": "limited", "value": 10}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_concurrency", "type": "technical_guard", "unit": "call", "scope": "workspace_pool", "period": null, "values": {"pro": {"state": "limited", "value": 1}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 1}, "business": {"state": "limited", "value": 1}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_call_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "provider_call", "period": null, "values": {"pro": {"state": "limited", "value": 50000}, "free": {"state": "limited", "value": 50000}, "basic": {"state": "limited", "value": 50000}, "business": {"state": "limited", "value": 50000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_heidi_operation_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "operation", "period": null, "values": {"pro": {"state": "limited", "value": 250000}, "free": {"state": "limited", "value": 250000}, "basic": {"state": "limited", "value": 250000}, "business": {"state": "limited", "value": 250000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_input_tokens_max", "type": "technical_guard", "unit": "input_token", "scope": "provider_call", "period": null, "values": {"pro": {"state": "limited", "value": 100000}, "free": {"state": "limited", "value": 100000}, "basic": {"state": "limited", "value": 100000}, "business": {"state": "limited", "value": 100000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_self_service_seats", "type": "technical_guard", "unit": "seat", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 25}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 5}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_email_attachment_bytes", "type": "technical_guard", "unit": "byte", "scope": "message_recipient", "period": null, "values": {"pro": {"state": "limited", "value": 10485760}, "free": {"state": "limited", "value": 10485760}, "basic": {"state": "limited", "value": 10485760}, "business": {"state": "limited", "value": 10485760}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_file_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "import_file", "period": null, "values": {"pro": {"state": "limited", "value": 250000}, "free": {"state": "limited", "value": 250000}, "basic": {"state": "limited", "value": 250000}, "business": {"state": "limited", "value": 250000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_batch_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "import_batch", "period": null, "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 5000000}, "basic": {"state": "limited", "value": 5000000}, "business": {"state": "limited", "value": 5000000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "api_write_requests_per_minute", "type": "technical_guard", "unit": "request", "scope": "workspace", "period": "rolling_minute", "values": {"pro": {"state": "limited", "value": 60}, "free": {"state": "limited", "value": 60}, "basic": {"state": "limited", "value": 60}, "business": {"state": "limited", "value": 60}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "api_read_requests_per_minute", "type": "technical_guard", "unit": "request", "scope": "workspace", "period": "rolling_minute", "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 300}, "basic": {"state": "limited", "value": 300}, "business": {"state": "limited", "value": 300}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "employees", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "custom_portal_domain", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["client_portal"]}, {"key": "document_approvals", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": []}, {"key": "scheduling", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}, "requires_features": []}, {"key": "scheduled_events_per_month", "type": "period_counter", "unit": "scheduled_event", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 10}, "business": {"state": "unlimited"}}, "requires_features": ["scheduling"], "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "remove_branding", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "calendar_sync", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}, "requires_features": ["scheduling"]}], "offer_id": "helvetly-v1", "usage_policy": {"pooled_by_paid_seat_keys": ["invoices_per_month", "quotes_per_month", "expenses_per_month", "signatures_per_month", "storage_bytes", "emails_per_month", "ai_cost_usd_micros", "automation_actions_per_month", "ai_tokens_per_month", "ai_automation_tokens_per_month", "ai_automation_cost_usd_micros"]}, "public_pricing": {"comparison_rows": [{"key": "invoicing", "label_en": "Invoices and quotes", "limit_keys": ["invoices_per_month", "quotes_per_month"], "feature_keys": ["invoice_documents", "quotes"]}, {"key": "swiss_qr", "label_en": "Swiss QR bills", "limit_keys": [], "feature_keys": ["swiss_qr"]}, {"key": "revolut", "note_en": "revolut.me link and QR; the payer enters the displayed amount and reference. No bank sync or automatic payment confirmation.", "label_en": "Revolut payment link", "limit_keys": [], "feature_keys": ["revolut_payment_link"]}, {"key": "engagements", "note_en": "Manual engagement management in every plan; scheduled workflows require Pro or Business.", "label_en": "Engagements and retainers", "limit_keys": ["engagements"], "feature_keys": ["engagement_management"]}, {"key": "scheduling", "label_en": "Scheduling, booking links and calendar sync", "limit_keys": ["scheduled_events_per_month"], "feature_keys": ["scheduling"]}, {"key": "automations", "label_en": "Automations and payment reminders", "limit_keys": ["automation_actions_per_month"], "feature_keys": ["automations"]}, {"key": "heidi", "label_en": "Heidi AI assistant", "limit_keys": ["ai_tokens_per_month"], "feature_keys": ["heidi"]}, {"key": "client_portal", "label_en": "Client portal", "limit_keys": [], "feature_keys": ["client_portal"]}, {"key": "expenses", "label_en": "Expenses and receipts", "limit_keys": ["expenses_per_month"], "feature_keys": ["expenses"]}, {"key": "ai_import", "label_en": "AI import of receipts, invoices and documents", "limit_keys": ["ai_automation_tokens_per_month"], "feature_keys": ["ai_import"]}, {"key": "documents_signatures", "label_en": "Document templates and simple signatures", "limit_keys": ["signatures_per_month"], "feature_keys": ["document_templates", "simple_signatures"]}, {"key": "corrections_vat", "label_en": "Invoice corrections and VAT returns", "limit_keys": [], "feature_keys": ["invoice_corrections", "vat_returns"]}, {"key": "einvoice_xml", "note_en": "Supported file formats only; no network delivery.", "label_en": "E-invoice XML export", "limit_keys": [], "feature_keys": ["einvoice_xml"]}, {"key": "ledger_exports", "note_en": "Accounting reports and supported exports, including client and product CSV exports. Individual invoice PDFs remain available in Basic; e-invoice XML requires Business.", "label_en": "Ledger and data exports", "limit_keys": [], "feature_keys": ["ledger_exports", "data_export"]}, {"key": "employees", "note_en": "Staff records, employee documents and a payroll register you fill in or import. No payroll calculation, payslips or filings.", "label_en": "Employees and payroll register", "limit_keys": [], "feature_keys": ["employees"]}, {"key": "remove_branding", "label_en": "No “Sent with Helvetly” on email and PDFs", "limit_keys": [], "feature_keys": ["remove_branding"]}, {"key": "api_access", "label_en": "API tokens and MCP", "limit_keys": [], "feature_keys": ["api_access"]}], "internal_only_keys": ["identity_security", "workspace_roles", "period_closing_audit", "notifications", "ai_cost_usd_micros", "ai_automation_cost_usd_micros"], "usage_details_keys": ["clients", "products", "invoices_per_month", "quotes_per_month", "expenses_per_month", "signatures_per_month", "storage_bytes", "emails_per_month", "ai_tokens_per_month", "automation_actions_per_month", "engagements", "scheduled_events_per_month"]}, "schema_version": 1}', now()),
    ('helvetly-v2', 1, '4bc082124a8205eb326fab61cc0d633822c4a2b19ab0945c3ef472841986def6', '{"trial": {"days": 14, "seats": 2, "overrides": {}, "access_plan": "pro"}, "billing": {"plans": {"pro": {"year_minor": 47100, "month_minor": 4900, "included_people": 2, "extra_person_year_minor": 14400, "extra_person_month_minor": 1500}, "basic": {"year_minor": 18300, "month_minor": 1900, "included_people": 1, "extra_person_year_minor": 9600, "extra_person_month_minor": 1000}, "business": {"year_minor": 95100, "month_minor": 9900, "included_people": 5, "extra_person_year_minor": 19200, "extra_person_month_minor": 2000}}, "ai_packs": {"heidi": [{"id": "small", "tokens": 5000000, "amount_minor": 900, "cost_usd_micros": 3000000}, {"id": "medium", "tokens": 15000000, "amount_minor": 2400, "cost_usd_micros": 9000000}, {"id": "large", "tokens": 40000000, "amount_minor": 5900, "cost_usd_micros": 24000000}], "automation": [{"id": "small", "tokens": 5000000, "amount_minor": 900, "cost_usd_micros": 3000000}, {"id": "medium", "tokens": 15000000, "amount_minor": 2400, "cost_usd_micros": 9000000}, {"id": "large", "tokens": 40000000, "amount_minor": 5900, "cost_usd_micros": 24000000}]}, "currencies": ["CHF", "EUR", "USD"]}, "records": [{"key": "identity_security", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "workspace_roles", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "clients_contacts", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "products_catalog", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "quotes", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_documents", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_corrections", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "swiss_qr", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "revolut_payment_link", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_payments", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_delivery", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "automations", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "invoice_reminders", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "invoice_instalments", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "einvoice_xml", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "expenses", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "engagement_management", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "engagement_automation", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["automations"]}, {"key": "document_library", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "document_templates", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "simple_signatures", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "recipient_document_access", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "ai_import", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "dashboard_reports", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "vat_returns", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "ledger_exports", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "period_closing_audit", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "data_export", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "api_access", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "notifications", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}}, {"key": "heidi", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "client_portal", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "qualified_signatures", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "einvoice_network_delivery", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "bank_sync", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "payroll_inventory", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "receivables_card_checkout", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "disabled"}}}, {"key": "seats", "type": "resource_state", "unit": "seat", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 1}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 1}, "business": {"state": "limited", "value": 1}}, "per_additional_paid_seat": {"pro": 1, "free": 1, "basic": 1, "business": 1}}, {"key": "clients", "type": "resource_state", "unit": "client", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 5}, "basic": {"state": "limited", "value": 30}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "products", "type": "resource_state", "unit": "catalog_item", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 250}, "free": {"state": "limited", "value": 10}, "basic": {"state": "limited", "value": 25}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "automation_actions_per_month", "type": "period_counter", "unit": "automation_action", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 1500}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 6000}}, "requires_features": ["automations"], "per_additional_paid_seat": {"pro": 1500, "free": 0, "basic": 0, "business": 6000}}, {"key": "invoices_per_month", "type": "period_counter", "unit": "issued_document", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 15}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 100, "free": 3, "basic": 15, "business": 0}}, {"key": "quotes_per_month", "type": "period_counter", "unit": "issued_quote", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 5}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 100, "free": 3, "basic": 5, "business": 0}}, {"key": "expenses_per_month", "type": "period_counter", "unit": "expense", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 10}, "business": {"state": "unlimited"}}, "requires_features": ["expenses"], "per_additional_paid_seat": {"pro": 300, "free": 1, "basic": 10, "business": 0}}, {"key": "invoice_drafts", "type": "resource_state", "unit": "draft", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 1000}, "free": {"state": "limited", "value": 50}, "basic": {"state": "limited", "value": 100}, "business": {"state": "limited", "value": 5000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "quotes_retained", "type": "resource_state", "unit": "quote", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 5000}, "free": {"state": "limited", "value": 100}, "basic": {"state": "limited", "value": 500}, "business": {"state": "limited", "value": 25000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "engagements", "type": "resource_state", "unit": "engagement", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 20}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 3}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "signatures_per_month", "type": "period_counter", "unit": "signature_envelope", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 50}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "unlimited"}}, "requires_features": ["simple_signatures"], "per_additional_paid_seat": {"pro": 50, "free": 0, "basic": 0, "business": 0}}, {"key": "storage_bytes", "type": "resource_state", "unit": "byte", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 5000000000}, "free": {"state": "limited", "value": 100000000}, "basic": {"state": "limited", "value": 500000000}, "business": {"state": "limited", "value": 20000000000}}, "per_additional_paid_seat": {"pro": 5000000000, "free": 100000000, "basic": 500000000, "business": 20000000000}}, {"key": "emails_per_month", "type": "period_counter", "unit": "recipient_message", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 500}, "free": {"state": "limited", "value": 20}, "basic": {"state": "limited", "value": 100}, "business": {"state": "limited", "value": 2000}}, "per_additional_paid_seat": {"pro": 500, "free": 20, "basic": 100, "business": 2000}}, {"key": "ai_tokens_per_month", "type": "period_counter", "unit": "token", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 20000000}}, "requires_features": ["ai_import"], "per_additional_paid_seat": {"pro": 5000000, "free": 0, "basic": 0, "business": 20000000}}, {"key": "ai_cost_usd_micros", "type": "cost_budget", "unit": "USD_micro", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 3000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 12000000}}, "per_additional_paid_seat": {"pro": 3000000, "free": 0, "basic": 0, "business": 12000000}}, {"key": "ai_automation_tokens_per_month", "type": "period_counter", "unit": "token", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 20000000}}, "requires_features": ["ai_import"], "per_additional_paid_seat": {"pro": 5000000, "free": 0, "basic": 0, "business": 20000000}}, {"key": "ai_automation_cost_usd_micros", "type": "cost_budget", "unit": "USD_micro", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 3000000}, "free": {"state": "limited", "value": 0}, "basic": {"state": "limited", "value": 0}, "business": {"state": "limited", "value": 12000000}}, "per_additional_paid_seat": {"pro": 3000000, "free": 0, "basic": 0, "business": 12000000}}, {"key": "max_upload_bytes", "type": "technical_guard", "unit": "byte", "scope": "file", "period": null, "values": {"pro": {"state": "limited", "value": 26214400}, "free": {"state": "limited", "value": 26214400}, "basic": {"state": "limited", "value": 26214400}, "business": {"state": "limited", "value": 26214400}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_ai_attachment_bytes", "type": "technical_guard", "unit": "byte", "scope": "file", "period": null, "values": {"pro": {"state": "limited", "value": 8388608}, "free": {"state": "limited", "value": 8388608}, "basic": {"state": "limited", "value": 8388608}, "business": {"state": "limited", "value": 8388608}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_signature_signers", "type": "technical_guard", "unit": "signer", "scope": "signature_envelope", "period": null, "values": {"pro": {"state": "limited", "value": 10}, "free": {"state": "limited", "value": 10}, "basic": {"state": "limited", "value": 10}, "business": {"state": "limited", "value": 10}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_concurrency", "type": "technical_guard", "unit": "call", "scope": "workspace_pool", "period": null, "values": {"pro": {"state": "limited", "value": 1}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 1}, "business": {"state": "limited", "value": 1}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_call_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "provider_call", "period": null, "values": {"pro": {"state": "limited", "value": 50000}, "free": {"state": "limited", "value": 50000}, "basic": {"state": "limited", "value": 50000}, "business": {"state": "limited", "value": 50000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_heidi_operation_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "operation", "period": null, "values": {"pro": {"state": "limited", "value": 250000}, "free": {"state": "limited", "value": 250000}, "basic": {"state": "limited", "value": 250000}, "business": {"state": "limited", "value": 250000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_input_tokens_max", "type": "technical_guard", "unit": "input_token", "scope": "provider_call", "period": null, "values": {"pro": {"state": "limited", "value": 100000}, "free": {"state": "limited", "value": 100000}, "basic": {"state": "limited", "value": 100000}, "business": {"state": "limited", "value": 100000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_self_service_seats", "type": "technical_guard", "unit": "seat", "scope": "workspace", "period": null, "values": {"pro": {"state": "limited", "value": 25}, "free": {"state": "limited", "value": 1}, "basic": {"state": "limited", "value": 5}, "business": {"state": "unlimited"}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "max_email_attachment_bytes", "type": "technical_guard", "unit": "byte", "scope": "message_recipient", "period": null, "values": {"pro": {"state": "limited", "value": 10485760}, "free": {"state": "limited", "value": 10485760}, "basic": {"state": "limited", "value": 10485760}, "business": {"state": "limited", "value": 10485760}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_file_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "import_file", "period": null, "values": {"pro": {"state": "limited", "value": 250000}, "free": {"state": "limited", "value": 250000}, "basic": {"state": "limited", "value": 250000}, "business": {"state": "limited", "value": 250000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "ai_import_batch_max_usd_micros", "type": "technical_guard", "unit": "USD_micro", "scope": "import_batch", "period": null, "values": {"pro": {"state": "limited", "value": 5000000}, "free": {"state": "limited", "value": 5000000}, "basic": {"state": "limited", "value": 5000000}, "business": {"state": "limited", "value": 5000000}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "api_write_requests_per_minute", "type": "technical_guard", "unit": "request", "scope": "workspace", "period": "rolling_minute", "values": {"pro": {"state": "limited", "value": 60}, "free": {"state": "limited", "value": 60}, "basic": {"state": "limited", "value": 60}, "business": {"state": "limited", "value": 60}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "api_read_requests_per_minute", "type": "technical_guard", "unit": "request", "scope": "workspace", "period": "rolling_minute", "values": {"pro": {"state": "limited", "value": 300}, "free": {"state": "limited", "value": 300}, "basic": {"state": "limited", "value": 300}, "business": {"state": "limited", "value": 300}}, "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "employees", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "custom_portal_domain", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": ["client_portal"]}, {"key": "document_approvals", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "disabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}, "requires_features": []}, {"key": "scheduling", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "enabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}, "requires_features": []}, {"key": "scheduled_events_per_month", "type": "period_counter", "unit": "scheduled_event", "scope": "workspace", "period": "calendar_month_utc", "values": {"pro": {"state": "limited", "value": 100}, "free": {"state": "limited", "value": 3}, "basic": {"state": "limited", "value": 10}, "business": {"state": "unlimited"}}, "requires_features": ["scheduling"], "per_additional_paid_seat": {"pro": 0, "free": 0, "basic": 0, "business": 0}}, {"key": "remove_branding", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "disabled"}, "business": {"state": "enabled"}}}, {"key": "calendar_sync", "type": "access", "unit": "boolean", "scope": "workspace", "period": null, "values": {"pro": {"state": "enabled"}, "free": {"state": "disabled"}, "basic": {"state": "enabled"}, "business": {"state": "enabled"}}, "requires_features": ["scheduling"]}], "offer_id": "helvetly-v2", "usage_policy": {"pooled_by_paid_seat_keys": ["invoices_per_month", "quotes_per_month", "expenses_per_month", "signatures_per_month", "storage_bytes", "emails_per_month", "ai_cost_usd_micros", "automation_actions_per_month", "ai_tokens_per_month", "ai_automation_tokens_per_month", "ai_automation_cost_usd_micros"]}, "public_pricing": {"comparison_rows": [{"key": "invoicing", "label_en": "Invoices and quotes", "limit_keys": ["invoices_per_month", "quotes_per_month"], "feature_keys": ["invoice_documents", "quotes"]}, {"key": "swiss_qr", "label_en": "Swiss QR bills", "limit_keys": [], "feature_keys": ["swiss_qr"]}, {"key": "revolut", "note_en": "revolut.me link and QR; the payer enters the displayed amount and reference. No bank sync or automatic payment confirmation.", "label_en": "Revolut payment link", "limit_keys": [], "feature_keys": ["revolut_payment_link"]}, {"key": "engagements", "note_en": "Manual engagement management in every plan; scheduled workflows require Pro or Business.", "label_en": "Engagements and retainers", "limit_keys": ["engagements"], "feature_keys": ["engagement_management"]}, {"key": "scheduling", "label_en": "Scheduling, booking links and calendar sync", "limit_keys": ["scheduled_events_per_month"], "feature_keys": ["scheduling"]}, {"key": "automations", "label_en": "Automations and payment reminders", "limit_keys": ["automation_actions_per_month"], "feature_keys": ["automations"]}, {"key": "heidi", "label_en": "Heidi AI assistant", "limit_keys": ["ai_tokens_per_month"], "feature_keys": ["heidi"]}, {"key": "client_portal", "label_en": "Client portal", "limit_keys": [], "feature_keys": ["client_portal"]}, {"key": "expenses", "label_en": "Expenses and receipts", "limit_keys": ["expenses_per_month"], "feature_keys": ["expenses"]}, {"key": "ai_import", "label_en": "AI import of receipts, invoices and documents", "limit_keys": ["ai_automation_tokens_per_month"], "feature_keys": ["ai_import"]}, {"key": "documents_signatures", "label_en": "Document templates and simple signatures", "limit_keys": ["signatures_per_month"], "feature_keys": ["document_templates", "simple_signatures"]}, {"key": "corrections_vat", "label_en": "Invoice corrections and VAT returns", "limit_keys": [], "feature_keys": ["invoice_corrections", "vat_returns"]}, {"key": "einvoice_xml", "note_en": "Supported file formats only; no network delivery.", "label_en": "E-invoice XML export", "limit_keys": [], "feature_keys": ["einvoice_xml"]}, {"key": "ledger_exports", "note_en": "Accounting reports and supported exports, including client and product CSV exports. Individual invoice PDFs remain available in Basic; e-invoice XML requires Business.", "label_en": "Ledger and data exports", "limit_keys": [], "feature_keys": ["ledger_exports", "data_export"]}, {"key": "employees", "note_en": "Staff records, employee documents and a payroll register you fill in or import. No payroll calculation, payslips or filings.", "label_en": "Employees and payroll register", "limit_keys": [], "feature_keys": ["employees"]}, {"key": "remove_branding", "label_en": "No “Sent with Helvetly” on email and PDFs", "limit_keys": [], "feature_keys": ["remove_branding"]}, {"key": "api_access", "label_en": "API tokens and MCP", "limit_keys": [], "feature_keys": ["api_access"]}], "internal_only_keys": ["identity_security", "workspace_roles", "period_closing_audit", "notifications", "ai_cost_usd_micros", "ai_automation_cost_usd_micros"], "usage_details_keys": ["clients", "products", "invoices_per_month", "quotes_per_month", "expenses_per_month", "signatures_per_month", "storage_bytes", "emails_per_month", "ai_tokens_per_month", "automation_actions_per_month", "engagements", "scheduled_events_per_month"]}, "schema_version": 1}', now());

INSERT INTO limit_plans (limit_key, plan_id, value, offer_id, state, per_additional_paid_seat) VALUES
    ('ai_automation_cost_usd_micros', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('ai_automation_tokens_per_month', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('ai_concurrency', 'basic', 1, 'helvetly-v1', 'limited', 0),
    ('ai_cost_usd_micros', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('ai_heidi_operation_max_usd_micros', 'basic', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_import', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('ai_import_batch_max_usd_micros', 'basic', 5000000, 'helvetly-v1', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'basic', 50000, 'helvetly-v1', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'basic', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_input_tokens_max', 'basic', 100000, 'helvetly-v1', 'limited', 0),
    ('ai_tokens_per_month', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('api_access', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('api_read_requests_per_minute', 'basic', 300, 'helvetly-v1', 'limited', 0),
    ('api_write_requests_per_minute', 'basic', 60, 'helvetly-v1', 'limited', 0),
    ('automation_actions_per_month', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('automations', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('bank_sync', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('calendar_sync', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('client_portal', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('clients', 'basic', 30, 'helvetly-v1', 'limited', 0),
    ('clients_contacts', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('custom_portal_domain', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('dashboard_reports', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('data_export', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('document_approvals', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('document_library', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_templates', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_network_delivery', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_xml', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('emails_per_month', 'basic', 100, 'helvetly-v1', 'limited', 100),
    ('employees', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('engagement_automation', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('engagement_management', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagements', 'basic', 3, 'helvetly-v1', 'limited', 0),
    ('expenses', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('expenses_per_month', 'basic', 10, 'helvetly-v1', 'limited', 10),
    ('heidi', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('identity_security', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_corrections', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoice_delivery', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_documents', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_drafts', 'basic', 100, 'helvetly-v1', 'limited', 0),
    ('invoice_instalments', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoice_payments', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_reminders', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoices_per_month', 'basic', 15, 'helvetly-v1', 'limited', 15),
    ('ledger_exports', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('max_ai_attachment_bytes', 'basic', 8388608, 'helvetly-v1', 'limited', 0),
    ('max_email_attachment_bytes', 'basic', 10485760, 'helvetly-v1', 'limited', 0),
    ('max_self_service_seats', 'basic', 5, 'helvetly-v1', 'limited', 0),
    ('max_signature_signers', 'basic', 10, 'helvetly-v1', 'limited', 0),
    ('max_upload_bytes', 'basic', 26214400, 'helvetly-v1', 'limited', 0),
    ('notifications', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('payroll_inventory', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('period_closing_audit', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('products', 'basic', 25, 'helvetly-v1', 'limited', 0),
    ('products_catalog', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('qualified_signatures', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('quotes', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('quotes_per_month', 'basic', 5, 'helvetly-v1', 'limited', 5),
    ('quotes_retained', 'basic', 500, 'helvetly-v1', 'limited', 0),
    ('receivables_card_checkout', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('recipient_document_access', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('remove_branding', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('revolut_payment_link', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('scheduled_events_per_month', 'basic', 10, 'helvetly-v1', 'limited', 0),
    ('scheduling', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('seats', 'basic', 1, 'helvetly-v1', 'limited', 1),
    ('signatures_per_month', 'basic', 0, 'helvetly-v1', 'limited', 0),
    ('simple_signatures', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('storage_bytes', 'basic', 500000000, 'helvetly-v1', 'limited', 500000000),
    ('swiss_qr', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('vat_returns', 'basic', NULL, 'helvetly-v1', 'disabled', 0),
    ('workspace_roles', 'basic', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'business', 12000000, 'helvetly-v1', 'limited', 12000000),
    ('ai_automation_tokens_per_month', 'business', 20000000, 'helvetly-v1', 'limited', 20000000),
    ('ai_concurrency', 'business', 1, 'helvetly-v1', 'limited', 0),
    ('ai_cost_usd_micros', 'business', 12000000, 'helvetly-v1', 'limited', 12000000),
    ('ai_heidi_operation_max_usd_micros', 'business', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_import', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_import_batch_max_usd_micros', 'business', 5000000, 'helvetly-v1', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'business', 50000, 'helvetly-v1', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'business', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_input_tokens_max', 'business', 100000, 'helvetly-v1', 'limited', 0),
    ('ai_tokens_per_month', 'business', 20000000, 'helvetly-v1', 'limited', 20000000),
    ('api_access', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('api_read_requests_per_minute', 'business', 300, 'helvetly-v1', 'limited', 0),
    ('api_write_requests_per_minute', 'business', 60, 'helvetly-v1', 'limited', 0),
    ('automation_actions_per_month', 'business', 6000, 'helvetly-v1', 'limited', 6000),
    ('automations', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('bank_sync', 'business', NULL, 'helvetly-v1', 'disabled', 0),
    ('calendar_sync', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('client_portal', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('clients', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('clients_contacts', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('custom_portal_domain', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('dashboard_reports', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('data_export', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_approvals', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_library', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_templates', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('einvoice_network_delivery', 'business', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_xml', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('emails_per_month', 'business', 2000, 'helvetly-v1', 'limited', 2000),
    ('employees', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagement_automation', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagement_management', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagements', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('expenses', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('expenses_per_month', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('heidi', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('identity_security', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_corrections', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_delivery', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_documents', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_drafts', 'business', 5000, 'helvetly-v1', 'limited', 0),
    ('invoice_instalments', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_payments', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_reminders', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoices_per_month', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('ledger_exports', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('max_ai_attachment_bytes', 'business', 8388608, 'helvetly-v1', 'limited', 0),
    ('max_email_attachment_bytes', 'business', 10485760, 'helvetly-v1', 'limited', 0),
    ('max_self_service_seats', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('max_signature_signers', 'business', 10, 'helvetly-v1', 'limited', 0),
    ('max_upload_bytes', 'business', 26214400, 'helvetly-v1', 'limited', 0),
    ('notifications', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('payroll_inventory', 'business', NULL, 'helvetly-v1', 'disabled', 0),
    ('period_closing_audit', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('products', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('products_catalog', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('qualified_signatures', 'business', NULL, 'helvetly-v1', 'disabled', 0),
    ('quotes', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('quotes_per_month', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('quotes_retained', 'business', 25000, 'helvetly-v1', 'limited', 0),
    ('receivables_card_checkout', 'business', NULL, 'helvetly-v1', 'disabled', 0),
    ('recipient_document_access', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('remove_branding', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('revolut_payment_link', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('scheduled_events_per_month', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('scheduling', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('seats', 'business', 1, 'helvetly-v1', 'limited', 1),
    ('signatures_per_month', 'business', NULL, 'helvetly-v1', 'unlimited', 0),
    ('simple_signatures', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('storage_bytes', 'business', 20000000000, 'helvetly-v1', 'limited', 20000000000),
    ('swiss_qr', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('vat_returns', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('workspace_roles', 'business', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('ai_automation_tokens_per_month', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('ai_concurrency', 'free', 1, 'helvetly-v1', 'limited', 0),
    ('ai_cost_usd_micros', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('ai_heidi_operation_max_usd_micros', 'free', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_import', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('ai_import_batch_max_usd_micros', 'free', 5000000, 'helvetly-v1', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'free', 50000, 'helvetly-v1', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'free', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_input_tokens_max', 'free', 100000, 'helvetly-v1', 'limited', 0),
    ('ai_tokens_per_month', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('api_access', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('api_read_requests_per_minute', 'free', 300, 'helvetly-v1', 'limited', 0),
    ('api_write_requests_per_minute', 'free', 60, 'helvetly-v1', 'limited', 0),
    ('automation_actions_per_month', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('automations', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('bank_sync', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('calendar_sync', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('client_portal', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('clients', 'free', 5, 'helvetly-v1', 'limited', 0),
    ('clients_contacts', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('custom_portal_domain', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('dashboard_reports', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('data_export', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('document_approvals', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('document_library', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_templates', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_network_delivery', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_xml', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('emails_per_month', 'free', 20, 'helvetly-v1', 'limited', 20),
    ('employees', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('engagement_automation', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('engagement_management', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagements', 'free', 1, 'helvetly-v1', 'limited', 0),
    ('expenses', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('expenses_per_month', 'free', 1, 'helvetly-v1', 'limited', 1),
    ('heidi', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('identity_security', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_corrections', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoice_delivery', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_documents', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_drafts', 'free', 50, 'helvetly-v1', 'limited', 0),
    ('invoice_instalments', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoice_payments', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_reminders', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('invoices_per_month', 'free', 3, 'helvetly-v1', 'limited', 3),
    ('ledger_exports', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('max_ai_attachment_bytes', 'free', 8388608, 'helvetly-v1', 'limited', 0),
    ('max_email_attachment_bytes', 'free', 10485760, 'helvetly-v1', 'limited', 0),
    ('max_self_service_seats', 'free', 1, 'helvetly-v1', 'limited', 0),
    ('max_signature_signers', 'free', 10, 'helvetly-v1', 'limited', 0),
    ('max_upload_bytes', 'free', 26214400, 'helvetly-v1', 'limited', 0),
    ('notifications', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('payroll_inventory', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('period_closing_audit', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('products', 'free', 10, 'helvetly-v1', 'limited', 0),
    ('products_catalog', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('qualified_signatures', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('quotes', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('quotes_per_month', 'free', 3, 'helvetly-v1', 'limited', 3),
    ('quotes_retained', 'free', 100, 'helvetly-v1', 'limited', 0),
    ('receivables_card_checkout', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('recipient_document_access', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('remove_branding', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('revolut_payment_link', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('scheduled_events_per_month', 'free', 3, 'helvetly-v1', 'limited', 0),
    ('scheduling', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('seats', 'free', 1, 'helvetly-v1', 'limited', 1),
    ('signatures_per_month', 'free', 0, 'helvetly-v1', 'limited', 0),
    ('simple_signatures', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('storage_bytes', 'free', 100000000, 'helvetly-v1', 'limited', 100000000),
    ('swiss_qr', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('vat_returns', 'free', NULL, 'helvetly-v1', 'disabled', 0),
    ('workspace_roles', 'free', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'pro', 3000000, 'helvetly-v1', 'limited', 3000000),
    ('ai_automation_tokens_per_month', 'pro', 5000000, 'helvetly-v1', 'limited', 5000000),
    ('ai_concurrency', 'pro', 1, 'helvetly-v1', 'limited', 0),
    ('ai_cost_usd_micros', 'pro', 3000000, 'helvetly-v1', 'limited', 3000000),
    ('ai_heidi_operation_max_usd_micros', 'pro', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_import', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_import_batch_max_usd_micros', 'pro', 5000000, 'helvetly-v1', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'pro', 50000, 'helvetly-v1', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'pro', 250000, 'helvetly-v1', 'limited', 0),
    ('ai_input_tokens_max', 'pro', 100000, 'helvetly-v1', 'limited', 0),
    ('ai_tokens_per_month', 'pro', 5000000, 'helvetly-v1', 'limited', 5000000),
    ('api_access', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('api_read_requests_per_minute', 'pro', 300, 'helvetly-v1', 'limited', 0),
    ('api_write_requests_per_minute', 'pro', 60, 'helvetly-v1', 'limited', 0),
    ('automation_actions_per_month', 'pro', 1500, 'helvetly-v1', 'limited', 1500),
    ('automations', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('bank_sync', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('calendar_sync', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('client_portal', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('clients', 'pro', 300, 'helvetly-v1', 'limited', 0),
    ('clients_contacts', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('custom_portal_domain', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('dashboard_reports', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('data_export', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_approvals', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('document_library', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('document_templates', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('einvoice_network_delivery', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('einvoice_xml', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('emails_per_month', 'pro', 500, 'helvetly-v1', 'limited', 500),
    ('employees', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('engagement_automation', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagement_management', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('engagements', 'pro', 20, 'helvetly-v1', 'limited', 0),
    ('expenses', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('expenses_per_month', 'pro', 300, 'helvetly-v1', 'limited', 300),
    ('heidi', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('identity_security', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_corrections', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_delivery', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_documents', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_drafts', 'pro', 1000, 'helvetly-v1', 'limited', 0),
    ('invoice_instalments', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_payments', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoice_reminders', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('invoices_per_month', 'pro', 100, 'helvetly-v1', 'limited', 100),
    ('ledger_exports', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('max_ai_attachment_bytes', 'pro', 8388608, 'helvetly-v1', 'limited', 0),
    ('max_email_attachment_bytes', 'pro', 10485760, 'helvetly-v1', 'limited', 0),
    ('max_self_service_seats', 'pro', 25, 'helvetly-v1', 'limited', 0),
    ('max_signature_signers', 'pro', 10, 'helvetly-v1', 'limited', 0),
    ('max_upload_bytes', 'pro', 26214400, 'helvetly-v1', 'limited', 0),
    ('notifications', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('payroll_inventory', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('period_closing_audit', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('products', 'pro', 250, 'helvetly-v1', 'limited', 0),
    ('products_catalog', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('qualified_signatures', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('quotes', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('quotes_per_month', 'pro', 100, 'helvetly-v1', 'limited', 100),
    ('quotes_retained', 'pro', 5000, 'helvetly-v1', 'limited', 0),
    ('receivables_card_checkout', 'pro', NULL, 'helvetly-v1', 'disabled', 0),
    ('recipient_document_access', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('remove_branding', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('revolut_payment_link', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('scheduled_events_per_month', 'pro', 100, 'helvetly-v1', 'limited', 0),
    ('scheduling', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('seats', 'pro', 1, 'helvetly-v1', 'limited', 1),
    ('signatures_per_month', 'pro', 50, 'helvetly-v1', 'limited', 50),
    ('simple_signatures', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('storage_bytes', 'pro', 5000000000, 'helvetly-v1', 'limited', 5000000000),
    ('swiss_qr', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('vat_returns', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('workspace_roles', 'pro', NULL, 'helvetly-v1', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('ai_automation_tokens_per_month', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('ai_concurrency', 'basic', 1, 'helvetly-v2', 'limited', 0),
    ('ai_cost_usd_micros', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('ai_heidi_operation_max_usd_micros', 'basic', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_import', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('ai_import_batch_max_usd_micros', 'basic', 5000000, 'helvetly-v2', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'basic', 50000, 'helvetly-v2', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'basic', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_input_tokens_max', 'basic', 100000, 'helvetly-v2', 'limited', 0),
    ('ai_tokens_per_month', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('api_access', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('api_read_requests_per_minute', 'basic', 300, 'helvetly-v2', 'limited', 0),
    ('api_write_requests_per_minute', 'basic', 60, 'helvetly-v2', 'limited', 0),
    ('automation_actions_per_month', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('automations', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('bank_sync', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('calendar_sync', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('client_portal', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('clients', 'basic', 30, 'helvetly-v2', 'limited', 0),
    ('clients_contacts', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('custom_portal_domain', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('dashboard_reports', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('data_export', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('document_approvals', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('document_library', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_templates', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_network_delivery', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_xml', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('emails_per_month', 'basic', 100, 'helvetly-v2', 'limited', 100),
    ('employees', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('engagement_automation', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('engagement_management', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagements', 'basic', 3, 'helvetly-v2', 'limited', 0),
    ('expenses', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('expenses_per_month', 'basic', 10, 'helvetly-v2', 'limited', 10),
    ('heidi', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('identity_security', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_corrections', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoice_delivery', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_documents', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_drafts', 'basic', 100, 'helvetly-v2', 'limited', 0),
    ('invoice_instalments', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoice_payments', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_reminders', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoices_per_month', 'basic', 15, 'helvetly-v2', 'limited', 15),
    ('ledger_exports', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('max_ai_attachment_bytes', 'basic', 8388608, 'helvetly-v2', 'limited', 0),
    ('max_email_attachment_bytes', 'basic', 10485760, 'helvetly-v2', 'limited', 0),
    ('max_self_service_seats', 'basic', 5, 'helvetly-v2', 'limited', 0),
    ('max_signature_signers', 'basic', 10, 'helvetly-v2', 'limited', 0),
    ('max_upload_bytes', 'basic', 26214400, 'helvetly-v2', 'limited', 0),
    ('notifications', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('payroll_inventory', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('period_closing_audit', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('products', 'basic', 25, 'helvetly-v2', 'limited', 0),
    ('products_catalog', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('qualified_signatures', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('quotes', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('quotes_per_month', 'basic', 5, 'helvetly-v2', 'limited', 5),
    ('quotes_retained', 'basic', 500, 'helvetly-v2', 'limited', 0),
    ('receivables_card_checkout', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('recipient_document_access', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('remove_branding', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('revolut_payment_link', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('scheduled_events_per_month', 'basic', 10, 'helvetly-v2', 'limited', 0),
    ('scheduling', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('seats', 'basic', 1, 'helvetly-v2', 'limited', 1),
    ('signatures_per_month', 'basic', 0, 'helvetly-v2', 'limited', 0),
    ('simple_signatures', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('storage_bytes', 'basic', 500000000, 'helvetly-v2', 'limited', 500000000),
    ('swiss_qr', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('vat_returns', 'basic', NULL, 'helvetly-v2', 'disabled', 0),
    ('workspace_roles', 'basic', NULL, 'helvetly-v2', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'business', 12000000, 'helvetly-v2', 'limited', 12000000),
    ('ai_automation_tokens_per_month', 'business', 20000000, 'helvetly-v2', 'limited', 20000000),
    ('ai_concurrency', 'business', 1, 'helvetly-v2', 'limited', 0),
    ('ai_cost_usd_micros', 'business', 12000000, 'helvetly-v2', 'limited', 12000000),
    ('ai_heidi_operation_max_usd_micros', 'business', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_import', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('ai_import_batch_max_usd_micros', 'business', 5000000, 'helvetly-v2', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'business', 50000, 'helvetly-v2', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'business', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_input_tokens_max', 'business', 100000, 'helvetly-v2', 'limited', 0),
    ('ai_tokens_per_month', 'business', 20000000, 'helvetly-v2', 'limited', 20000000),
    ('api_access', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('api_read_requests_per_minute', 'business', 300, 'helvetly-v2', 'limited', 0),
    ('api_write_requests_per_minute', 'business', 60, 'helvetly-v2', 'limited', 0),
    ('automation_actions_per_month', 'business', 6000, 'helvetly-v2', 'limited', 6000),
    ('automations', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('bank_sync', 'business', NULL, 'helvetly-v2', 'disabled', 0),
    ('calendar_sync', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('client_portal', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('clients', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('clients_contacts', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('custom_portal_domain', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('dashboard_reports', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('data_export', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_approvals', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_library', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_templates', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('einvoice_network_delivery', 'business', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_xml', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('emails_per_month', 'business', 2000, 'helvetly-v2', 'limited', 2000),
    ('employees', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagement_automation', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagement_management', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagements', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('expenses', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('expenses_per_month', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('heidi', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('identity_security', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_corrections', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_delivery', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_documents', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_drafts', 'business', 5000, 'helvetly-v2', 'limited', 0),
    ('invoice_instalments', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_payments', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_reminders', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoices_per_month', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('ledger_exports', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('max_ai_attachment_bytes', 'business', 8388608, 'helvetly-v2', 'limited', 0),
    ('max_email_attachment_bytes', 'business', 10485760, 'helvetly-v2', 'limited', 0),
    ('max_self_service_seats', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('max_signature_signers', 'business', 10, 'helvetly-v2', 'limited', 0),
    ('max_upload_bytes', 'business', 26214400, 'helvetly-v2', 'limited', 0),
    ('notifications', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('payroll_inventory', 'business', NULL, 'helvetly-v2', 'disabled', 0),
    ('period_closing_audit', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('products', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('products_catalog', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('qualified_signatures', 'business', NULL, 'helvetly-v2', 'disabled', 0),
    ('quotes', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('quotes_per_month', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('quotes_retained', 'business', 25000, 'helvetly-v2', 'limited', 0),
    ('receivables_card_checkout', 'business', NULL, 'helvetly-v2', 'disabled', 0),
    ('recipient_document_access', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('remove_branding', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('revolut_payment_link', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('scheduled_events_per_month', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('scheduling', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('seats', 'business', 1, 'helvetly-v2', 'limited', 1),
    ('signatures_per_month', 'business', NULL, 'helvetly-v2', 'unlimited', 0),
    ('simple_signatures', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('storage_bytes', 'business', 20000000000, 'helvetly-v2', 'limited', 20000000000),
    ('swiss_qr', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('vat_returns', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('workspace_roles', 'business', NULL, 'helvetly-v2', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('ai_automation_tokens_per_month', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('ai_concurrency', 'free', 1, 'helvetly-v2', 'limited', 0),
    ('ai_cost_usd_micros', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('ai_heidi_operation_max_usd_micros', 'free', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_import', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('ai_import_batch_max_usd_micros', 'free', 5000000, 'helvetly-v2', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'free', 50000, 'helvetly-v2', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'free', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_input_tokens_max', 'free', 100000, 'helvetly-v2', 'limited', 0),
    ('ai_tokens_per_month', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('api_access', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('api_read_requests_per_minute', 'free', 300, 'helvetly-v2', 'limited', 0),
    ('api_write_requests_per_minute', 'free', 60, 'helvetly-v2', 'limited', 0),
    ('automation_actions_per_month', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('automations', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('bank_sync', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('calendar_sync', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('client_portal', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('clients', 'free', 5, 'helvetly-v2', 'limited', 0),
    ('clients_contacts', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('custom_portal_domain', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('dashboard_reports', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('data_export', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('document_approvals', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('document_library', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_templates', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_network_delivery', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_xml', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('emails_per_month', 'free', 20, 'helvetly-v2', 'limited', 20),
    ('employees', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('engagement_automation', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('engagement_management', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagements', 'free', 1, 'helvetly-v2', 'limited', 0),
    ('expenses', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('expenses_per_month', 'free', 1, 'helvetly-v2', 'limited', 1),
    ('heidi', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('identity_security', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_corrections', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoice_delivery', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_documents', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_drafts', 'free', 50, 'helvetly-v2', 'limited', 0),
    ('invoice_instalments', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoice_payments', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_reminders', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('invoices_per_month', 'free', 3, 'helvetly-v2', 'limited', 3),
    ('ledger_exports', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('max_ai_attachment_bytes', 'free', 8388608, 'helvetly-v2', 'limited', 0),
    ('max_email_attachment_bytes', 'free', 10485760, 'helvetly-v2', 'limited', 0),
    ('max_self_service_seats', 'free', 1, 'helvetly-v2', 'limited', 0),
    ('max_signature_signers', 'free', 10, 'helvetly-v2', 'limited', 0),
    ('max_upload_bytes', 'free', 26214400, 'helvetly-v2', 'limited', 0),
    ('notifications', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('payroll_inventory', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('period_closing_audit', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('products', 'free', 10, 'helvetly-v2', 'limited', 0),
    ('products_catalog', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('qualified_signatures', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('quotes', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('quotes_per_month', 'free', 3, 'helvetly-v2', 'limited', 3),
    ('quotes_retained', 'free', 100, 'helvetly-v2', 'limited', 0),
    ('receivables_card_checkout', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('recipient_document_access', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('remove_branding', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('revolut_payment_link', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('scheduled_events_per_month', 'free', 3, 'helvetly-v2', 'limited', 0),
    ('scheduling', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('seats', 'free', 1, 'helvetly-v2', 'limited', 1),
    ('signatures_per_month', 'free', 0, 'helvetly-v2', 'limited', 0),
    ('simple_signatures', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('storage_bytes', 'free', 100000000, 'helvetly-v2', 'limited', 100000000),
    ('swiss_qr', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('vat_returns', 'free', NULL, 'helvetly-v2', 'disabled', 0),
    ('workspace_roles', 'free', NULL, 'helvetly-v2', 'enabled', 0),
    ('ai_automation_cost_usd_micros', 'pro', 3000000, 'helvetly-v2', 'limited', 3000000),
    ('ai_automation_tokens_per_month', 'pro', 5000000, 'helvetly-v2', 'limited', 5000000),
    ('ai_concurrency', 'pro', 1, 'helvetly-v2', 'limited', 0),
    ('ai_cost_usd_micros', 'pro', 3000000, 'helvetly-v2', 'limited', 3000000),
    ('ai_heidi_operation_max_usd_micros', 'pro', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_import', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('ai_import_batch_max_usd_micros', 'pro', 5000000, 'helvetly-v2', 'limited', 0),
    ('ai_import_call_max_usd_micros', 'pro', 50000, 'helvetly-v2', 'limited', 0),
    ('ai_import_file_max_usd_micros', 'pro', 250000, 'helvetly-v2', 'limited', 0),
    ('ai_input_tokens_max', 'pro', 100000, 'helvetly-v2', 'limited', 0),
    ('ai_tokens_per_month', 'pro', 5000000, 'helvetly-v2', 'limited', 5000000),
    ('api_access', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('api_read_requests_per_minute', 'pro', 300, 'helvetly-v2', 'limited', 0),
    ('api_write_requests_per_minute', 'pro', 60, 'helvetly-v2', 'limited', 0),
    ('automation_actions_per_month', 'pro', 1500, 'helvetly-v2', 'limited', 1500),
    ('automations', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('bank_sync', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('calendar_sync', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('client_portal', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('clients', 'pro', 300, 'helvetly-v2', 'limited', 0),
    ('clients_contacts', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('custom_portal_domain', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('dashboard_reports', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('data_export', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_approvals', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('document_library', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('document_templates', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('einvoice_network_delivery', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('einvoice_xml', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('emails_per_month', 'pro', 500, 'helvetly-v2', 'limited', 500),
    ('employees', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('engagement_automation', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagement_management', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('engagements', 'pro', 20, 'helvetly-v2', 'limited', 0),
    ('expenses', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('expenses_per_month', 'pro', 300, 'helvetly-v2', 'limited', 300),
    ('heidi', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('identity_security', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_corrections', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_delivery', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_documents', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_drafts', 'pro', 1000, 'helvetly-v2', 'limited', 0),
    ('invoice_instalments', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_payments', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoice_reminders', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('invoices_per_month', 'pro', 100, 'helvetly-v2', 'limited', 100),
    ('ledger_exports', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('max_ai_attachment_bytes', 'pro', 8388608, 'helvetly-v2', 'limited', 0),
    ('max_email_attachment_bytes', 'pro', 10485760, 'helvetly-v2', 'limited', 0),
    ('max_self_service_seats', 'pro', 25, 'helvetly-v2', 'limited', 0),
    ('max_signature_signers', 'pro', 10, 'helvetly-v2', 'limited', 0),
    ('max_upload_bytes', 'pro', 26214400, 'helvetly-v2', 'limited', 0),
    ('notifications', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('payroll_inventory', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('period_closing_audit', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('products', 'pro', 250, 'helvetly-v2', 'limited', 0),
    ('products_catalog', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('qualified_signatures', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('quotes', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('quotes_per_month', 'pro', 100, 'helvetly-v2', 'limited', 100),
    ('quotes_retained', 'pro', 5000, 'helvetly-v2', 'limited', 0),
    ('receivables_card_checkout', 'pro', NULL, 'helvetly-v2', 'disabled', 0),
    ('recipient_document_access', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('remove_branding', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('revolut_payment_link', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('scheduled_events_per_month', 'pro', 100, 'helvetly-v2', 'limited', 0),
    ('scheduling', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('seats', 'pro', 1, 'helvetly-v2', 'limited', 1),
    ('signatures_per_month', 'pro', 50, 'helvetly-v2', 'limited', 50),
    ('simple_signatures', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('storage_bytes', 'pro', 5000000000, 'helvetly-v2', 'limited', 5000000000),
    ('swiss_qr', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('vat_returns', 'pro', NULL, 'helvetly-v2', 'enabled', 0),
    ('workspace_roles', 'pro', NULL, 'helvetly-v2', 'enabled', 0);

INSERT INTO offer_audit (actor, action, target, before, after, reason) VALUES
    ('migration 00007', 'offer.publish', 'helvetly-v1', NULL, '{"checksum": "8ed19dab8998a2ea8e03216351a22846e19b7e3d55262d254224bdd32286282b", "offer_id": "helvetly-v1"}', 'Offer helvetly-v1 approved by the owner on 2026-11-17'),
    ('migration 00017', 'offer.publish', 'helvetly-v1.1', NULL, '{"checksum": "734ff2cd6b10b945a2dbba56499c6e2c57b9d716a133efb882ca1c5fe9d2b3d6", "offer_id": "helvetly-v1.1"}', 'Trial with the full limits of its plan, approved by the owner'),
    ('migration 00018', 'offer.publish', 'helvetly-v1.2', NULL, '{"checksum": "7a15e8765497a7d5cb67641c1010eb3760879e01d2fee0007e2e82f8c83af28c", "offer_id": "helvetly-v1.2"}', 'AI import and filing get their own monthly AI pool, apart from Heidi''s, approved by the owner'),
    ('migration 00032', 'offer.publish', 'helvetly-v1.3', NULL, '{"checksum": "f22b1f76f927e66790b097fe864e8ffe9e35c60c09664b5c5f6fe926391fc0cd", "offer_id": "helvetly-v1.3"}', 'Business gets the client portal on its own domain, approved by the owner'),
    ('migration 00065', 'offer.reset', 'helvetly-v1', NULL, '{"checksum": "ccdbb2c996dafb353d3d6b28b33ca785e22dbf6a63ad01717c55ffab95c477c2", "offer_id": "helvetly-v1"}', 'Offers reset to helvetly-v1 (Free plan, tiered prices), approved by the owner on 2026-11-24'),
    ('migration 00067', 'offer.publish', 'helvetly-v2', '{"checksum": "ccdbb2c996dafb353d3d6b28b33ca785e22dbf6a63ad01717c55ffab95c477c2", "offer_id": "helvetly-v1"}', '{"checksum": "070ed184950760ace7879c66ed260a4098e558b09139b3d1d84d7ca9acf007fc", "offer_id": "helvetly-v2"}', 'Business starts at 99 per month or 951 per year for five people'),
    ('migration 00107', 'offer.correct_guards', 'helvetly-v1', '{"checksum": "ccdbb2c996dafb353d3d6b28b33ca785e22dbf6a63ad01717c55ffab95c477c2", "offer_id": "helvetly-v1"}', '{"checksum": "730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630", "offer_id": "helvetly-v1"}', 'Document the enforced USD 5 import batch guard and one in-flight call per workspace and pool'),
    ('migration 00107', 'offer.correct_guards', 'helvetly-v2', '{"checksum": "070ed184950760ace7879c66ed260a4098e558b09139b3d1d84d7ca9acf007fc", "offer_id": "helvetly-v2"}', '{"checksum": "26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0", "offer_id": "helvetly-v2"}', 'Document the enforced USD 5 import batch guard and one in-flight call per workspace and pool'),
    ('migration 00108', 'offer.api_from_basic', 'helvetly-v1', '{"checksum": "730667988b5f2ad44aa20871034bd75f751051454ec0bbc066332a8c4593f630", "offer_id": "helvetly-v1"}', '{"checksum": "1a723d6233607cd07a61e993098bcbde3ece48878f66024a64d3af36f167a2ea", "offer_id": "helvetly-v1"}', 'Enable new API tokens on Basic and include API tokens and MCP in the public comparison'),
    ('migration 00108', 'offer.api_from_basic', 'helvetly-v2', '{"checksum": "26eef5d12789e1b8fdc7095729a001d93b21f8e29db667911e00620525e2d2d0", "offer_id": "helvetly-v2"}', '{"checksum": "c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7", "offer_id": "helvetly-v2"}', 'Enable new API tokens on Basic and include API tokens and MCP in the public comparison'),
    ('migration 00109', 'offer.ai_packs', 'helvetly-v2', '{"checksum": "c60206a12d68604017c6c5a1dbb42b357cf4572384975d74b735fe1e801d5ef7", "offer_id": "helvetly-v2"}', '{"checksum": "4bc082124a8205eb326fab61cc0d633822c4a2b19ab0945c3ef472841986def6", "offer_id": "helvetly-v2"}', 'Sell AI token packs per pool again');

-- +goose Down
DROP TABLE account_login_challenges, account_recovery_codes, account_two_factor, admin_alerts, admin_bot_lease, ai_calls, ai_pack_checkouts, ai_token_packs, api_request_windows, api_tokens, approval_authors, approval_decisions, approval_group_members, approval_groups, approval_policies, approval_requests, billing_checkouts, billing_disputes, calendar_adopted_series, calendar_busy, calendar_connections, calendar_event_links, calendar_feeds, calendar_link_dismissals, calendar_push_queue, calendar_sources, calendar_watches, client_change_requests, client_contacts, clients, closed_periods, contract_counters, digest_days, digest_deliveries, document_filings, document_folder_stars, document_folders, document_links, document_participant_shares, document_share_links, document_shares, document_zip_exports, documents, dunning_notices, einvoice_transmissions, email_codes, email_templates, employee_documents, employee_pay_terms, employees, employment_settings, engagement_entries, engagement_entry_allocations, engagement_invoices, engagement_notices, engagement_periods, engagement_settings, engagements, expense_categories, expense_lines, expense_receipts, expenses, financial_events, folder_share_links, folder_shares, heidi_confirmations, heidi_conversations, heidi_memory, heidi_messages, heidi_usage, import_batches, import_files, import_records, instalment_plan_items, instalment_plans, invoice_counters, invoice_deliveries, invoice_instalments, invoice_lines, invoice_payment_requests, invoice_payments, invoice_prepayments, invoice_refunds, invoice_settings, invoice_xml_exports, invoice_xml_retention, invoices, ledger_settings, limit_plans, limit_workspaces, limits, login_links, member_signatures, name_suggestion_uses, notifications, object_retention, object_versions, offer_audit, offer_versions, operator_ai_usage, passkey_challenges, passkeys, payment_confirmations, payroll_booking_items, payroll_bookings, payroll_components, payroll_entries, portal_avatars, portal_preview_links, portal_sessions, portal_slugs, product_feedback, product_feedback_files, products, quote_contracts, quote_counters, quote_revisions, quotes, reminder_log, scheduling_availability, scheduling_availability_overrides, scheduling_booking_links, scheduling_event_types, scheduling_events, scheduling_holidays, scheduling_hosts, scheduling_occurrence_entries, scheduling_occurrences, scheduling_reminders, scheduling_requests, scheduling_settings, self_billing_agreements, sessions, signature_events, signature_fields, signature_requests, signature_signers, staged_uploads, stored_objects, stripe_events, templates, transmission_credentials, trial_claims, usage_events, user_identities, users, vat_return_settings, workspace_ai_consents, workspace_audit_claims, workspace_audit_evidence, workspace_billing, workspace_counters, workspace_deletions, workspace_domains, workspace_invitations, workspace_members, workspace_name_suggestions, workspace_purges, workspace_stripe_accounts, workspaces, zoom_connections, zoom_meeting_queue, zoom_meetings CASCADE;
DROP FUNCTION financial_events_append_only();
DROP FUNCTION invoice_xml_append_only();
DROP FUNCTION limit_plans_published_now();
DROP FUNCTION offer_audit_append_only();
DROP FUNCTION offers_immutable();
DROP FUNCTION pay_terms_append_only();
DROP FUNCTION payroll_approved_immutable();
DROP FUNCTION payroll_components_immutable();
DROP FUNCTION quote_revisions_as_sent();
DROP FUNCTION require_active_account();
DROP FUNCTION signature_events_append_only();
