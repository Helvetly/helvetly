-- An operator's login link can be reusable (an OAuth reviewer signs in more than once): it is never marked used.
-- +goose Up
ALTER TABLE login_links ADD COLUMN reusable boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE login_links DROP COLUMN reusable;
