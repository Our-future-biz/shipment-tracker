import { sql } from "drizzle-orm";

/** Takes the shipment's write turn until the transaction ends: two writes of one shipment wait for each other (shipmentRepository.writeTurn, masterJobRepository.turn). */
export const shipmentWriteLock = (companyId: string, shipmentId: string) => sql`select pg_advisory_xact_lock(hashtext(${`shipments-write:${companyId}:${shipmentId}`}))`;
