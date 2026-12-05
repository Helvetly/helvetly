-- +goose Up
ALTER TABLE private_revision_grants ADD COLUMN part_grants jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(part_grants) = 'object');

-- +goose Down
ALTER TABLE private_revision_grants DROP COLUMN part_grants;
