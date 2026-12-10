-- +goose Up
-- Operator (login-link) sessions stay out of the person's own sessions list.
ALTER TABLE sessions ADD COLUMN operator boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE sessions DROP COLUMN operator;
