-- The language a person reads Helvetly in (the platform saves the one they pick), so their notification emails are
-- written in it; NULL until the platform first sends it.
-- +goose Up
ALTER TABLE users ADD COLUMN language text CHECK (language IN ('en', 'de', 'fr', 'it', 'nl', 'sv', 'cs'));

-- +goose Down
ALTER TABLE users DROP COLUMN language;
