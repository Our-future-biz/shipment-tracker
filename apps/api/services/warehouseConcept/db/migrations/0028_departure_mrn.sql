-- The MRN of the document outbound goods leave under - the onward transit, or the declaration that
-- released them - and who recorded it (Owl Council 2, C1 / C3). "mrn" stays the arrival's number.
ALTER TABLE "warehouse_gate_movement" ADD COLUMN IF NOT EXISTS "departure_mrn" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "warehouse_gate_movement" ADD COLUMN IF NOT EXISTS "departure_mrn_by" text DEFAULT '' NOT NULL;
