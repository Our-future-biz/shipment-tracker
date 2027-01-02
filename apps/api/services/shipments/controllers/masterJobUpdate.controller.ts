import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { masterJobService } from "../services/masterJob.service";
import type { MasterJobItem } from "../interfaces/interfaces";

/** A master job's fields a person fills in, on a save and on a new one (masterJobCreate); its Master B/L comes apart. */
export interface MasterJobFields {
  freightMode?: string;
  tradeDirection?: string;
  incotermOrigin?: string;
  incotermDestination?: string;
  bookingNumber?: string;
  closingDate?: string;
  destination?: string;
  shipper?: string;
  shipperId?: string | null;
  consignee?: string;
  consigneeId?: string | null;
  pcs?: string;
  typeOfPackages?: string;
  totalWeightTons?: string;
  totalVolumeCbm?: string;
  loadType?: string;
  serviceName?: string;
  shippingLine?: string;
  pol?: string;
  pod?: string;
  hub?: string;
  estimatedDeparture?: string;
  estimatedArrival?: string;
  actualDeparture?: string;
  actualArrival?: string;
  etaWarehouse?: string;
  equipment?: string;
  vgmClosing?: string;
  siClosing?: string;
  closingTime?: string;
  vgmClosingTime?: string;
  siClosingTime?: string;
  amsDeadline?: string;
  amsDeadlineTime?: string;
  isfDeadline?: string;
  isfDeadlineTime?: string;
  releaseReference?: string;
  releaseDepot?: string;
  redeliveryReference?: string;
  redeliveryDepot?: string;
  supplierPic?: string;
  masterBolType?: string;
  vessel?: string;
  voyage?: string;
  /** The carrier's release of the Master B/L, each "YYYY-MM-DD"; "" clears it. Not copied onto the shipments. */
  originalsReceivedDate?: string;
  telexReleaseReceivedDate?: string;
  deliveryOrderDate?: string;
  /** A user of the company by e-mail, "" for nobody. */
  personInCharge?: string;
  holidayCover?: string;
}

interface MasterJobUpdateRequest extends MasterJobFields {
  masterJobId: string;
  masterBolNumber?: string;
  /**
   * The values the user saw when they chose what to write (a document's review): field name to value, ""
   * for an empty one. Only fields this request sends are asked about. When one holds another value by now
   * nothing is saved: code aborted, details { changed: [{ field, now }] }. Not stored.
   */
  expected?: Record<string, string>;
  /** The values were read off a document: a blank one is left out, so it never clears what is stored. Not stored. */
  fromReading?: boolean;
  /**
   * The user was told that another live master job has this Master B/L and wants it on this one too. Without it such a
   * save is refused, nothing saved: code failed_precondition, details { duplicateMasterBol: { id, mczNumber } }. Not stored.
   */
  confirmDuplicateMasterBol?: boolean;
  /**
   * The user was told which containers are not on a shipment they are assigned to, and makes it a Full Load all the same.
   * Without it such a save is refused, nothing saved: code failed_precondition, details { missingOnShipments }. Not stored.
   */
  confirmMissingContainers?: boolean;
}

interface MasterJobUpdateResponse {
  masterJob: MasterJobItem;
}

// Saves MBL details; the synced ones are written onto every linked shipment too.
export const masterJobUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/master-jobs/:masterJobId" },
  async (req: MasterJobUpdateRequest): Promise<MasterJobUpdateResponse> => {
    const { masterJobId, expected, fromReading, confirmDuplicateMasterBol, confirmMissingContainers, ...data } = req;
    const auth = getAuthData()!;
    return { masterJob: await masterJobService.update(masterJobId, auth.companyID, data, auth.userID, auth, { expected, fromReading, confirmDuplicateMasterBol, confirmMissingContainers }) };
  },
);
