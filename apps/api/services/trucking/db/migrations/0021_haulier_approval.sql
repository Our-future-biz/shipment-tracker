-- Owl Council 3, step 3 part 5 (D17, H5): a haulier's insurance, licence, ADR and preferred lanes count as a manager
-- approved them with the certificates (vetted), never as typed since; the certificates are kept with the profile.
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "vetted" jsonb;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "approved_by" text;--> statement-breakpoint
ALTER TABLE "trucking_haulier_profile" ADD COLUMN IF NOT EXISTS "certificates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- A profile from before the approval step is taken as approved as it stands, so no haulier in use stops overnight;
-- it says so ("Before the approval step") and asks for its certificates until they are on file.
UPDATE "trucking_haulier_profile" p SET
  "vetted" = jsonb_build_object(
    'insurer', p.insurer,
    'insurancePolicyNo', p.insurance_policy_no,
    'insuranceLimit', p.insurance_limit,
    'insuranceCurrency', p.insurance_currency,
    'insuranceValidTo', p.insurance_valid_to::text,
    'licenceNo', p.licence_no,
    'licenceValidTo', CASE WHEN p.licence_unlimited THEN NULL ELSE p.licence_valid_to::text END,
    'licenceUnlimited', p.licence_unlimited,
    'adrCapable', p.adr_capable,
    'preferredLanes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'originPostcodeFrom', l.origin_postcode_from, 'originPostcodeTo', l.origin_postcode_to,
        'destPostcodeFrom', l.dest_postcode_from, 'destPostcodeTo', l.dest_postcode_to,
        'serviceKind', l.service_kind, 'note', l.note) ORDER BY l.created_at, l.id)
      FROM trucking_preferred_lane l WHERE l.profile_id = p.id AND l.deleted_at IS NULL), '[]'::jsonb)),
  "approved_at" = now(),
  "approved_by" = 'Before the approval step'
WHERE p.vetted IS NULL AND p.deleted_at IS NULL;
