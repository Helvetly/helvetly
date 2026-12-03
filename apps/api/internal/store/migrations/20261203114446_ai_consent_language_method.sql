-- +goose Up
-- How a member gave or withdrew their AI approval (checkbox in the dialog, settings) and the language the notice was
-- shown in. Rows from before stay NULL: unknown, never guessed.
ALTER TABLE workspace_ai_consents ADD COLUMN method text, ADD COLUMN language text;

-- +goose Down
ALTER TABLE workspace_ai_consents DROP COLUMN method, DROP COLUMN language;
