import { CANCELLED_STATUS } from "./fieldDefaults";
import { needsCustoms } from "./managersCockpitExtra";
import { COMMERCIAL_PAPERWORK, isMasterBill, type ShipmentDocsDownload } from "./shipmentDocsZip";

// The papers of a master job's shipments in one grid (Council Outlay 17, H2), and which of the master job's own papers a
// shipment on it sees (H5). The files are judged as the downloads judge them (lib/shipmentDocsZip), so the grid and the
// ZIP never disagree. Pure.

export const BOOKING_TYPE = "Booking confirmation";
export const MASTER_BILL_TYPE = "Master Bill of Lading";
const CUSTOMS_TYPE = "Customs document";

/**
 * received | declined (customs declined the only ones there) | missing | master (it has no bill of its own and travels
 * under the Master B/L filed on it) | not_needed (cancelled, or customs does not clear it).
 */
export type HousePaperState = "received" | "declined" | "missing" | "master" | "not_needed";

export interface HousePaper {
  state: HousePaperState;
  /** The files that make it so; none for a missing one. */
  fileNames: string[];
}

export interface PaperFile {
  documentType: string;
  customsStatus: string;
  fileName: string;
}

export interface PaperHouse {
  status: string;
  houseBolNumber: string;
  tradeDirection: string;
  department: string;
  mrn: string;
  customsDeadline: string;
  customsProcedure: string;
}

export interface HousePapers {
  bill: HousePaper;
  invoice: HousePaper;
  packingList: HousePaper;
  customs: HousePaper;
}

const NOT_NEEDED: HousePaper = { state: "not_needed", fileNames: [] };
const names = (files: readonly PaperFile[]) => files.map((f) => f.fileName);

/** Every type the grid reads for a download of this kind. */
export const paperTypes = (bill: ShipmentDocsDownload): string[] => [...bill.types, MASTER_BILL_TYPE, ...COMMERCIAL_PAPERWORK.types, CUSTOMS_TYPE];

function reviewed(files: readonly PaperFile[], type: string): HousePaper {
  const own = files.filter((f) => f.documentType === type);
  const good = own.filter((f) => f.customsStatus !== "declined");
  if (good.length > 0) return { state: "received", fileNames: names(good) };
  return own.length > 0 ? { state: "declined", fileNames: names(own) } : { state: "missing", fileNames: [] };
}

function billOf(house: PaperHouse, files: readonly PaperFile[], bill: ShipmentDocsDownload, masterBolNumber: string): HousePaper {
  const isMaster = (f: PaperFile) => f.documentType === MASTER_BILL_TYPE || (!!bill.leavesOutMaster && bill.types.includes(f.documentType) && isMasterBill(f.fileName, masterBolNumber));
  const own = files.filter((f) => bill.types.includes(f.documentType) && !isMaster(f));
  if (own.length > 0) return { state: "received", fileNames: names(own) };
  const master = files.filter(isMaster);
  // As the shipment's own Documents tab has it: with a House B/L number the Master B/L never stands for it.
  if (bill.leavesOutMaster && !house.houseBolNumber.trim() && master.length > 0) return { state: "master", fileNames: names(master) };
  return { state: "missing", fileNames: [] };
}

/** One shipment's papers; `bill`: its transport document as the master job's download has it (houseTransportDocs). */
export function housePapersOf(house: PaperHouse, files: readonly PaperFile[], bill: ShipmentDocsDownload, masterBolNumber: string): HousePapers {
  if (house.status === CANCELLED_STATUS) return { bill: NOT_NEEDED, invoice: NOT_NEEDED, packingList: NOT_NEEDED, customs: NOT_NEEDED };
  const customs = reviewed(files, CUSTOMS_TYPE);
  return {
    bill: billOf(house, files, bill, masterBolNumber),
    invoice: reviewed(files, "Invoice"),
    packingList: reviewed(files, "Packing list"),
    customs: customs.state === "missing" && !needsCustoms(house) ? NOT_NEEDED : customs,
  };
}

/** The types of a master job's files a shipment on it may be shown (sharedWithHouses). */
export const SHARED_TYPES: readonly string[] = [BOOKING_TYPE, MASTER_BILL_TYPE, "Bill of Lading"];

/**
 * Whether a file of the master job is shown on its shipments: the booking and the Master B/L, also one filed as a "Bill of
 * Lading" that is the Master's by its name. No other: a carrier's invoice, or another customer's House B/L, stays there.
 */
export const sharedWithHouses = (file: { documentType: string; fileName: string }, masterBolNumber: string): boolean =>
  file.documentType === "Bill of Lading" ? isMasterBill(file.fileName, masterBolNumber) : SHARED_TYPES.includes(file.documentType);
