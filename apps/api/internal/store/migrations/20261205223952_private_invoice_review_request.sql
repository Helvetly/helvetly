-- +goose Up
ALTER TABLE private_record_revisions ADD COLUMN review_request_id uuid;

-- +goose Down
ALTER TABLE private_record_revisions DROP COLUMN review_request_id;
