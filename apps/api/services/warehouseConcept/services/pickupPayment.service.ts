import log from "encore.dev/log";
import { shipmentOutboxRepository } from "../repositories/shipmentOutbox.repository";
import { pickupPaymentOf, type PickupPayment } from "./pickupReady";
import { gateReleaseVerdict, releasedInShipments } from "./releasePayment";

/**
 * Whether the WH release's prepayment stop would let this record's cargo go to a plain user with no
 * reason (Test Council S5-01): the release's own verdict, so "nothing priced", the Customer Database
 * fallback and a job Shipments released already (Y6) are judged exactly as the gate judges them.
 * Nothing is written, and no approval is used. Not knowing is "unchecked", never "clear".
 */
export async function pickupPayment(m: { id: string; shipmentId: string; companyId: string }): Promise<PickupPayment> {
  try {
    const gateDays = await shipmentOutboxRepository.sentReleasedDays(m.companyId, m.id, m.shipmentId);
    // Released in Shipments already: the gate neither stops it again nor asks the money.
    if (await releasedInShipments(m.shipmentId, gateDays)) return "clear";
    const { check, verdict, unchecked } = await gateReleaseVerdict(m.shipmentId, "user", undefined);
    return pickupPaymentOf(verdict, !!check, !!unchecked);
  } catch (err) {
    log.warn(err, "warehouse: the payment of a pick-up could not be read", { movementId: m.id });
    return "unchecked";
  }
}
