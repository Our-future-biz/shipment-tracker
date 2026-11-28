import log from "encore.dev/log";
import { warehouseConcept } from "~encore/clients";
import type { WarehouseFact } from "../lib/coLoadingWarehouseRule";

/**
 * What the warehouse says of these shipments' cargo, for Co-Loading's own rules (Test Council S5-05,
 * S5-06) - read only, as the Warehouse column of Linked shipments reads it. Empty for a company that
 * does not work in Warehouse Concept (its records there are a prototype's: Co-Loading then behaves
 * exactly as before), and when the warehouse does not answer: a roll or a Departed step is never
 * failed because the warehouse could not be asked.
 */
export async function warehouseFactsOf(shipmentIds: readonly string[]): Promise<Map<string, WarehouseFact>> {
  const ids = [...new Set(shipmentIds)];
  if (ids.length === 0) return new Map();
  try {
    const { states, switched } = await warehouseConcept._internalWarehouseStates({ shipmentIds: ids });
    if (!switched) return new Map();
    return new Map(states.map((s) => [s.shipmentId, { shipmentId: s.shipmentId, ref: s.ref, box: s.box ?? null, stillAtHub: s.stillAtHub === true }]));
  } catch (err) {
    log.warn(err, "co-loading: the warehouse could not be asked about shipments before a roll or a departure");
    return new Map();
  }
}
