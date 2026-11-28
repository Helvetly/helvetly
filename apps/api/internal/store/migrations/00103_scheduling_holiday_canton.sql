-- +goose Up
-- NULL follows the company address. The empty string is an explicit federal-only choice.
ALTER TABLE scheduling_settings ADD COLUMN holiday_canton text
    CHECK (holiday_canton = '' OR holiday_canton ~ '^[A-Z]{2}$');

-- +goose Down
ALTER TABLE scheduling_settings DROP COLUMN holiday_canton;
