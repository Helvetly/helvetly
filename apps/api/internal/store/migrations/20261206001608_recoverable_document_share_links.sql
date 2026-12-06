-- +goose Up
ALTER TABLE document_share_links ADD COLUMN recoverable boolean NOT NULL DEFAULT false;
ALTER TABLE document_share_links ADD CHECK (NOT recoverable OR private_grant IS NOT NULL);

-- +goose Down
ALTER TABLE document_share_links DROP COLUMN recoverable;
