-- +goose Up
ALTER TABLE folder_share_links ADD COLUMN private_grants jsonb
  CHECK (private_grants IS NULL OR (jsonb_typeof(private_grants) = 'object' AND private_grants <> '{}'::jsonb));

-- +goose Down
ALTER TABLE folder_share_links DROP COLUMN private_grants;
