-- Private deductions: a sole proprietor's private costs for the personal tax return (commute, insurance, pillar 3a, …),
-- kept with their receipts but never in the books: never booked, so no ledger, VAT return or approval sees them.
-- Their receipts sit in the typed system folder Tax Documents/<year>/Private Deductions.
-- +goose Up
ALTER TABLE expenses ADD COLUMN kind text NOT NULL DEFAULT 'business',
    ADD COLUMN deduction_category text,
    ADD CONSTRAINT expenses_kind_check CHECK (kind IN ('business', 'private')),
    ADD CONSTRAINT expenses_deduction_category_check CHECK ((kind = 'private') = (deduction_category IS NOT NULL)),
    ADD CONSTRAINT expenses_private_never_booked CHECK (kind = 'business' OR status = 'draft');
CREATE INDEX expenses_private_date ON expenses (workspace_id, document_date) WHERE kind = 'private' AND deleted_at IS NULL;

ALTER TABLE document_folders DROP CONSTRAINT document_folders_system_kind_check,
    ADD CONSTRAINT document_folders_system_kind_check CHECK (system_kind = ANY (ARRAY['clients', 'expenses', 'bank_statements',
        'tax_documents', 'client', 'invoices', 'quotes', 'engagements', 'signatures', 'documents', 'contracts',
        'client_bank_statements', 'year', 'expense_category', 'private_deductions']));

-- +goose Down
UPDATE document_folders SET system_kind = NULL WHERE system_kind = 'private_deductions';
ALTER TABLE document_folders DROP CONSTRAINT document_folders_system_kind_check,
    ADD CONSTRAINT document_folders_system_kind_check CHECK (system_kind = ANY (ARRAY['clients', 'expenses', 'bank_statements',
        'tax_documents', 'client', 'invoices', 'quotes', 'engagements', 'signatures', 'documents', 'contracts',
        'client_bank_statements', 'year', 'expense_category']));
DROP INDEX expenses_private_date;
DELETE FROM expenses WHERE kind = 'private';
ALTER TABLE expenses DROP COLUMN deduction_category, DROP COLUMN kind;
