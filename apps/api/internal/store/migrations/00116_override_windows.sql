-- A date override may have several windows (one row each), like a weekly day; a day off stays one row without times.
-- +goose Up
ALTER TABLE scheduling_availability_overrides DROP CONSTRAINT scheduling_availability_overrides_pkey;
ALTER TABLE scheduling_availability_overrides ADD CONSTRAINT scheduling_availability_overrides_window
    UNIQUE NULLS NOT DISTINCT (workspace_id, user_id, day, starts);

-- +goose Down
DELETE FROM scheduling_availability_overrides o USING scheduling_availability_overrides e
WHERE o.workspace_id = e.workspace_id AND o.user_id = e.user_id AND o.day = e.day AND o.starts > e.starts;
ALTER TABLE scheduling_availability_overrides DROP CONSTRAINT scheduling_availability_overrides_window;
ALTER TABLE scheduling_availability_overrides ADD PRIMARY KEY (workspace_id, user_id, day);
