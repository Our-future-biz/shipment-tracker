import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import { quoteLinesReplacedToJob } from "../services/truckingQuoteLines.service";

interface ReplacedQuoteLineRequest {
  /** The Costs Breakdown row that was taken away: the same row sent again writes nothing more */
  id: string;
  side: "selling" | "buying";
  quoteNumber: string & MaxLen<100>;
  description: string & MaxLen<500>;
  amount: number;
  currency: string & MaxLen<10>;
}

interface TruckingQuoteLinesReplacedRequest {
  shipmentId: string;
  /** What replaced them, in words: the consignment (TCZ…) or the trip (LCZ…) */
  by: string & MaxLen<100>;
  lines: ReplacedQuoteLineRequest[];
}

interface TruckingQuoteLinesReplacedResponse {
  /** How many history lines were written (0 when all were told before) */
  written: number;
}

/**
 * Internal API of the trucking service (Review 3, M1): the lines copied from a quote that Trucking's own lines
 * replaced in the job's Costs Breakdown, each written into the job's history as the user whose change caused it.
 * Delivered at least once: a line told before is not written again.
 */
export const _internalTruckingQuoteLinesReplaced = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/trucking-quote-lines-replaced" },
  async (req: TruckingQuoteLinesReplacedRequest): Promise<TruckingQuoteLinesReplacedResponse> => quoteLinesReplacedToJob(requireRole(), req),
);
