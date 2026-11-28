import log from "encore.dev/log";
import { warehouseConcept } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";

/** What the customer's page says of the cargo in our warehouse. */
export interface CustomerWarehouseWord {
  /** "Ready for pick-up": the customer's driver can come. */
  pickupReady: boolean;
  /** "Your cargo is in our warehouse", with no call to collect it. */
  inWarehouse: boolean;
}

/** One warehouse state as the customer's page reads it. */
export interface CustomerWarehouseState {
  state: string;
  collection?: string;
  payment?: string;
}

/**
 * The customer's word from the warehouse's state. Pure.
 * - Ready for pick-up (Owl Council 2, S9) only when the lines are clear, the release's prepayment
 *   stop was asked and is clear (Test Council S5-01: never "ready" on an unpaid prepayment job, or
 *   on an unknown), and the shipment says the customer collects (S5-02: cargo we deliver ourselves,
 *   or cargo nobody said who collects, is never asked for a haulier and a plate).
 * - Otherwise, while the cargo is received and has not left: "in our warehouse", nothing more.
 */
export function customerWarehouseWord(s: CustomerWarehouseState | undefined, switched: boolean): CustomerWarehouseWord {
  if (!switched || !s) return { pickupReady: false, inWarehouse: false };
  const pickupReady = s.state === "ready" && s.payment === "clear" && s.collection === "customer";
  return { pickupReady, inWarehouse: !pickupReady && (s.state === "ready" || s.state === "received") };
}

/**
 * What the shipment's cargo is in the company's warehouse, for the customer's page. Read from
 * Warehouse Concept only once the company works in it live (switched, its cut-over day come): a
 * prototype's records never reach a customer. Asked as the company's service identity - the
 * customer's page has no login. Not knowing is "not ready": the page is never failed for it.
 */
export async function pickupReadyOf(shipmentId: string, companyId: string): Promise<CustomerWarehouseWord> {
  try {
    const { states, switched } = await warehouseConcept._internalWarehouseStates({ shipmentIds: [shipmentId], checkPayment: true }, { authData: await serviceActor(companyId) });
    return customerWarehouseWord(
      states.find((s) => s.shipmentId === shipmentId),
      switched,
    );
  } catch (err) {
    log.warn(err, "customer page: the warehouse state not read", { shipmentId });
    return { pickupReady: false, inWarehouse: false };
  }
}
