-- +goose Up
ALTER TABLE employee_documents ADD COLUMN manual_retain_until date;
UPDATE employee_documents SET manual_retain_until = retain_until
WHERE retention_rule IS NULL AND retain_until IS NOT NULL;

-- +goose Down
ALTER TABLE employee_documents DROP COLUMN manual_retain_until;
