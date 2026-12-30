import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { customsInvoicingService } from "../services/customsInvoicing.service";
import type { CustomsInvoiceLineItem, CustomsInvoiceLineShown, CustomsInvoicingItem } from "../interfaces/interfaces";

// Invoicing tab of a shipment opened in Customs.

interface CustomsInvoicingGetRequest {
  shipmentId: string;
}

export const customsInvoicingGet = api(
  { expose: true, auth: true, method: "GET", path: "/customs-invoicing/:shipmentId" },
  async (req: CustomsInvoicingGetRequest): Promise<CustomsInvoicingItem> => {
    return customsInvoicingService.get(req.shipmentId, getAuthData()!.companyID);
  },
);

interface AddCustomsLineRequest {
  shipmentId: string;
  category?: string & MaxLen<200>;
  currency?: string & MaxLen<3>;
  value?: string & MaxLen<20>;
}

interface CustomsLineResponse {
  line: CustomsInvoiceLineItem;
}

export const customsInvoicingAddLine = api(
  { expose: true, auth: true, method: "POST", path: "/customs-invoicing/:shipmentId/lines" },
  async ({ shipmentId, ...input }: AddCustomsLineRequest): Promise<CustomsLineResponse> => {
    return { line: await customsInvoicingService.addLine(shipmentId, getAuthData()!.companyID, input) };
  },
);

interface UpdateCustomsLineRequest {
  shipmentId: string;
  lineId: string;
  category?: string & MaxLen<200>;
  currency?: string & MaxLen<3>;
  value?: string & MaxLen<20>;
  /**
   * What the page showed of the fields it sends, "" for an empty value: when one holds something else by now,
   * nothing is saved (code aborted). Not stored.
   */
  expected?: CustomsInvoiceLineShown;
}

export const customsInvoicingUpdateLine = api(
  { expose: true, auth: true, method: "PATCH", path: "/customs-invoicing/:shipmentId/lines/:lineId" },
  async ({ shipmentId, lineId, expected, ...input }: UpdateCustomsLineRequest): Promise<CustomsLineResponse> => {
    return { line: await customsInvoicingService.updateLine(shipmentId, lineId, getAuthData()!.companyID, input, expected) };
  },
);

interface DeleteCustomsLineRequest {
  shipmentId: string;
  lineId: string;
}

interface DeleteCustomsLineResponse {
  ok: boolean;
}

export const customsInvoicingDeleteLine = api(
  { expose: true, auth: true, method: "DELETE", path: "/customs-invoicing/:shipmentId/lines/:lineId" },
  async (req: DeleteCustomsLineRequest): Promise<DeleteCustomsLineResponse> => {
    await customsInvoicingService.deleteLine(req.shipmentId, req.lineId, getAuthData()!.companyID);
    return { ok: true };
  },
);

interface SetIssuedInvoiceNumberRequest {
  shipmentId: string;
  issuedInvoiceNumber: string & MaxLen<100>;
  /** The number the page showed: when it is another one by now, nothing is saved (code aborted). Not stored. */
  expected?: string;
}

interface SetIssuedInvoiceNumberResponse {
  issuedInvoiceNumber: string;
  /** Job numbers of other shipments with the same number (a few of them): a warning only. */
  numberAlsoOn: string[];
}

export const customsInvoicingSetNumber = api(
  { expose: true, auth: true, method: "PUT", path: "/customs-invoicing/:shipmentId/number" },
  async (req: SetIssuedInvoiceNumberRequest): Promise<SetIssuedInvoiceNumberResponse> => {
    const companyId = getAuthData()!.companyID;
    return customsInvoicingService.setIssuedInvoiceNumber(req.shipmentId, companyId, req.issuedInvoiceNumber, req.expected);
  },
);

interface SetCustomsCurrencyRequest {
  shipmentId: string;
  /** The one currency the invoice's total is in */
  currency: string & MaxLen<3>;
  /** The currency the page showed: when it is another one by now, nothing is saved (code aborted). Not stored. */
  expected?: string;
}

interface SetCustomsCurrencyResponse {
  currency: string;
}

export const customsInvoicingSetCurrency = api(
  { expose: true, auth: true, method: "PUT", path: "/customs-invoicing/:shipmentId/currency" },
  async (req: SetCustomsCurrencyRequest): Promise<SetCustomsCurrencyResponse> =>
    customsInvoicingService.setCurrency(req.shipmentId, getAuthData()!.companyID, req.currency, req.expected),
);
