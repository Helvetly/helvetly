-- +goose Up
ALTER TABLE document_shares ADD COLUMN private_grant bytea CHECK (octet_length(private_grant) = 6432);
ALTER TABLE document_participant_shares ADD COLUMN private_grant bytea CHECK (octet_length(private_grant) = 6432);

-- +goose Down
ALTER TABLE document_participant_shares DROP COLUMN private_grant;
ALTER TABLE document_shares DROP COLUMN private_grant;
