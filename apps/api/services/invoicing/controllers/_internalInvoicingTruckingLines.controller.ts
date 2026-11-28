import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { truckingLinesService } from "../services/truckingLines.service";
import type { TruckingCostLine, TruckingLinesResult } from "../interfaces/interfaces";

interface TruckingLinesRequest {
  shipmentId: string;
  /** The set: "trucking:consignment|trip|leg|internal|exception|trip-charges|recharge:<id>" or "trucking:trip:<id>:job:<id>" (utils/truckingLines checkSourceRef) */
  sourceRef: string;
  buying: TruckingCostLine[];
  selling: TruckingCostLine[];
  /** The description of a difference line when the selling set is kept (default "Price change after invoice") */
  differenceLabel?: string;
}

/**
 * Internal API of the trucking service: replaces the Costs Breakdown rows a consignment or trip
 * keeps on its job (soft delete + insert in one transaction). Selling rows already on an issued
 * invoice are kept as they are and counted in the answer; the difference to the new lines is
 * added as its own line ("<sourceRef>:diff:<n>") and answered. Empty lists remove the rows. The quote's
 * lines the set replaced are answered too (replacedQuoteLines), for the job's history.
 */
export const _internalInvoicingTruckingLines = api(
  { expose: false, auth: true, method: "PUT", path: "/internal/invoicing/trucking-lines" },
  async (req: TruckingLinesRequest): Promise<TruckingLinesResult> => {
    return truckingLinesService.replace(getAuthData()!.companyID, req);
  },
);
