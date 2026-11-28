import { APIError } from "encore.dev/api";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentRepository } from "../repositories/shipment.repository";

// Lines copied from a quote that Trucking's own lines replaced in the job's Costs Breakdown (Review 3, M1): the
// estimate of a road leg goes when a consignment or a trip prices the leg - and the job's history says so, line by
// line, with who caused it, so no charge leaves a job unseen. Told by Trucking after its push; sent at least once.

/** The history field these lines are kept under (labelled in lib/shipmentHistory). */
export const QUOTE_LINE_REPLACED_FIELD = "quoteLineReplacedByTrucking";
export const QUOTE_LINES_REPLACED_MAX = 200;

export interface ReplacedQuoteLine {
  /** The Costs Breakdown row that was taken away: the same row told again writes nothing more */
  id: string;
  side: "selling" | "buying";
  quoteNumber: string;
  description: string;
  amount: number;
  currency: string;
}

const money = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * What the history keeps of a line: "Selling line of quote QCZ…: Fuel surcharge 10 % · 1,000.00 CZK (line 7b0e4d53)".
 * The row's short id ends it: two lines of the same words and amount are two lines of the history, and a line told
 * twice is found by it.
 */
export function replacedLineText(line: ReplacedQuoteLine): string {
  const what = [line.description.trim() || "Line", `${money(line.amount)} ${line.currency}`.trim()].join(" · ");
  return `${line.side === "buying" ? "Buying" : "Selling"} line of quote ${line.quoteNumber.trim() || "?"}: ${what} (line ${line.id.toLowerCase().slice(0, 8)})`;
}

/** What took it away: "Replaced by Trucking's own lines (TCZ2026000012)". */
export const replacedByText = (by: string): string => `Replaced by Trucking's own lines${by.trim() ? ` (${by.trim()})` : ""}`;

/**
 * Writes one history line per replaced quote line, as the user whose change caused the push; a line already in the
 * history (a send repeated) is left. Answers how many were written.
 */
export async function quoteLinesReplacedToJob(actor: Actor, req: { shipmentId: string; by: string; lines: ReplacedQuoteLine[] }): Promise<{ written: number }> {
  if (!isUuid(req.shipmentId)) throw APIError.invalidArgument("Not a shipment id");
  const lines = Array.isArray(req.lines) ? req.lines : [];
  if (lines.length > QUOTE_LINES_REPLACED_MAX) throw APIError.invalidArgument(`At most ${QUOTE_LINES_REPLACED_MAX} lines at once`);
  if (lines.some((l) => !isUuid(l.id) || (l.side !== "selling" && l.side !== "buying"))) throw APIError.invalidArgument("Each line needs its row's id and its side");
  const shipment = await shipmentRepository.getByIdForCompany(req.shipmentId, actor.companyID);
  if (!shipment) throw APIError.notFound("Shipment not found");
  let written = 0;
  for (const line of lines) {
    const was = replacedLineText(line);
    if (await shipmentAuditRepository.hasValue(actor.companyID, shipment.id, QUOTE_LINE_REPLACED_FIELD, was)) continue;
    await shipmentAuditRepository.create({ companyId: actor.companyID, shipmentId: shipment.id, userId: actor.userID, field: QUOTE_LINE_REPLACED_FIELD, oldValue: was, newValue: replacedByText(req.by) });
    written++;
  }
  return { written };
}
