-- Linking imported calendar events to sessions: a member turns events of their own calendar (a weekly lesson the
-- business already runs from Google or Microsoft) into Helvetly sessions without a second event.
-- calendar_busy.series_id: the provider's recurring event an imported instance belongs to ("<calendar>|<id>"), so
-- instances group into series. calendar_event_links.adopted: the external event was the member's own, adopted when
-- linked; a push updates it where it is and a disconnect never deletes it. calendar_adopted_series: the provider
-- series a Helvetly series adopted, so later instances link to its sessions instead of a push making new events.
-- calendar_link_dismissals: suggestions a member turned down ("s:<series>" or "e:<event>"), never suggested again.
-- Imported calendars sync in full once more, so the busy blocks get their series.

-- +goose Up
ALTER TABLE calendar_busy ADD COLUMN series_id text;
CREATE INDEX calendar_busy_series ON calendar_busy (connection_id, series_id) WHERE series_id IS NOT NULL;
ALTER TABLE calendar_event_links ADD COLUMN adopted boolean NOT NULL DEFAULT false;

CREATE TABLE calendar_adopted_series (
    connection_id text NOT NULL REFERENCES calendar_connections (id) ON DELETE CASCADE,
    series_id     text NOT NULL,
    event_id      text NOT NULL REFERENCES scheduling_events (id) ON DELETE CASCADE,
    PRIMARY KEY (connection_id, series_id)
);
CREATE INDEX calendar_adopted_series_event ON calendar_adopted_series (event_id);

CREATE TABLE calendar_link_dismissals (
    connection_id text NOT NULL REFERENCES calendar_connections (id) ON DELETE CASCADE,
    key           text NOT NULL,
    created_at    timestamptz NOT NULL,
    PRIMARY KEY (connection_id, key)
);

UPDATE calendar_sources SET full_resync = true WHERE busy;

-- +goose Down
DROP TABLE calendar_link_dismissals;
DROP TABLE calendar_adopted_series;
ALTER TABLE calendar_event_links DROP COLUMN adopted;
DROP INDEX calendar_busy_series;
ALTER TABLE calendar_busy DROP COLUMN series_id;
