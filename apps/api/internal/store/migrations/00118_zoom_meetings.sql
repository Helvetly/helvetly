-- Zoom meetings for online sessions: each member's own Zoom account per workspace (Zoom is no calendar, so it is not a
-- calendar_connections row: nothing is pushed to or imported from it), with sealed tokens (internal/calsync seals
-- them as it does calendar tokens), and the meetings made through it, so a meeting no session holds any more is
-- deleted at Zoom and a one-off's meeting follows its time. None of these tables is exported (store.ExportExcluded).

-- +goose Up
CREATE TABLE zoom_connections (
    id                  text PRIMARY KEY,
    workspace_id        text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    user_id             text NOT NULL,
    account_email       text NOT NULL,
    external_account_id text NOT NULL,
    scopes              text[] NOT NULL DEFAULT '{}',
    refresh_token       bytea,
    access_token        bytea,
    access_expires_at   timestamptz,
    status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at          timestamptz NOT NULL,
    updated_at          timestamptz NOT NULL,
    UNIQUE (workspace_id, user_id),
    FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members (workspace_id, user_id) ON DELETE CASCADE
);

-- Zoom's deauthorization names the Zoom user.
CREATE INDEX zoom_connections_account ON zoom_connections (external_account_id);

-- event_id is the event that made the meeting (no foreign key: a "following" split shares it with a new event).
CREATE TABLE zoom_meetings (
    workspace_id  text NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    meeting_id    text NOT NULL,
    connection_id text NOT NULL REFERENCES zoom_connections (id) ON DELETE CASCADE,
    event_id      text NOT NULL,
    recurring     boolean NOT NULL,
    created_at    timestamptz NOT NULL,
    PRIMARY KEY (workspace_id, meeting_id)
);
CREATE INDEX zoom_meetings_event ON zoom_meetings (workspace_id, event_id);

-- Meetings to bring up to date (moved with a one-off, renamed, or deleted once no session holds them), queued in the
-- transaction that changed their sessions and worked by a job that claims rows for a lease, so an instance stopping
-- midway loses nothing. A meeting just made is also queued 10 minutes ahead: when the write that made it rolled back,
-- no session holds it then and it is deleted.
CREATE TABLE zoom_meeting_queue (
    workspace_id text NOT NULL,
    meeting_id   text NOT NULL,
    due_at       timestamptz NOT NULL,
    queued_at    timestamptz NOT NULL,
    attempts     integer NOT NULL DEFAULT 0,
    lease_until  timestamptz,
    last_error   text,
    PRIMARY KEY (workspace_id, meeting_id),
    FOREIGN KEY (workspace_id, meeting_id) REFERENCES zoom_meetings (workspace_id, meeting_id) ON DELETE CASCADE
);
CREATE INDEX zoom_meeting_queue_due ON zoom_meeting_queue (due_at);

ALTER TABLE scheduling_event_types DROP CONSTRAINT scheduling_event_types_meeting_provider_check,
    ADD CONSTRAINT scheduling_event_types_meeting_provider_check CHECK (meeting_provider IN ('manual', 'google_meet', 'teams', 'zoom'));
ALTER TABLE scheduling_events DROP CONSTRAINT scheduling_events_meeting_provider_check,
    ADD CONSTRAINT scheduling_events_meeting_provider_check CHECK (meeting_provider IN ('manual', 'google_meet', 'teams', 'zoom'));

-- +goose Down
UPDATE scheduling_events SET meeting_provider = 'manual' WHERE meeting_provider = 'zoom';
UPDATE scheduling_event_types SET meeting_provider = 'manual' WHERE meeting_provider = 'zoom';
ALTER TABLE scheduling_events DROP CONSTRAINT scheduling_events_meeting_provider_check,
    ADD CONSTRAINT scheduling_events_meeting_provider_check CHECK (meeting_provider IN ('manual', 'google_meet', 'teams'));
ALTER TABLE scheduling_event_types DROP CONSTRAINT scheduling_event_types_meeting_provider_check,
    ADD CONSTRAINT scheduling_event_types_meeting_provider_check CHECK (meeting_provider IN ('manual', 'google_meet', 'teams'));
DROP TABLE zoom_meeting_queue;
DROP TABLE zoom_meetings;
DROP TABLE zoom_connections;
