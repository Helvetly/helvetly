-- +goose Up
ALTER TABLE document_share_links
    ADD COLUMN private_grant bytea,
    ADD COLUMN private_object_key text,
    ADD CHECK ((private_grant IS NULL AND private_object_key IS NULL)
        OR (private_grant IS NOT NULL AND octet_length(private_grant)=60 AND private_object_key IS NOT NULL));

-- +goose Down
ALTER TABLE document_share_links DROP COLUMN private_grant, DROP COLUMN private_object_key;
