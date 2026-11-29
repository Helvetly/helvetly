-- How the workspace's people see numbers and dates (separators, currency position, date order): a BCP 47 tag with a
-- region such as 'en-US' or 'de-CH', independent of their interface language. NULL: each browser's own region.
-- +goose Up
ALTER TABLE workspaces ADD COLUMN number_format text CONSTRAINT workspaces_number_format_check CHECK (length(number_format) <= 35);

-- +goose Down
ALTER TABLE workspaces DROP COLUMN number_format;
