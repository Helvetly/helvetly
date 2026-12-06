-- +goose Up
ALTER TABLE private_record_revisions ADD COLUMN review_policy_digest bytea
    CHECK (octet_length(review_policy_digest) = 32);

-- +goose Down
ALTER TABLE private_record_revisions DROP COLUMN review_policy_digest;
