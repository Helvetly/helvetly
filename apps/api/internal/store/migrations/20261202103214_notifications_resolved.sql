-- A notification that needs the reader is resolved once its record no longer waits for them (the import was
-- reviewed or discarded, the invoice paid, the request answered): it leaves "Needs you" and the unread count.
-- +goose Up
ALTER TABLE notifications ADD COLUMN resolved_at timestamptz;

-- +goose Down
ALTER TABLE notifications DROP COLUMN resolved_at;
