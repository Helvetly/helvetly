-- +goose Up
CREATE TABLE ads_subscription_conversions (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    consent_hash text NOT NULL,
    transaction_id text NOT NULL UNIQUE,
    paid boolean NOT NULL DEFAULT false,
    expires_at timestamptz NOT NULL
);
CREATE INDEX ads_subscription_conversions_expiry ON ads_subscription_conversions(expires_at);

-- +goose Down
DROP TABLE ads_subscription_conversions;
