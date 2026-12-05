-- +goose Up
ALTER TABLE workspaces ADD COLUMN require_private_document_uploads boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE workspaces DROP COLUMN require_private_document_uploads;
