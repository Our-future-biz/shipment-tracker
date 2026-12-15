import type { interfaces } from "@/lib/api/client";

type Profile = Pick<interfaces.HaulierProfile, "insuranceLimit" | "insuranceValidTo" | "licenceNo" | "licenceUnlimited" | "licenceValidTo" | "vetted">;

/** What the Haulier card shows for insurance and licence: a date, "No end date", or null for none. */
export interface HaulierApprovedDates {
  insuranceValidTo: string | null;
  licence: { validTo: string | null; unlimited: boolean } | null;
}

const earlierDay = (a: string | null, b: string | null): string | null => (a === null || b === null ? null : a < b ? a : b);

/**
 * The insurance and licence as a manager approved them, as the Hauliers list and the status read them (the server's
 * vettedProfile): a date only typed waits for an approval, a change for the worse counts at once - the earlier end
 * date, a cleared cover or licence is none, unlimited only when both say so. Nothing approved: none (mock test TRC-1490).
 */
export function haulierApprovedDates(p: Profile): HaulierApprovedDates {
  const v = p.vetted;
  if (!v) return { insuranceValidTo: null, licence: null };
  const covered = v.insuranceLimit !== null && p.insuranceLimit !== null;
  const insuranceValidTo = covered ? earlierDay(v.insuranceValidTo, p.insuranceValidTo || null) : null;
  if (!p.licenceNo || !v.licenceNo) return { insuranceValidTo, licence: null };
  const unlimited = v.licenceUnlimited && p.licenceUnlimited;
  if (unlimited) return { insuranceValidTo, licence: { validTo: null, unlimited: true } };
  const ends = [...(v.licenceUnlimited ? [] : [v.licenceValidTo ?? null]), ...(p.licenceUnlimited ? [] : [p.licenceValidTo || null])];
  return { insuranceValidTo, licence: { validTo: ends.reduce<string | null>((a, b) => earlierDay(a, b), ends[0] ?? null), unlimited: false } };
}
