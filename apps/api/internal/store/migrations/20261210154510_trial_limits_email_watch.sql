-- +goose Up
-- A limit's value for a plan without its own row in limit_plans (a key added after the offer was published).
ALTER TABLE limits ADD COLUMN default_value bigint CHECK (default_value >= 0);

-- Business email recipients a workspace in its trial may use in a UTC day: 5 by default, Pro's (the trial's plan)
-- 25 in the current offer. Paid plans have no daily cap.
INSERT INTO limits (key, description, kind, unit, scope, period, requires_features, allow_unlimited, position, default_value)
SELECT 'trial_emails_per_day', 'Business email recipients in a UTC day during the trial', 'period_counter',
    'recipient_message', 'workspace', 'calendar_day_utc', '{}', false, max(position) + 1, 5
FROM limits;

-- Added to the offer on sale without publishing a new one (no new prices): a trial limit, never what a payment bought.
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_published_now;
INSERT INTO limit_plans (offer_id, plan_id, limit_key, state, value)
SELECT id, 'pro', 'trial_emails_per_day', 'limited', 25 FROM offer_versions WHERE id = 'helvetly-v2';
ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_published_now;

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
DELETE FROM limit_workspaces WHERE limit_key = 'trial_emails_per_day';
ALTER TABLE limit_plans DISABLE TRIGGER limit_plans_immutable;
DELETE FROM limit_plans WHERE limit_key = 'trial_emails_per_day';
ALTER TABLE limit_plans ENABLE TRIGGER limit_plans_immutable;
DELETE FROM limits WHERE key = 'trial_emails_per_day';
ALTER TABLE limits DROP COLUMN default_value;
