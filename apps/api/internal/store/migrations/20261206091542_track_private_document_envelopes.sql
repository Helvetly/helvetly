-- +goose Up
ALTER TABLE documents ADD COLUMN private_envelope boolean NOT NULL DEFAULT false;

-- This object namespace is assigned only after validating a private upload or migration.
UPDATE documents SET private_envelope = true
WHERE starts_with(object_key, workspace_id || '/private-documents/' || id || '/');

-- +goose Down
ALTER TABLE documents DROP COLUMN private_envelope;
