-- The keys of the source lines (instalments, dunning) a digest day sent, so that the next digest goes out only with a
-- line the last one did not have, or a week after it. NULL for days sent before: their next digest counts as new.
-- +goose Up
ALTER TABLE digest_days ADD COLUMN keys text[];

-- +goose Down
ALTER TABLE digest_days DROP COLUMN keys;
