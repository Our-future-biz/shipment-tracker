import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { TrackingBellNotice } from "../interfaces/interfaces";
import { customerNoticeService } from "../services/customerNotice.service";
import { trackingBellService } from "../services/trackingBell.service";

// The bell: moved dates, dates to confirm, and what the customer was told that no longer holds.
export const trackingBellNotices = api(
  { expose: true, auth: true, method: "GET", path: "/shipment-alerts/tracking" },
  async (): Promise<{ notices: TrackingBellNotice[] }> => {
    const { companyID, userID } = getAuthData()!;
    return { notices: await trackingBellService.notices(companyID, userID) };
  },
);

// The Tracking tab was opened: what the bell says about this shipment is no longer new.
export const trackingMarkRead = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/read" },
  async ({ shipmentId }: { shipmentId: string }): Promise<{ ok: boolean }> => {
    const { companyID, userID } = getAuthData()!;
    await trackingBellService.markRead(shipmentId, companyID, userID);
    return { ok: true };
  },
);

// A bell line about several shipments of a master job was opened: what the bell says about them is no longer new.
export const trackingMarkManyRead = api(
  { expose: true, auth: true, method: "POST", path: "/shipment-alerts/tracking/read" },
  async ({ shipmentIds }: { shipmentIds: string[] & MaxLen<500> }): Promise<{ ok: boolean }> => {
    const { companyID, userID } = getAuthData()!;
    await trackingBellService.markManyRead(shipmentIds, companyID, userID);
    return { ok: true };
  },
);

interface CustomerNoticeRecordRequest {
  shipmentId: string;
  kind: string & MinLen<1>;
  channel: string & MinLen<1>;
  // MaxLen counts bytes and a Czech letter takes two: the limits in characters are the service's.
  toldTo?: string & MaxLen<2000>;
  subject?: string & MaxLen<2000>;
  note?: string & MaxLen<4000>;
  /** The checklist tick this notice comes with. */
  taskKey?: string;
  /** The dates the message gave (YYYY-MM-DD, null for none); left out: the job's dates as they stand. */
  dates?: { etaPod: string | null; etaWarehouse: string | null; plannedDelivery: string | null };
  /** Which of those dates were in the message, for the customer's Communication log: "etaPod", "etaWarehouse", "plannedDelivery"; left out: all of them. */
  datesInMessage?: ("etaPod" | "etaWarehouse" | "plannedDelivery")[];
  /** Who was told: "customer" (also when left out) or "consignee", whose Communication log then keeps it. */
  party?: string;
  /** The id of the notice the person was shown as telling the customer the same already, "" for none: another one by now refuses it (aborted, with `alreadyTold`). Left out: nothing is asked. */
  seenTold?: string;
}

// Somebody says the customer was told, with a copy of the dates told. Open to any user:
// none of the shipment's details change. An arrival notice, a draft sent or a B/L provided ticks
// its task on the job's checklist: the one taskKey names, else the one of the job's Trade Direction.
// `notLogged`: the job number, when the notice did not reach the customer's Communication log; left out otherwise.
export const customerNoticeRecord = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/customer-notices" },
  async ({ shipmentId, ...input }: CustomerNoticeRecordRequest): Promise<{ id: string; notLogged?: string }> => {
    const { companyID, userID } = getAuthData()!;
    const row = await customerNoticeService.record(shipmentId, companyID, userID, input);
    return row.notLogged ? { id: row.id, notLogged: row.notLogged } : { id: row.id };
  },
);
