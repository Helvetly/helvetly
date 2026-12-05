-- +goose Up
ALTER TABLE private_invoice_review_decisions
    DROP CONSTRAINT private_invoice_review_decisions_opening_envelope_check,
    ADD CONSTRAINT private_invoice_review_decisions_opening_envelope_check
        CHECK (octet_length(opening_envelope) = 1150 AND get_byte(opening_envelope, 0) IN (1, 2));

-- +goose Down
ALTER TABLE private_invoice_review_decisions
    DROP CONSTRAINT private_invoice_review_decisions_opening_envelope_check,
    ADD CONSTRAINT private_invoice_review_decisions_opening_envelope_check
        CHECK (octet_length(opening_envelope) = 1150 AND get_byte(opening_envelope, 0) = 1);
