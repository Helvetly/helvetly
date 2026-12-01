-- An expense category of the catalogue follows the workspace's chart of accounts (ledgercalc.Chart.ExpenseAccount)
-- until a person types it another account: chart_account. Every catalogue category so far was given the Swiss KMU
-- number of its entry, so one that still has it never had its account changed; any other keeps its own. A category
-- without a catalogue entry never follows (its flag is not read).

-- +goose Up
ALTER TABLE expense_categories ADD COLUMN chart_account boolean NOT NULL DEFAULT true;

-- The entries and KMU accounts of store.CategoryPresets (expense_categories_migration_test.go compares them).
UPDATE expense_categories c SET chart_account = false
WHERE c.preset IS NULL OR NOT EXISTS (SELECT 1 FROM (VALUES
    ('materials', '4000'),
    ('goods_resale', '4200'),
    ('subcontractors', '4400'),
    ('staff_other', '5800'),
    ('training', '5810'),
    ('staff_expenses', '5820'),
    ('rent', '6000'),
    ('premises_ancillary', '6030'),
    ('cleaning', '6040'),
    ('repairs', '6100'),
    ('equipment_leasing', '6105'),
    ('vehicles', '6200'),
    ('fuel', '6210'),
    ('vehicle_insurance', '6220'),
    ('vehicle_tax', '6230'),
    ('vehicle_leasing', '6260'),
    ('freight', '6280'),
    ('insurance', '6300'),
    ('duties_permits', '6360'),
    ('energy', '6400'),
    ('waste', '6460'),
    ('office', '6500'),
    ('telecom', '6510'),
    ('postage', '6513'),
    ('memberships', '6520'),
    ('donations', '6520'),
    ('professional_fees', '6530'),
    ('software_saas', '6570'),
    ('it_services', '6570'),
    ('hardware_small', '6570'),
    ('marketing', '6600'),
    ('gifts', '6620'),
    ('trade_fairs', '6660'),
    ('travel', '6640'),
    ('lodging', '6640'),
    ('meals_entertainment', '6641'),
    ('other_operating', '6700'),
    ('interest', '6900'),
    ('bank_fees', '6940'),
    ('direct_taxes', '8900'),
    ('wages', '5000'),
    ('temp_staff', '5900'),
    ('social_security', '5700'),
    ('family_allowances', '5710'),
    ('pension_bvg', '5720'),
    ('accident_insurance', '5730'),
    ('sickness_insurance', '5740'),
    ('recruiting', '5800'),
    ('staff_meals', '5840'),
    ('customs', '4070'),
    ('tools', '6100'),
    ('home_office', '6000'),
    ('vehicle_repairs', '6200'),
    ('property_insurance', '6300'),
    ('liability_insurance', '6300'),
    ('office_supplies', '6500'),
    ('books_subscriptions', '6500'),
    ('consulting', '6530'),
    ('audit', '6540'),
    ('web_hosting', '6570'),
    ('public_transport', '6640'),
    ('entertainment', '6642'),
    ('licences', '6700'),
    ('depreciation', '6800'),
    ('payment_fees', '6940')
) AS p(key, account) WHERE p.key = c.preset AND p.account = c.account_code);

-- +goose Down
ALTER TABLE expense_categories DROP COLUMN chart_account;
