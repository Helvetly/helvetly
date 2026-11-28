-- +goose Up
-- Existing workspaces keep access without a fabricated choice.
ALTER TABLE workspaces
  ADD COLUMN plan_choice_required boolean NOT NULL DEFAULT false,
  ADD COLUMN plan_chosen_at timestamptz;
ALTER TABLE workspaces ALTER COLUMN plan_choice_required SET DEFAULT true;

-- +goose Down
ALTER TABLE workspaces DROP COLUMN plan_chosen_at, DROP COLUMN plan_choice_required;
