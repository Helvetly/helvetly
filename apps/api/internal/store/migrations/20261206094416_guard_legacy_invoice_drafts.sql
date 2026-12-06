-- +goose Up
-- The standard draft writer uses INSERT ... ON CONFLICT for both creation and edits.
-- +goose StatementBegin
CREATE FUNCTION guard_legacy_invoice_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT private_numbering_only FROM workspaces WHERE id = NEW.workspace_id FOR SHARE) THEN
        RAISE EXCEPTION 'Private invoice draft required'
            USING ERRCODE = '23514', CONSTRAINT = 'private_invoice_draft_required';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER guard_legacy_invoice_draft BEFORE INSERT ON invoices
    FOR EACH ROW WHEN (NEW.status = 'draft') EXECUTE FUNCTION guard_legacy_invoice_draft();

-- +goose Down
DROP TRIGGER guard_legacy_invoice_draft ON invoices;
DROP FUNCTION guard_legacy_invoice_draft();
