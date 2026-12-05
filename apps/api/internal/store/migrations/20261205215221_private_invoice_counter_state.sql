-- +goose Up
ALTER TABLE workspaces
    ADD COLUMN private_counter_revision bigint NOT NULL DEFAULT 0 CHECK (private_counter_revision >= 0),
    ADD COLUMN private_counter_envelope bytea,
    ADD CHECK ((private_counter_revision = 0) = (private_counter_envelope IS NULL)),
    ADD CHECK (octet_length(private_counter_envelope) BETWEEN 29 AND 1048576);

-- +goose Down
ALTER TABLE workspaces ADD CHECK (private_counter_revision = 0);
ALTER TABLE workspaces DROP COLUMN private_counter_revision, DROP COLUMN private_counter_envelope;
