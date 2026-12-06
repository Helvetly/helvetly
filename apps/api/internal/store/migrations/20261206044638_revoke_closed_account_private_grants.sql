-- +goose Up
CREATE INDEX private_revision_grants_by_recipient ON private_revision_grants (recipient_id);

DELETE FROM private_revision_grants g USING users u
WHERE g.recipient_id = u.id AND u.deleted_at IS NOT NULL;

DELETE FROM private_document_member_grants g USING users u
WHERE g.recipient_id = u.id AND u.deleted_at IS NOT NULL;

-- +goose Down
DROP INDEX private_revision_grants_by_recipient;
