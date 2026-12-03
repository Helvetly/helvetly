-- +goose Up
-- The names of the files a member attached to an invoice email besides its PDF (and e-invoice XML), for the Emails tab.
ALTER TABLE invoice_deliveries ADD COLUMN attachments text[] NOT NULL DEFAULT '{}';

-- +goose Down
ALTER TABLE invoice_deliveries DROP COLUMN attachments;
