-- US sales tax (US sellers only): a workspace connects its own Stripe account (Connect), whose Stripe Tax settings and
-- registrations decide the tax. Forgetting the account deletes the row; the Stripe account itself stays.
-- invoices.sales_tax is the Stripe Tax result an issued document was issued with (calculation, per-line and
-- per-jurisdiction amounts, the recorded tax transaction or reversal); its amount is in total, never recalculated.
-- +goose Up
CREATE TABLE workspace_stripe_accounts (
    workspace_id      text PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
    account_id        text        NOT NULL UNIQUE,
    details_submitted boolean     NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL,
    updated_at        timestamptz NOT NULL
);

ALTER TABLE invoices ADD COLUMN sales_tax jsonb;
CREATE INDEX invoices_sales_tax_unrecorded ON invoices (workspace_id)
    WHERE sales_tax IS NOT NULL AND (sales_tax ->> 'record')::boolean AND sales_tax ->> 'transaction' IS NULL;

-- +goose Down
DROP INDEX invoices_sales_tax_unrecorded;
ALTER TABLE invoices DROP COLUMN sales_tax;
DROP TABLE workspace_stripe_accounts;
