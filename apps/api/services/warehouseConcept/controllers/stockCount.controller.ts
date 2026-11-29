import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { StockCountItem } from "../interfaces/stock.interfaces";
import { stockCountService as svc } from "../services/stockCount.service";

// A stock count of a zone on the phone (Owl Council 2, W13): start one (or open the zone's count under
// way), scan each label with the place it stands in, finish it - the places found go onto the stock
// lines, and what is missing stays listed. Always the caller's company.

export const stockCountList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/stock-counts" },
  async (): Promise<{ data: StockCountItem[] }> => ({ data: await svc.list(getAuthData()!.companyID) }),
);

export const stockCountStart = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/stock-counts" },
  async ({ zone }: { zone: string & MaxLen<20> }): Promise<StockCountItem> => {
    const { companyID, userID } = getAuthData()!;
    return svc.start(companyID, userID, zone);
  },
);

export const stockCountGet = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/stock-counts/:id" },
  async ({ id }: { id: string }): Promise<StockCountItem> => svc.get(id, getAuthData()!.companyID),
);

interface StockCountScanRequest {
  id: string;
  /** What the label says, or what was typed. */
  code: string & MaxLen<64>;
  /** The gate record the phone read the label as, when it found one. */
  movementId?: string | null;
  /** The place it stands in: its recorded place confirmed, or the place it really is in (at most 100 characters, as the receipt and the tally keep it). */
  location: string & MaxLen<100>;
}

export const stockCountScan = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/stock-counts/:id/scan" },
  async ({ id, code, movementId, location }: StockCountScanRequest): Promise<StockCountItem> => {
    const { companyID, userID } = getAuthData()!;
    return svc.scan(id, companyID, userID, { code, movementId, location });
  },
);

export const stockCountFinish = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse-concept/stock-counts/:id/finish" },
  async ({ id }: { id: string }): Promise<StockCountItem> => {
    const { companyID, userID } = getAuthData()!;
    return svc.finish(id, companyID, userID);
  },
);
