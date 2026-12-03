-- +goose Up
-- Advanced free-cancellation deadlines: a policy (schedpolicy.Policy as jsonb: a rule of kind notice, cutoff, week or
-- month, an optional rule for weekend sessions and whether holidays are skipped) for the workspace, an event type or
-- a series. NULL: the workspace's from its notice and cut-off columns (still kept in step on every save); for a type
-- or a series, the workspace's.
ALTER TABLE scheduling_settings ADD COLUMN cancel_deadline jsonb;
ALTER TABLE scheduling_event_types ADD COLUMN cancel_deadline jsonb;
ALTER TABLE scheduling_events ADD COLUMN cancel_deadline jsonb;

-- +goose Down
ALTER TABLE scheduling_events DROP COLUMN cancel_deadline;
ALTER TABLE scheduling_event_types DROP COLUMN cancel_deadline;
ALTER TABLE scheduling_settings DROP COLUMN cancel_deadline;
