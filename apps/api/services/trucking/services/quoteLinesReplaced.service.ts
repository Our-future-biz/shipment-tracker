import { shipments } from "~encore/clients";
import { consignmentRepository } from "../repositories/consignment.repository";
import type { TruckingOutboxRecord } from "../schemas/truckingOutbox.schema";

// A costs push whose lines took a quote's estimate of the road leg off the job (Review 3, M1): Invoicing answers
// every quote line the set's pushes replaced, and each goes into the job's history - which line, of which quote,
// for how much, replaced by which consignment, under the user whose change caused the push. Nothing leaves a
// job's Costs Breakdown unseen. Invoicing names the lines again on every push of the set and Shipments keeps each
// once, so a push sent twice (or one whose history call failed and is retried) writes nothing twice.

/** A replaced quote line as Invoicing answers it (TruckingLinesResult.replacedQuoteLines). */
export interface ReplacedQuoteLine {
  id: string;
  side: "selling" | "buying";
  quoteNumber: string;
  description: string;
  amount: number;
  currency: string;
}

type ActingAuth = NonNullable<Parameters<typeof shipments._internalTruckingQuoteLinesReplaced>[1]>["authData"];

/** Tells the job's history of the quote lines a costs push replaced; nothing to tell, nothing sent. Throws when Shipments does not take it (the row is sent again). */
export async function tellReplacedQuoteLines(
  row: Pick<TruckingOutboxRecord, "companyId" | "consignmentId" | "shipmentId">,
  lines: ReplacedQuoteLine[] | undefined,
  authData: ActingAuth,
): Promise<number> {
  if (!lines?.length) return 0;
  const c = await consignmentRepository.find(row.companyId, row.consignmentId);
  const { written } = await shipments._internalTruckingQuoteLinesReplaced(
    {
      shipmentId: row.shipmentId,
      by: c?.ref ?? "",
      lines: lines.map((l) => ({ id: l.id, side: l.side, quoteNumber: l.quoteNumber.slice(0, 100), description: l.description.slice(0, 500), amount: l.amount, currency: l.currency.slice(0, 10) })),
    },
    { authData },
  );
  return written;
}
