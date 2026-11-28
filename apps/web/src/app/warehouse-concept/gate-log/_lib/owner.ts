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
