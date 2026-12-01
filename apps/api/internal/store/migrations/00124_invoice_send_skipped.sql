-- An issued invoice the business chose not to send through Helvetly (handed over another way, or not at all): the
-- invoice drawer's progress shows its Sent step as skipped and moves on to Paid. Reversible; never a money event.

-- +goose Up
ALTER TABLE invoices ADD COLUMN send_skipped_at timestamptz;

-- +goose Down
ALTER TABLE invoices DROP COLUMN send_skipped_at;
