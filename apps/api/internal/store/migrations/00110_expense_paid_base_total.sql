-- An expense in a foreign currency can be converted by the amount actually paid in the base currency (a card or bank
-- charge): paid_base_total is that amount, the base total is exactly it and the stored rate is derived from it
-- (exchange_rate_source 'paid_amount'). NULL: converted by the rate as before.
-- +goose Up
ALTER TABLE expenses
    ADD COLUMN paid_base_total bigint CONSTRAINT expenses_paid_base_total_check CHECK (paid_base_total > 0),
    DROP CONSTRAINT expenses_exchange_rate_source_check,
    ADD CONSTRAINT expenses_exchange_rate_source_check
        CHECK (exchange_rate_source = ANY (ARRAY['estv_monthly', 'estv_daily', 'bank', 'manual', 'paid_amount']));

-- +goose Down
UPDATE expenses SET exchange_rate_source = 'bank' WHERE exchange_rate_source = 'paid_amount';
ALTER TABLE expenses
    DROP COLUMN paid_base_total,
    DROP CONSTRAINT expenses_exchange_rate_source_check,
    ADD CONSTRAINT expenses_exchange_rate_source_check
        CHECK (exchange_rate_source = ANY (ARRAY['estv_monthly', 'estv_daily', 'bank', 'manual']));
