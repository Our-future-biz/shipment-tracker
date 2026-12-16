import type { TariffUpdate } from "@/hooks/useTrucking";

/** What the tariff header form edits; the discount may be empty while typing (the save checks it). */
export interface TariffHeaderDraft {
  name: string;
  discountPercent: number | null;
  zoneBy: NonNullable<TariffUpdate["zoneBy"]>;
}

/**
 * Only the fields changed here since the tariff was read, so a save never writes back another
 * manager's newer name, zone postcode or discount from this form's stale copy (TRC-1713).
 */
export const tariffHeaderChanges = (draft: TariffHeaderDraft, base: TariffHeaderDraft, isDiscount: boolean): TariffUpdate => {
  const req: TariffUpdate = {};
  const name = draft.name.trim();
  if (name !== base.name) req.name = name;
  if (draft.zoneBy !== base.zoneBy) req.zoneBy = draft.zoneBy;
  if (isDiscount && draft.discountPercent != null && draft.discountPercent !== base.discountPercent) req.discountPercent = draft.discountPercent;
  return req;
};

/** The header as the tariff reads it: what the form starts from, and the base a save is compared with. */
export const tariffHeaderOf = (t: TariffHeaderDraft): TariffHeaderDraft => ({ name: t.name, discountPercent: t.discountPercent, zoneBy: t.zoneBy });

/**
 * The form after Discard: the tariff as read now, as the draft and as the base. A later save then sends only what is
 * changed after the Discard - with the old base kept, a field another manager changed meanwhile differed from it and
 * the form's copy of it was written back over their newer one.
 */
export const discardedHeader = (t: TariffHeaderDraft): { draft: TariffHeaderDraft; base: TariffHeaderDraft } => ({ draft: tariffHeaderOf(t), base: tariffHeaderOf(t) });
