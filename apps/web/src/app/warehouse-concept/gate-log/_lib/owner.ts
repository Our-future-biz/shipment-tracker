// The Shipment Owner of a gate record is a user of the company, stored and shown by e-mail
// (owner decision 26 Oct 2026). Walk-ins used to get the text below as their owner; it is now
// only the empty field's hint, and an older record holding it reads as nobody.

export const NOTIFY_OPS_HINT = "— notify ops";

/** The Shipment Owner as shown and edited: the old walk-in placeholder counts as empty. */
export const shipmentOwnerOf = (value: string | null | undefined): string => {
  const v = value ?? "";
  return v === NOTIFY_OPS_HINT ? "" : v;
};

/**
 * The Shipment Owner resolves the record's exception holds, so changing it is a manager's on a record linked to
 * a shipment (it follows the shipment's Person in Charge) and on any record with an open exception hold (Test
 * Council S3-02). The server refuses the same (api warehouseConcept services/releaseLines ownerChangeRefusal).
 */
export const ownerChangeNeedsManager = (m: { shipmentId?: string | null; exceptions?: readonly { status: string }[] }): boolean =>
  !!m.shipmentId || (m.exceptions ?? []).some((e) => e.status === "open");

/** Why a user who is not a manager sees the owner read-only. */
export const ownerManagerHint = (m: { shipmentId?: string | null }): string =>
  m.shipmentId ? "Follows the shipment's Person in Charge — a manager changes it" : "A manager changes it while an exception hold is open";

/** Hint of an empty Shipment Owner: an unlinked record (a walk-in) waits for ops to name one. */
export const shipmentOwnerHint = (m: { warehouseTaskId: string | null }): string => (m.warehouseTaskId ? "—" : NOTIFY_OPS_HINT);

/**
 * Who may resolve an exception hold (the server's holdResolveRefusal, api warehouseConcept services/releaseLines.ts):
 * a manager, or the record's Shipment Owner (stored by e-mail, any case).
 */
export const mayResolveHold = (c: { isManager: boolean; userEmail: string | null | undefined; shipmentOwner: string | null | undefined }): boolean => {
  if (c.isManager) return true;
  const owner = shipmentOwnerOf(c.shipmentOwner).trim().toLowerCase();
  return !!owner && owner === (c.userEmail ?? "").trim().toLowerCase();
};

/** Shown instead of "Resolve…" to anyone else; `owner` is the owner's name or e-mail. */
export const resolveHoldHint = (owner: string): string =>
  owner ? `Resolved by the Shipment Owner (${owner}) or a manager` : "Resolved by the Shipment Owner or a manager — this record has no Shipment Owner yet";
