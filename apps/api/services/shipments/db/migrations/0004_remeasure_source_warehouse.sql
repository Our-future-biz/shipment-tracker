-- The remeasurement source "warehouseConcept" is now just "warehouse" (the Warehouse service was renamed).
-- Only the stored JSON value of an Inform Operations entry changes; free-text history stays as written.
UPDATE "shipment_audit"
SET "new_value" = replace("new_value", '"source":"warehouseConcept"', '"source":"warehouse"')
WHERE "field" = 'remeasureInformed' AND "new_value" LIKE '%"source":"warehouseConcept"%';
