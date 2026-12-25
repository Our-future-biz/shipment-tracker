import { asc, type SQL } from "drizzle-orm";
import type { Tx } from "../db/db";
import { masterJobTable } from "../schemas/masterJob.schema";
import { shipmentTable } from "../schemas/shipment.schema";

// A write of many rows at once locks them first, in the one order everybody keeps - master jobs before shipments, each
// by its id (masterJobRepository.turn) - so two such writes wait for each other and never lock each other out.

/** Holds the master jobs a write of many will change. */
export const lockMasterJobs = (tx: Tx, where: SQL | undefined) =>
  tx.select({ id: masterJobTable.id }).from(masterJobTable).where(where).orderBy(asc(masterJobTable.id)).for("update");

/** Holds the shipments a write of many will change; after the master jobs, when it changes both. */
export const lockShipments = (tx: Tx, where: SQL | undefined) =>
  tx.select({ id: shipmentTable.id }).from(shipmentTable).where(where).orderBy(asc(shipmentTable.id)).for("update");

/** The same order for rows written one by one: by the id, as Postgres orders uuids. */
export const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
