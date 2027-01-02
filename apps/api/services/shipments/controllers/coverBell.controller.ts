import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { CoverMasterJobNotice, CoverNotesNotice } from "../interfaces/interfaces";
import { coverBellService } from "../services/coverBell.service";

interface CoverNotesForMeResponse {
  notices: CoverNotesNotice[];
  masterJobs: CoverMasterJobNotice[];
}

// The bell: shipments and master jobs somebody else made the user the Handled By or Holiday Cover of, the shipments with
// their open to-dos if any, in one answer (titles included), until the user opens the line or the shipment's Notes To-Do tab.
export const coverNotesForMe = api(
  { expose: true, auth: true, method: "GET", path: "/shipment-notes/for-me" },
  async (): Promise<CoverNotesForMeResponse> => {
    const { companyID, userID } = getAuthData()!;
    return coverBellService.forMe(companyID, userID);
  },
);

// The Notes To-Do tab was opened: the bell no longer lists the shipment for this user.
export const coverNotesMarkRead = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/notes/read" },
  async ({ shipmentId }: { shipmentId: string }): Promise<{ ok: boolean }> => {
    const { companyID, userID } = getAuthData()!;
    await coverBellService.markRead(shipmentId, companyID, userID);
    return { ok: true };
  },
);

interface CoverNotesMarkAllReadRequest {
  /** The shipments of the line, at most as many as the bell lists. */
  shipmentIds: string[] & MaxLen<1000>;
  /** The master jobs of the line. */
  masterJobIds?: string[] & MaxLen<1000>;
}

// The bell's line was opened - of one shipment, or of a whole hand-over: it is no longer listed for this user.
export const coverNotesMarkAllRead = api(
  { expose: true, auth: true, method: "POST", path: "/shipment-notes/read" },
  async ({ shipmentIds, masterJobIds = [] }: CoverNotesMarkAllReadRequest): Promise<{ ok: boolean }> => {
    const { companyID, userID } = getAuthData()!;
    await coverBellService.markAllRead(shipmentIds, masterJobIds, companyID, userID);
    return { ok: true };
  },
);
