import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { invoicingService } from "../services/invoicing.service";
import type { SellingCostInput, SellingCostItem, SellingVatCode, SellingWas } from "../interfaces/interfaces";

interface AddSellingRequest extends SellingCostInput {
  shipmentId: string;
  /** a UUID the page gives the new line: sent again after a lost answer, no second line is added */
  lineId?: string;
}

interface SellingResponse {
  sellingCost: SellingCostItem;
}

export const invoicingAddSellingCost = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/selling" },
  async ({ shipmentId, lineId, ...input }: AddSellingRequest): Promise<SellingResponse> => {
    return { sellingCost: await invoicingService.addSellingCost(shipmentId, getAuthData()!.companyID, input, lineId) };
  },
);

interface UpdateSellingRequest {
  shipmentId: string;
  sellingId: string;
  category?: string;
  description?: string;
  customer?: string;
  qty?: string;
  amount?: string;
  currency?: string;
  invoice?: boolean;
  /** position in the list (undo / re-insert keeps a line where it was) */
  sortOrder?: number;
  /** VAT code on the invoice: S21 | Z69 | RC | OUT; "" = the default by the customer's country and the trade direction */
  vatCode?: SellingVatCode | "";
  /** the changed parts as the page showed them: the save is refused when someone else changed one meanwhile */
  was?: SellingWas;
}

export const invoicingUpdateSellingCost = api(
  { expose: true, auth: true, method: "PATCH", path: "/invoicing/:shipmentId/selling/:sellingId" },
  async ({ shipmentId, sellingId, was, ...input }: UpdateSellingRequest): Promise<SellingResponse> => {
    const auth = getAuthData()!;
    return { sellingCost: await invoicingService.updateSellingCost(sellingId, auth.companyID, shipmentId, input, auth.role, was) };
  },
);

interface DeleteSellingRequest {
  shipmentId: string;
  sellingId: string;
}

interface DeleteSellingResponse {
  ok: boolean;
}

export const invoicingDeleteSellingCost = api(
  { expose: true, auth: true, method: "DELETE", path: "/invoicing/:shipmentId/selling/:sellingId" },
  async (req: DeleteSellingRequest): Promise<DeleteSellingResponse> => {
    await invoicingService.deleteSellingCost(req.sellingId, getAuthData()!.companyID, req.shipmentId);
    return { ok: true };
  },
);

interface RestoreSellingRequest {
  shipmentId: string;
  sellingId: string;
  /** position in the list it comes back at (undo keeps a line where it was) */
  sortOrder?: number;
}

// Undo of a delete: the line comes back as it was (its VAT code, its warehouse charge, when it was added), not as a new one.
export const invoicingRestoreSellingCost = api(
  { expose: true, auth: true, method: "POST", path: "/invoicing/:shipmentId/selling/:sellingId/restore" },
  async ({ shipmentId, sellingId, sortOrder }: RestoreSellingRequest): Promise<SellingResponse> => {
    return { sellingCost: await invoicingService.restoreSellingCost(sellingId, getAuthData()!.companyID, shipmentId, sortOrder) };
  },
);
