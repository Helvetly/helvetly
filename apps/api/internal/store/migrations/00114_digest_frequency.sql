-- How often a workspace's full roundup goes out (engagement_settings.digest stays the on/off switch) and which digest
-- days were full roundups: between them only lines no email since the last roundup had are sent. Days sent before
-- were full roundups.
-- +goose Up
ALTER TABLE engagement_settings
    ADD COLUMN digest_frequency text NOT NULL DEFAULT 'weekly'
        CHECK (digest_frequency IN ('daily', 'weekly', 'biweekly', 'monthly')),
    ADD COLUMN digest_weekday smallint NOT NULL DEFAULT 1 CHECK (digest_weekday BETWEEN 0 AND 6);
ALTER TABLE digest_days ADD COLUMN roundup boolean NOT NULL DEFAULT true;

-- +goose Down
ALTER TABLE digest_days DROP COLUMN roundup;
ALTER TABLE engagement_settings DROP COLUMN digest_frequency, DROP COLUMN digest_weekday;
