-- +goose Up
ALTER TABLE private_invoice_review_decisions ADD COLUMN opening_envelope bytea
  CHECK (octet_length(opening_envelope) = 1150 AND get_byte(opening_envelope, 0) = 1);

-- +goose Down
ALTER TABLE private_invoice_review_decisions DROP COLUMN opening_envelope;
