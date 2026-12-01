-- Cancellation policy: what happens to a cancelled session of a series by default, for the client in the portal and
-- the member in the app alike. move_to_end adds a session at the series' end (a make-up), cancel just cancels; each
-- may pick the other when cancelling, and a series may override it (scheduling_events.make_up). New workspaces move
-- to the end; existing ones keep what make_up_offer said. make_up_offer stays until the next release so the slot
-- still running during a deploy can read it; nothing reads it after this one.

-- +goose Up
ALTER TABLE scheduling_settings ADD COLUMN cancel_policy text NOT NULL DEFAULT 'move_to_end'
    CHECK (cancel_policy IN ('move_to_end', 'cancel'));
UPDATE scheduling_settings SET cancel_policy = CASE WHEN make_up_offer THEN 'move_to_end' ELSE 'cancel' END;

-- +goose Down
ALTER TABLE scheduling_settings DROP COLUMN cancel_policy;
