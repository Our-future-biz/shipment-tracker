import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { linesTogether } from "./chargesToBill";
import { sellingLineReference } from "./lineSettlement";

// "Invoiced" on a money line of the release gates, naming a selling line of the job (Test Council
// S4-Q2, answer b): "invoiced: xx" took any two characters and was never checked against Invoicing.
// The tick dialog lists the job's selling lines; the one picked is read here, from Invoicing, so the
// note says what the job really bills - and a line that is not the job's is refused.
// Review B-M5: a job that has selling lines takes a picked line only (a typed invoice number is a
// manager's, or for a record with no job); and a tick on the record's own storage charge settles
// the days that line bills, not whatever the clock shows.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CANNOT_ASK = "Invoicing could not be asked which lines the job has — try again in a moment";

/** A selling line picked for the tick. */
export interface PickedSellingLine {
  /** As the tick keeps it ("Warehouse storage WCZ…: 5 days — 1,100 CZK"). */
  reference: string;
  /** The warehouse charge the line was accepted from ("warehouse:<gate record id>:<charge>"); "" for the job's other lines. */
  ref: string;
  /** What the job's lines of that charge bill together (the storage charge: its days, those added after an invoice too). */
  qty: number;
}

/** The job's selling line `sellingId`; refused when it is not a line of the job, or Invoicing can't be asked (in our words, review minor 9). */
export async function pickedSellingLine(shipmentId: string | null | undefined, sellingId: string): Promise<PickedSellingLine> {
  if (!shipmentId) throw APIError.failedPrecondition("This record has no job — name the invoice instead");
  if (!UUID.test(sellingId)) throw APIError.invalidArgument("Not a selling line");
  let read: Awaited<ReturnType<typeof invoicing._internalWarehouseChargeList>>;
  try {
    read = await invoicing._internalWarehouseChargeList({ shipmentId });
  } catch (err) {
    log.warn(err, "warehouse: the job's selling lines could not be read for the picked line", { shipmentId });
    throw APIError.unavailable(CANNOT_ASK);
  }
  const own = read.lines.find((l) => l.sellingId === sellingId);
  if (own) return { reference: sellingLineReference(own), ref: own.ref, qty: linesTogether(read.lines.filter((l) => l.ref === own.ref))?.qty ?? own.qty };
  const other = (read.others ?? []).find((l) => l.sellingId === sellingId);
  if (!other) throw APIError.failedPrecondition("That selling line is not on the job any more — reload and pick again");
  return { reference: sellingLineReference(other), ref: "", qty: 0 };
}

/**
 * How many selling lines the record's job has, for a typed invoice number (lineSettlement
 * typedReferenceRefusal); null for a record with no job, and when Invoicing can't be asked - the
 * typed number is then taken as before, never refused for a read that failed.
 */
export async function jobSellingLineCount(shipmentId: string | null | undefined): Promise<number | null> {
  if (!shipmentId) return null;
  try {
    const read = await invoicing._internalWarehouseChargeList({ shipmentId });
    return read.lines.length + (read.others ?? []).length;
  } catch (err) {
    log.warn(err, "warehouse: the job's selling lines could not be counted for a typed invoice number; taken as before", { shipmentId });
    return null;
  }
}
