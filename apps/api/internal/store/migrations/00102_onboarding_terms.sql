-- +goose Up
-- The acceptance time is onboarded_at. Previously completed workspaces keep their original state.
ALTER TABLE workspaces
  ADD COLUMN accepted_terms_by text,
  ADD COLUMN accepted_terms_version text,
  ADD CONSTRAINT workspaces_terms_acceptance_check CHECK (
    (accepted_terms_by IS NULL AND accepted_terms_version IS NULL) OR
    (accepted_terms_by IS NOT NULL AND accepted_terms_version IS NOT NULL AND onboarded_at IS NOT NULL)
  );

-- +goose Down
ALTER TABLE workspaces
  DROP CONSTRAINT workspaces_terms_acceptance_check,
  DROP COLUMN accepted_terms_version,
  DROP COLUMN accepted_terms_by;
