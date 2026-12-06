-- +goose Up
-- A host's own reason for an exception day ("Vacation"), shown on the calendar instead of "Not available".
ALTER TABLE scheduling_availability_overrides ADD COLUMN note text CHECK (char_length(note) <= 100);

-- +goose Down
ALTER TABLE scheduling_availability_overrides DROP COLUMN note;
