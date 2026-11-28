import { isUncheckedPayload, overrideOfPayload } from "./releasePayment";

// What a voided stamp leaves on its shipment, in words (services/gateAdmin voidStamp). The day the stamp's own
// update wrote is taken back by the gate (voidTakeBack, Test Council S3-04); what is left for the record's
// "Shipment may need correcting" line and the manager's notice is what the gate cannot take back - a day written
// before the outbox kept what it sent, a plate, and a release on prepayment recorded from the stamp (or its
// "Prepayment not checked" line), which stays in the shipment's history and on its Tracking tab.

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

// An "override" row of the outbox that reached the shipment, in words: the release on prepayment recorded with its
// reason, or the "Prepayment not checked" line (P17).
function noteWords(payload: Record<string, string>): string {
  if (isUncheckedPayload(payload)) return `the line "Prepayment not checked" noted from this stamp`;
  const reason = overrideOfPayload(payload).reason.trim();
  return `the release on prepayment recorded from this stamp${reason ? ` (reason: ${clip(reason, 120)})` : ""}`;
}

/**
 * What a voided stamp left on the shipment, for the record's "Shipment may need correcting" line and the notice
 * the manager sees; null when it left nothing. `dateSet`: its date reached the shipment (or a stamp from before
 * the outbox wrote it); `sending`: it was on its way at the moment of the void; `notes`: the payloads of its
 * "override" rows sent - a release on prepayment recorded, or "Prepayment not checked"; `takesBack`: the company
 * works in Warehouse Concept, where a day that lands after the void is taken back (else nothing is changed).
 */
export function mayNeedCorrectingDetail(
  what: string,
  left: { dateSet: boolean; sending: boolean; notes: Record<string, string>[]; takesBack?: boolean },
): { detail: string; notice: string } | null {
  const notes = left.notes.map(noteWords);
  const stays = notes.length ? `${notes.join("; ")} ${notes.length > 1 ? "stay" : "stays"} in its history and on its Tracking tab` : "";
  if (left.sending || left.dateSet) {
    // `takesBack`: the company works in Warehouse Concept, so a day that lands after the void is taken back by the gate.
    const landing = left.sending && !!left.takesBack;
    const date = landing
      ? `its ${what} was being sent from this stamp at the moment of the void — if it reaches the shipment, the gate takes it back`
      : left.sending
        ? `its ${what} was being sent from this stamp at the moment of the void and is not changed back — check it in Shipments`
        : `its ${what} was set from this stamp and is not changed back — correct it in Shipments if needed`;
    return {
      detail: stays ? `${date}; ${stays}` : date,
      notice: landing
        ? `The shipment's ${what} was being sent from this stamp at the moment of the void — if it reaches the shipment, the gate takes it back${stays ? `; ${stays}` : ""}.`
        : `The shipment is not changed back — its ${what} was (or is being) set from this stamp${stays ? `, and ${stays}` : ""}. Check it in Shipments and correct it if needed.`,
    };
  }
  if (!stays) return null;
  // A line of the shipment's history is nobody's to correct: said as it is, not "correct it in Shipments" (Test Council S3-04).
  return {
    detail: `${stays} — the void does not take that back`,
    notice: `The void does not take this back: ${stays}.`,
  };
}
