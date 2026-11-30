-- An imported calendar event's details (title, location, description, link, all-day), sealed by internal/calsync
-- with a key derived from SECRET_KEY and the workspace, connection and event as authenticated data; null for rows
-- imported before. Shown to the calendar's own member, and to the workspace's other members only for calendars
-- whose member lets them (share_details).
-- The imported calendars sync in full once more, so events already imported get their details.

-- +goose Up
ALTER TABLE calendar_busy ADD COLUMN details bytea;
ALTER TABLE calendar_sources ADD COLUMN share_details boolean NOT NULL DEFAULT false;
UPDATE calendar_sources SET full_resync = true WHERE busy;

-- +goose Down
ALTER TABLE calendar_sources DROP COLUMN share_details;
ALTER TABLE calendar_busy DROP COLUMN details;
