-- Owl Council 3, step 5 part 1 (C3, D28): the ADR transport document as a document kind (no ADR
-- order goes out without it) and the company's named ADR safety adviser in the settings.
ALTER TABLE "trucking_document" DROP CONSTRAINT IF EXISTS "trucking_document_kind_check";--> statement-breakpoint
ALTER TABLE "trucking_settings" ADD COLUMN IF NOT EXISTS "adr_safety_adviser" jsonb DEFAULT '{"name":"","phone":"","email":""}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trucking_document" ADD CONSTRAINT "trucking_document_kind_check" CHECK ("trucking_document"."kind" IN ('POD', 'CMR', 'DELIVERY_NOTE', 'ADR_DOCUMENT', 'OTHER'));
