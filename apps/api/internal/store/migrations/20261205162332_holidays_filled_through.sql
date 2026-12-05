-- +goose Up
-- The last year whose public holidays were added to the workspace's holidays by themselves (NULL: never). Each year is
-- added once, so a public holiday the owner removed stays removed.
ALTER TABLE scheduling_settings ADD COLUMN holidays_filled_through smallint;

-- +goose Down
ALTER TABLE scheduling_settings DROP COLUMN holidays_filled_through;
