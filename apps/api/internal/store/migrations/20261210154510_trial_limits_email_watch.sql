-- +goose Up
-- A published offer's trial limits that operators add or change later, without a new offer or new Stripe prices:
-- they replace the offer document's trial overrides for the same key.
CREATE TABLE offer_trial_limits (
    offer_id text NOT NULL REFERENCES offer_versions (id),
    limit_key text NOT NULL REFERENCES limits (key),
    value bigint NOT NULL CHECK (value >= 0),
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (offer_id, limit_key)
);

-- Business email recipients a workspace may use in a UTC day: unlimited on every plan (billing's additive default),
-- limited by a trial's value below or an operator's limit for one workspace (limit_workspaces).
INSERT INTO limits (key, description, kind, unit, scope, period, requires_features, allow_unlimited, position)
SELECT 'emails_per_day', 'Business email recipients in a UTC day', 'period_counter', 'recipient_message', 'workspace',
    'calendar_day_utc', '{}', true, max(position) + 1
FROM limits;

INSERT INTO offer_trial_limits (offer_id, limit_key, value, reason)
SELECT id, 'emails_per_day', 25, 'A trial needs no payment: its email recipients stay few a day, against spam'
FROM offer_versions WHERE id = 'helvetly-v2';

-- Client email of new workspaces waiting for the model's scam check; the body is cleared once checked.
CREATE TABLE email_screenings (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    content_hash text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    recipients integer NOT NULL,
    verdict text CHECK (verdict IN ('ok', 'suspicious', 'scam', 'skipped')),
    reason text NOT NULL DEFAULT '',
    attempts integer NOT NULL DEFAULT 0,
    claimed_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    checked_at timestamptz,
    UNIQUE (workspace_id, content_hash)
);
CREATE INDEX email_screenings_pending ON email_screenings (created_at) WHERE verdict IS NULL;

-- When the operator was last told about a workspace's email (a burst of recipients), so one alert covers a while.
CREATE TABLE email_watch_alerts (
    workspace_id text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    kind text NOT NULL,
    alerted_at timestamptz NOT NULL,
    PRIMARY KEY (workspace_id, kind)
);

-- When a quote was last emailed (a send marked without email leaves it): the same quote goes out again at most once
-- an hour.
ALTER TABLE quotes ADD COLUMN emailed_at timestamptz;

-- +goose Down
ALTER TABLE quotes DROP COLUMN emailed_at;
DROP TABLE email_watch_alerts;
DROP TABLE email_screenings;
DROP TABLE offer_trial_limits;
DELETE FROM limit_workspaces WHERE limit_key = 'emails_per_day';
DELETE FROM limits WHERE key = 'emails_per_day';
