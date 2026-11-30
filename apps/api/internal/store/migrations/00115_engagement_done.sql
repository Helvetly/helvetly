-- The day a person marked an engagement done (its status is then done until reopened). Its periods, entries and
-- invoices stay as they are; it opens no later periods, and logging more work on it asks first.
-- +goose Up
ALTER TABLE engagements ADD COLUMN done_on date;

-- +goose Down
ALTER TABLE engagements DROP COLUMN done_on;
