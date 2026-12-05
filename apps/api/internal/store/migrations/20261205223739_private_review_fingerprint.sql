-- +goose Up
ALTER TABLE workspace_members ADD COLUMN private_review_fingerprint bytea
    CHECK (octet_length(private_review_fingerprint) = 32);

-- +goose Down
ALTER TABLE workspace_members DROP COLUMN private_review_fingerprint;
