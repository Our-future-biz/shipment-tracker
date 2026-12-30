import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { MasterJobCarrierPapers, MasterJobFilings } from "../interfaces/interfaces";
import { masterJobCarrierPapersService } from "../services/masterJobCarrierPapers.service";
import { masterJobFilingsService as service } from "../services/masterJobFilings.service";

/** A master job's filings (VGM, SI, AMS, ISF): each one's deadline and whether it was marked as sent. */
export const masterJobFilings = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/filings" },
  async ({ masterJobId }: { masterJobId: string }): Promise<MasterJobFilings> => service.get(masterJobId, getAuthData()!),
);

interface MasterJobFilingRequest {
  masterJobId: string;
  /** vgmClosing | siClosing | amsDeadline | isfDeadline */
  filing: string;
}

/** Marks a filing as sent, once for every shipment in the box; answers the filings as they are now. */
export const masterJobFilingSent = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/filings/:filing" },
  async ({ masterJobId, filing }: MasterJobFilingRequest): Promise<MasterJobFilings> => {
    await service.markSent(masterJobId, getAuthData()!, filing);
    return service.get(masterJobId, getAuthData()!);
  },
);

/** Takes a mark back (`markId`: the one the page showed); answers the filings as they are now. */
export const masterJobFilingTakeBack = api(
  { expose: true, auth: true, method: "DELETE", path: "/master-jobs/:masterJobId/filings/:filing/marks/:markId" },
  async ({ masterJobId, filing, markId }: MasterJobFilingRequest & { markId: string }): Promise<MasterJobFilings> => {
    await service.takeBack(masterJobId, getAuthData()!, filing, markId);
    return service.get(masterJobId, getAuthData()!);
  },
);

/** What the shipping instruction, the VGM list and the cargo manifest for the carrier are made from. */
export const masterJobCarrierPapers = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/carrier-papers" },
  async ({ masterJobId }: { masterJobId: string }): Promise<MasterJobCarrierPapers> => masterJobCarrierPapersService.get(masterJobId, getAuthData()!.companyID),
);
