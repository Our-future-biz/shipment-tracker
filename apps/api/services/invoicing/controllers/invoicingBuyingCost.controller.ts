import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { invoicingService } from "../services/invoicing.service";
import type { BuyingCostInput, BuyingWas, InvoiceCostItem } from "../interfaces/interfaces";

// Buying costs as free lines of the Costs Breakdown (mockup: "Add buying cost"). The older
// per-category invoicingUpsertCost stays for document reading.

interface AddBuyingRequest extends BuyingCostInput {
  shipmentId: string;
  /** a UUID the page gives the new line: sent again after a lost answer, no second line is added */
  lineId?: string;
}

interface BuyingResponse {
  cost: InvoiceCostItem;
}

export const invoicingAddBuyingCost = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/buying" },
  async ({ shipmentId, lineId, ...input }: AddBuyingRequest): Promise<BuyingResponse> => {
    return { cost: await invoicingService.addBuyingCost(shipmentId, getAuthData()!.companyID, input, getAuthData()!.userID, lineId) };
  },
);

interface UpdateBuyingRequest {
  shipmentId: string;
  costId: string;
  category?: string;
  description?: string;
  vendor?: string & MaxLen<300>;
  estQty?: string;
  estAmount?: string;
  estCurrency?: string;
  realQty?: string;
  realAmount?: string;
  realCurrency?: string;
  /** what the quantity counts ("km", "pallet") */
  unit?: string;
  invoiceNumber?: string;
  received?: boolean;
  /** the day the received invoice was paid, yyyy-mm-dd; "" takes it back */
  paidOn?: string;
  /** a Customer Database company id; "" clears it */
  haulierId?: string;
  /** the Customer Database supplier the vendor names; "" clears it (a vendor typed by hand) */
  supplierCustomerId?: string;
  /** position in the list (undo / re-insert keeps a line where it was) */
  sortOrder?: number;
  /** the other changed parts as the page showed them: the save is refused when someone else changed one meanwhile */
  was?: BuyingWas;
  /** the line's real cost as the page last loaded it ("" for none): a save of the real cost is refused when it changed meanwhile (mock test run F1) */
  realQtyWas?: string;
  realAmountWas?: string;
  realCurrencyWas?: string;
}

export const invoicingUpdateBuyingCost = api(
  { expose: true, auth: true, method: "PATCH", path: "/invoicing/:shipmentId/buying/:costId" },
  async ({ shipmentId, costId, ...input }: UpdateBuyingRequest): Promise<BuyingResponse> => {
    return { cost: await invoicingService.updateBuyingCost(costId, getAuthData()!.companyID, shipmentId, input, getAuthData()!.userID) };
  },
);

interface DeleteBuyingRequest {
  shipmentId: string;
  costId: string;
}

interface DeleteBuyingResponse {
  ok: boolean;
}

export const invoicingDeleteBuyingCost = api(
  { expose: true, auth: true, method: "DELETE", path: "/invoicing/:shipmentId/buying/:costId" },
  async (req: DeleteBuyingRequest): Promise<DeleteBuyingResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    await invoicingService.deleteBuyingCost(req.costId, companyID, req.shipmentId, userID, false, role);
    return { ok: true };
  },
);

interface RestoreBuyingRequest {
  shipmentId: string;
  costId: string;
  /** position in the list it comes back at (undo keeps a line where it was) */
  sortOrder?: number;
}

// Undo of a delete: the line comes back as it was (when its invoice was received, its payment), not as a new one.
export const invoicingRestoreBuyingCost = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/buying/:costId/restore" },
  async ({ shipmentId, costId, sortOrder }: RestoreBuyingRequest): Promise<BuyingResponse> => {
    return { cost: await invoicingService.restoreBuyingCost(costId, getAuthData()!.companyID, shipmentId, sortOrder, getAuthData()!.userID) };
  },
);
