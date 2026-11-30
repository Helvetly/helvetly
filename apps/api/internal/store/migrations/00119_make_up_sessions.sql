-- Make-up sessions: when a client cancels a session of a series in the portal, the series can be extended by as
-- many sessions at its end. The workspace offers it or not (make_up_offer, off by default); a series may say
-- otherwise (make_up: on or off; NULL follows the workspace). A late cancel request keeps the client's choice
-- (scheduling_requests.make_up) until the business approves it. notice_unit is the unit the owner gave the
-- free-cancellation window in, so the settings and the portal word it alike (NULL: days once it is over one day).

-- +goose Up
ALTER TABLE scheduling_settings ADD COLUMN make_up_offer boolean NOT NULL DEFAULT false;
ALTER TABLE scheduling_settings ADD COLUMN notice_unit text CHECK (notice_unit IN ('hours', 'days'));
ALTER TABLE scheduling_events ADD COLUMN make_up text CHECK (make_up IN ('on', 'off'));
ALTER TABLE scheduling_requests ADD COLUMN make_up boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE scheduling_requests DROP COLUMN make_up;
ALTER TABLE scheduling_events DROP COLUMN make_up;
ALTER TABLE scheduling_settings DROP COLUMN notice_unit;
ALTER TABLE scheduling_settings DROP COLUMN make_up_offer;
