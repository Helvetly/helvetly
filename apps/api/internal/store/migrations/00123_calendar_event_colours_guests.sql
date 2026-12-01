-- An imported calendar event's sealed details (calendar_busy.details) now also hold its own colour and its guests.
-- Incremental syncs bring only changed events, so the imported calendars sync in full once more and events already
-- imported get them too. No schema change.

-- +goose Up
UPDATE calendar_sources SET full_resync = true, due_at = least(due_at, now()) WHERE busy;

-- +goose Down
SELECT 1;
