-- +goose Up
ALTER TABLE documents ADD COLUMN receipt_origin_id text REFERENCES expense_receipts(id) ON DELETE SET NULL;
CREATE INDEX documents_receipt_origin ON documents (receipt_origin_id) WHERE receipt_origin_id IS NOT NULL;

-- +goose Down
ALTER TABLE documents DROP COLUMN receipt_origin_id;
