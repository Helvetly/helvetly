-- +goose Up
ALTER TABLE documents ADD COLUMN private_hr_migrator_id text REFERENCES users(id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE documents DROP COLUMN private_hr_migrator_id;
