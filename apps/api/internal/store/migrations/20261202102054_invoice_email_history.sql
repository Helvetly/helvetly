-- One email history per invoice: a reminder of one instalment that a member sends by hand is a delivery of its own
-- (kind instalment_reminder, the instalment in seq, its sender in sent_by), claimed unconfirmed before the mail server
-- is asked and confirmed once it took the email; idempotency_key keeps a retried request from sending twice. The
-- automatic instalment reminders keep their reminder_log row and now record whom they went to.
-- +goose Up
ALTER TABLE invoice_deliveries DROP CONSTRAINT invoice_deliveries_kind_check,
    ADD CONSTRAINT invoice_deliveries_kind_check CHECK (kind = ANY (ARRAY['invoice', 'payment_confirmation', 'instalment_reminder'])),
    ADD COLUMN seq integer,
    ADD COLUMN confirmed boolean NOT NULL DEFAULT true,
    ADD COLUMN idempotency_key text,
    ADD CONSTRAINT invoice_deliveries_seq_check CHECK ((kind = 'instalment_reminder') = (seq IS NOT NULL));
CREATE UNIQUE INDEX invoice_deliveries_idempotency ON invoice_deliveries (invoice_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
ALTER TABLE reminder_log ADD COLUMN recipients text[];

-- +goose Down
ALTER TABLE reminder_log DROP COLUMN recipients;
DELETE FROM invoice_deliveries WHERE kind = 'instalment_reminder';
DROP INDEX invoice_deliveries_idempotency;
ALTER TABLE invoice_deliveries DROP CONSTRAINT invoice_deliveries_seq_check, DROP COLUMN idempotency_key, DROP COLUMN confirmed,
    DROP COLUMN seq, DROP CONSTRAINT invoice_deliveries_kind_check,
    ADD CONSTRAINT invoice_deliveries_kind_check CHECK (kind = ANY (ARRAY['invoice', 'payment_confirmation']));
