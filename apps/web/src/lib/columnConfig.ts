import type { GeoKind } from "./places";
import { CANCELLED_STATUS, LOAD_TYPES, LOAD_TYPE_FILTER_OPTIONS, STATUS_COLORS } from "./enums";
import { customsOverdue } from "./customsDeadline";
import { fold } from "./fold";
import { INCOTERMS } from "./incoterms";
import { formatDate, formatDateTime } from "./date";
import { dimensionVolumePerPiece, hasAllSizes, lineInUnit, unitLabel, type DimensionUnit } from "./cargo";

// "place" / "country" / "countryCode" are picked from the location database (see lib/places.ts).
// "user" is a person: one of the company's users, picked with the UserPicker and kept by e-mail.
export type ColumnType = "text" | "dropdown" | "date" | "checkbox" | "computed" | "popup" | "user" | "contact" | GeoKind;

const GEO_TYPES: ReadonlySet<string> = new Set<GeoKind>(["place", "country", "countryCode"]);

/** The place/country kind of a column, if it holds one. */
export const geoKindOf = (col: ColumnDef | undefined): GeoKind | undefined =>
  col && GEO_TYPES.has(col.type) ? (col.type as GeoKind) : undefined;

export interface ColumnDef {
  key: string;        // Internal field key (maps to API field)
  title: string;      // Display header
  width: number;
  type: ColumnType;
  options?: string[];
  fixed?: boolean;    // Cannot be moved (always first)
  readonly?: boolean; // Cannot be edited inline
  apiField?: string;  // API field name on ShipmentItem (if different from key, or for explicit mapping)
  /** A date column whose exact time may be kept too: the API field holding it ("HH:MM", "" = none) */
  timeField?: string;
  /** A text column's longest value as the server keeps it, so a longer one can't be typed and then refused. */
  maxLength?: number;
}

// ─── Dropdown Options ─────────────────────────────────────────────────

/** What a Service Name stands for: shown under it where it is picked. */
export const SERVICE_NAME_HINTS: Record<string, string> = {
  ISHA: "Import consolidation box from CFS Shanghai, CN",
};

export const DROPDOWN_OPTIONS: Record<string, string[]> = {
  "Department": ["Operation Department", "Custom Department", "Administration Department", "Road Department"],
  "Customs Status": [
    "Waiting For Commercial Paperwork",
    "Paperwork Verification Pending",
    "Paperwork Verified",
    "Under Customs Clearance",
    "Customs Cleared/Released",
  ],
  "Shipment Status": [
    "Booking Confirmation Pending [IMP]",
    "All Done - Waiting To Be Shipped [IMP]",
    "Arrival Notice Sent - Waiting For Instructions [IMP]",
    "Pre-Alert Received - Further Transport To Be Booked [IMP]",
    "Booked For Further Transport [IMP]",
    "Delivery Date Pending From Customer [IMP]",
    "Customs Clearance Pending [IMP]",
    "Billing [IMP]",
    "Billed [IMP]",
    "---",
    "Booking Confirmation Pending [EXP]",
    "Pick Up Date Pending From Customer [EXP]",
    "All Done - Waiting To Be Shipped [EXP]",
    "Loaded - Customs Clearance In Progress [EXP]",
    "Pre-Alert Sent [EXP]",
    "Billing [EXP]",
    "Billed [EXP]",
    "---",
    "Booking Confirmation Pending [DOM]",
    "All Done - Waiting To Be Shipped [DOM]",
    "Billing [DOM]",
    "Billed [DOM]",
    CANCELLED_STATUS,
  ],
  "Load Type": [...LOAD_TYPES],
  "Trade Direction": ["Import", "Export", "Domestic"],
  "Freight Mode": ["Air Freight", "Sea Freight", "Sea Break Bulk", "Rail Freight", "Road Freight"],
  "Service Type": ["Direct", "In-Direct/Nominated"],
  "Incoterms Origin": INCOTERMS,
  "Incoterms Destination": INCOTERMS,
  "Insurance": ["Yes", "Pending", "No"],
  "Credit Check": ["Green", "Yellow", "Red"],
  "Freight Payable At": ["Origin", "Destination"],
  // A shipment's (and its master job's) service, picked from a fixed list (owner's answer 22 Nov). "Domestic" is
  // what Trucking's road jobs are made with (roadJob.service); what each one means is SERVICE_NAME_HINTS. It can be
  // emptied, and a value typed before is filtered for, as CLEARABLE_DROPDOWNS says.
  "Service Name": ["ISHA", "Domestic"],
  "Validity Status": ["Ok", "Check"],
  "Switch BoL": ["YES", "NO"],
  "House BoL Type": ["OBL", "SWB", "Telex", "OHBL ok", "Direct MBL"],
  "Master BoL Type": ["OBL", "SWB", "Telex", "OMBL ok"],
  // The warehouse gate's procedures (T2L, ATA Carnet, RDT) and an export's own (mock council S9-Q5 / R30, O12).
  "Customs Procedure": ["SCP", "JSD", "T1", "T2L", "ATA Carnet", "RDT", "C-Goods", "Export"],
  "Customs Priority": ["Standard", "Urgent"],
  "Shipping Instructions": ["Not Queried", "Not Received", "Confirmed"],
  "VGM": ["Pending (Red)", "Confirmed (Green)", "Customer", "Not Applicable"],
  "AMS (if any)": ["Pending (Red)", "Confirmed (Green)", "Not Applicable"],
  "ISF (if any)": ["Pending (Red)", "Confirmed (Green)", "Not Applicable"],
  "BoL draft": ["Not Processed", "Waiting for approval", "Approved"],
  "Invoicing Status": ["Invoiced", "Not Invoiced"],
  "Claim": ["Yes", "No"],
  "Dangerous": ["Yes", "No"],
  "Out Of Gauge": ["Yes", "No"],
  "Temperature Controlled": ["Yes", "No"],
  "Booking Confirmation": ["Pending", "Received"],
};

// ─── Date Columns ─────────────────────────────────────────────────────

export const DATE_COLUMNS = new Set([
  "cargoReadinessDate", "pickupDate", "closingDate",
  "estimatedDeparture", "estimatedArrival", "actualDeparture", "actualArrival",
  "etaWarehouse", "warehouseReceivedDate", "warehouseReleasedDate", "plannedDeliveryDate",
  "quoteValidity", "equipmentDeliveryDate", "vgmClosing", "siClosing", "amsDeadline", "isfDeadline",
  "originalsReceivedDate", "telexReleaseReceivedDate", "deliveryOrderDate",
]);

// ─── Date + time ──────────────────────────────────────────────────────
// A column with a `timeField` keeps its date and its time in two API fields; a cell shows and
// edits them as one value, "YYYY-MM-DD HH:MM" (or "YYYY-MM-DD" with no time). Everything that
// reads dates looks at the first 10 characters, so the time never gets in its way.

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * "2026-11-20" + "12:00" → "2026-11-20 12:00"; no date → "". A time that is not "HH:MM" (one the
 * old date-typed time columns stored, e.g. "2026-11-05") is left out, so an edit saves it as none.
 */
export function joinDateTime(date: string | null | undefined, time: string | null | undefined): string {
  if (!date) return "";
  return time && HH_MM.test(time) ? `${date} ${time}` : date;
}

/** "2026-11-20 12:00" → { date: "2026-11-20", time: "12:00" }. */
export function splitDateTime(value: string): { date: string; time: string } {
  const [date = "", time = ""] = value.trim().split(/\s+/);
  return { date, time: date ? time : "" };
}

/** A stored date as a read-only cell shows it, a time kept with it after it: "2026-11-20 12:00" → "20.11.2026 12:00". */
export function shownDate(value: string): string {
  const { date, time } = splitDateTime(value);
  return time ? `${formatDate(date)} ${time}` : formatDate(value);
}

/** The API fields a value of a date + time column is saved to (just the column's field otherwise). */
export function dateTimeUpdate(col: ColumnDef, value: string): Record<string, string> {
  const field = col.apiField ?? col.key;
  if (!col.timeField) return { [field]: value };
  const { date, time } = splitDateTime(value);
  return { [field]: date, [col.timeField]: time };
}

// ─── Computed / Read-only Columns ───────────────────────────────��─────

export const COMPUTED_COLUMNS = new Set([
  "totalWeightTons", "totalVolumeCbm", "freightTon", "surface", "profit",
  "estimatedDepartureWeek", "estimatedArrivalWeek", "actualDepartureWeek", "actualArrivalWeek",
  "shipmentsDate", "shipmentsYear", "dimensionsSummary", "createdOn",
]);

// ─── Column Definitions (Full Sheet) ──────────────────────────────────

export const COLUMNS: ColumnDef[] = [
  // Internal Reference is locked (always first); Master job is an ordinary column.
  // The Shipments list holds every column at its width (a longer value is cut, whole on hover), and the
  // default columns from Internal Reference to ETA fit its first screen at 1440 px with the menu open,
  // the tick box and the pinned Documents, Chat and warning icons counted (mock test S21-058, checked in
  // shipments/_lib/listLayout.test.ts). Their titles wrap to two lines where they need to.
  // Its cells have 6 px a side (shipments/_lib/listLayout CELL_PADDING). 162: the longest reference,
  // "CZPROJECT00000023", is 148 px in bold - whole, not cut (review of the S21-058 fix).
  { key: "jobNumber", title: "Internal Reference", width: 162, type: "text", fixed: true, readonly: true, apiField: "jobNumber" },
  // 172: the longest master job number, "MCZPROJECT00000004", is 157 px (review of the S21-058 fix).
  { key: "masterJob", title: "Master job", width: 172, type: "text", readonly: true, apiField: "masterJobMczNumber" },
  // The Co-Loading sailing the job is on ("WEEK 51", "MSC Anna 445W"): a link to it (Council Outlay 14, A1).
  { key: "sailing", title: "Sailing", width: 150, type: "text", readonly: true, apiField: "sailing" },

  // Meta
  { key: "shipmentsDate", title: "Shipments Month", width: 120, type: "computed", readonly: true },
  { key: "shipmentsYear", title: "Year", width: 80, type: "computed", readonly: true },
  { key: "department", title: "Department", width: 170, type: "dropdown", options: DROPDOWN_OPTIONS["Department"], apiField: "department" },
  { key: "personInCharge", title: "Handled By", width: 180, type: "user", apiField: "personInCharge" },
  { key: "holidayCover", title: "Holiday Cover", width: 140, type: "user", apiField: "holidayCover" },

  // Customer block
  // 128, not 180, so the default columns up to ETA fit a 1440 px screen (mock test S21-058; 6 px padding a side); a longer
  // name is cut in the cell (a linked customer's card shows it whole).
  { key: "customer", title: "Customer", width: 128, type: "text", apiField: "customer" },
  // Chosen in the Customs detail (a company from the customer database).
  { key: "principalParty", title: "Principal Party", width: 180, type: "text", readonly: true, apiField: "principalParty" },
  { key: "customerPic", title: "Customer's Contact", width: 170, type: "contact", apiField: "customerPic" },
  { key: "customerReference", title: "Customer Reference", width: 170, type: "text", apiField: "customerReference" },

  // Pickup + Port of Loading
  { key: "pickupAddress", title: "Pickup Address", width: 200, type: "text", apiField: "pickupAddress" },
  // 130, not 160, as Customer (mock test S21-058): "Shanghai (CNSHA)" just fits; a longer place fades out, whole on hover.
  { key: "pol", title: "Port of Loading", width: 130, type: "place", apiField: "pol" },

  // Shipper/Consignee
  { key: "shipper", title: "Shipper", width: 180, type: "text", apiField: "shipper" },
  { key: "consignee", title: "Consignee", width: 180, type: "text", apiField: "consignee" },

  // Delivery + Port of Discharge
  { key: "deliveryAddress", title: "Delivery Address", width: 200, type: "text", apiField: "deliveryAddress" },
  // Who to call at delivery and the time window / unloading notes; an approved Import Instructions form
  // fills them while empty (User Council E5).
  { key: "deliveryPhone", title: "Delivery Phone", width: 150, type: "text", apiField: "deliveryPhone", maxLength: 50 },
  { key: "deliveryNotes", title: "Delivery Notes", width: 220, type: "text", apiField: "deliveryNotes", maxLength: 500 },
  // 130 as Port of Loading (mock test S21-058); its title wraps to two lines in the Shipments list. The
  // Master Jobs list draws its columns as wide as their titles and sort arrows, so it is not cut there.
  { key: "pod", title: "Port of Discharge", width: 130, type: "place", apiField: "pod" },
  { key: "destination", title: "Destination", width: 160, type: "place", apiField: "destination" },

  // Status block
  // Read-only in the lists: it follows the paperwork, and only the steps after it are set, in the Customs detail.
  { key: "customsStatus", title: "Customs Status", width: 210, type: "dropdown", options: DROPDOWN_OPTIONS["Customs Status"], apiField: "customsStatus", readonly: true },
  // Read-only in the lists: switching to Urgent asks for a deadline, which happens in the Customs detail.
  { key: "customsPriority", title: "Customs Priority", width: 150, type: "dropdown", options: DROPDOWN_OPTIONS["Customs Priority"], apiField: "customsPriority", readonly: true },
  { key: "customsDeadline", title: "Customs Deadline", width: 160, type: "text", readonly: true, apiField: "customsDeadline" },
  // 186 (once 320, then 250, then 200): with the defaults around it, the columns up to ETA then end inside
  // the first screen at 1440 px, the Documents, Chat and warning icons pinned on the right counted too (mock
  // council S9-1, mock test S21-058). A longer status fades out in the cell (whole on hover), and the
  // dropdown is wider than the cell, so every option reads in full there.
  { key: "status", title: "Shipment Status", width: 186, type: "dropdown", options: DROPDOWN_OPTIONS["Shipment Status"], apiField: "status" },
  { key: "lastEvent", title: "Last Event", width: 240, type: "text", readonly: true, apiField: "lastEvent" },
  { key: "freeComments", title: "Free Comments", width: 200, type: "text", apiField: "freeComments" },
  { key: "freightPayableAt", title: "Freight Payable At", width: 160, type: "dropdown", options: DROPDOWN_OPTIONS["Freight Payable At"], apiField: "freightPayableAt" },
  { key: "freightMode", title: "Freight Mode", width: 130, type: "dropdown", options: DROPDOWN_OPTIONS["Freight Mode"], apiField: "freightMode" },

  // References
  { key: "containerNumber", title: "Container Number", width: 150, type: "text", readonly: true, apiField: "containerNumber" },
  { key: "sealNumber", title: "Seal Number", width: 140, type: "text", readonly: true, apiField: "sealNumber" },
  { key: "typeOfPackages", title: "Type Of Packages", width: 150, type: "text", readonly: true, apiField: "typeOfPackages" },
  { key: "serviceName", title: "Service Name", width: 150, type: "dropdown", options: DROPDOWN_OPTIONS["Service Name"], apiField: "serviceName" },
  { key: "invoicingStatus", title: "Invoicing Status", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["Invoicing Status"], apiField: "invoicingStatus" },
  { key: "personalReference", title: "Personal Reference", width: 150, type: "text", apiField: "personalReference" },
  { key: "bookingNumber", title: "Booking Number", width: 140, type: "text", apiField: "bookingNumber" },
  { key: "loadType", title: "Load Type", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["Load Type"], apiField: "loadType" },
  { key: "tradeDirection", title: "Trade Direction", width: 120, type: "dropdown", options: DROPDOWN_OPTIONS["Trade Direction"], apiField: "tradeDirection" },

  // Agents
  { key: "agent", title: "Agent", width: 130, type: "text", apiField: "agent" },
  { key: "agentPic", title: "Agent's Contact", width: 170, type: "text", apiField: "agentPic" },
  { key: "shippingLine", title: "Shipping line / Coloader", width: 180, type: "text", apiField: "shippingLine" },
  { key: "serviceType", title: "Service Type", width: 160, type: "dropdown", options: DROPDOWN_OPTIONS["Service Type"], apiField: "serviceType" },
  // Wide enough for their full titles in caps beside a sort arrow (112px and 150px of text).
  { key: "incotermOrigin", title: "Incoterms Origin", width: 150, type: "dropdown", options: DROPDOWN_OPTIONS["Incoterms Origin"], apiField: "incotermOrigin" },
  { key: "incotermDestination", title: "Incoterms Destination", width: 190, type: "dropdown", options: DROPDOWN_OPTIONS["Incoterms Destination"], apiField: "incotermDestination" },
  { key: "insurance", title: "Insurance", width: 100, type: "dropdown", options: DROPDOWN_OPTIONS["Insurance"], apiField: "insurance" },

  // Dates
  { key: "cargoReadinessDate", title: "Cargo Readiness Date", width: 140, type: "date", apiField: "cargoReadinessDate" },
  { key: "pickupDate", title: "Pick-Up Date", width: 140, type: "date", apiField: "pickupDate", timeField: "pickupTime" },
  // Closing, ETD and ETA as narrow as a date ("28.12.2026") with the cell's padding, so they fit beside the
  // ports at 1440 px (mock test S21-058); a closing time with it fades out, whole on hover.
  { key: "closingDate", title: "Closing Date", width: 84, type: "date", apiField: "closingDate", timeField: "closingTime" },
  { key: "vgmClosing", title: "VGM Closing", width: 140, type: "date", apiField: "vgmClosing", timeField: "vgmClosingTime" },
  { key: "siClosing", title: "SI Closing", width: 140, type: "date", apiField: "siClosing", timeField: "siClosingTime" },
  { key: "amsDeadline", title: "AMS Deadline", width: 140, type: "date", apiField: "amsDeadline", timeField: "amsDeadlineTime" },
  { key: "isfDeadline", title: "ISF Deadline", width: 140, type: "date", apiField: "isfDeadline", timeField: "isfDeadlineTime" },
  { key: "estimatedDeparture", title: "ETD Estimated", width: 82, type: "date", apiField: "estimatedDeparture" },
  { key: "estimatedDepartureWeek", title: "Estimated Departure Week", width: 120, type: "computed", readonly: true },
  { key: "estimatedArrival", title: "ETA Estimated", width: 82, type: "date", apiField: "estimatedArrival" },
  { key: "estimatedArrivalWeek", title: "Estimated Arrival Week", width: 120, type: "computed", readonly: true },
  { key: "actualDeparture", title: "ATD Actual", width: 130, type: "date", apiField: "actualDeparture" },
  { key: "actualDepartureWeek", title: "Actual Departure Week", width: 120, type: "computed", readonly: true },
  { key: "actualArrival", title: "ATA Actual", width: 130, type: "date", apiField: "actualArrival" },
  { key: "actualArrivalWeek", title: "Actual Arrival Week", width: 120, type: "computed", readonly: true },
  { key: "etaWarehouse", title: "ETA Warehouse/HUB", width: 140, type: "date", apiField: "etaWarehouse" },
  { key: "hub", title: "HUB", width: 160, type: "place", apiField: "hub" },
  { key: "cfs", title: "CFS", width: 160, type: "place", apiField: "cfs" },
  { key: "warehouseReceivedDate", title: "Warehouse Received", width: 150, type: "date", readonly: true, apiField: "warehouseReceivedDate" },
  { key: "warehouseReference", title: "Warehouse Reference", width: 160, type: "text", readonly: true, apiField: "warehouseReference" },
  { key: "plateNumber", title: "Plate Number", width: 140, type: "text", apiField: "plateNumber" },
  // The Pick-up tab's rows (one or several plates): entered there, only shown here.
  { key: "licensePlate", title: "Pick-up Plate Number", width: 150, type: "text", readonly: true, apiField: "licensePlate" },
  { key: "warehouseReleasedDate", title: "Warehouse Released", width: 150, type: "date", readonly: true, apiField: "warehouseReleasedDate" },
  { key: "plannedDeliveryDate", title: "Planned Delivery Date", width: 160, type: "date", apiField: "plannedDeliveryDate", timeField: "plannedDeliveryTime" },
  { key: "cargoOrigin", title: "Cargo Origin", width: 160, type: "country", apiField: "cargoOrigin" },
  { key: "origin", title: "Origin", width: 160, type: "place", apiField: "origin" },

  // Commercial
  { key: "commercialInvoice", title: "Invoice Number(s)", width: 170, type: "text", apiField: "commercialInvoice" },
  { key: "commercialInvoiceValue", title: "Invoice Value", width: 160, type: "text", apiField: "commercialInvoiceValue" },
  { key: "hsCode", title: "HS Code", width: 110, type: "text", readonly: true, apiField: "hsCode" },
  { key: "cargoDescription", title: "Cargo Description", width: 220, type: "text", readonly: true, apiField: "cargoDescription" },
  { key: "dangerous", title: "Dangerous", width: 110, type: "dropdown", options: DROPDOWN_OPTIONS["Dangerous"], apiField: "dangerous" },
  { key: "outOfGauge", title: "Out Of Gauge", width: 120, type: "dropdown", options: DROPDOWN_OPTIONS["Out Of Gauge"], apiField: "outOfGauge" },
  { key: "temperatureControlled", title: "Temperature Controlled", width: 170, type: "dropdown", options: DROPDOWN_OPTIONS["Temperature Controlled"], apiField: "temperatureControlled" },
  { key: "pcs", title: "COLLI", width: 100, type: "text", readonly: true, apiField: "pcs" },
  { key: "creditCheck", title: "Credit Check", width: 110, type: "dropdown", options: DROPDOWN_OPTIONS["Credit Check"], apiField: "creditCheck" },
  // A user, or the server's stamp "<e-mail> — <date>" when the credit check turns Green.
  { key: "approvedBy", title: "Approved By", width: 150, type: "user", apiField: "approvedBy" },
  { key: "bookingConfirmation", title: "Booking Confirmation", width: 180, type: "dropdown", options: DROPDOWN_OPTIONS["Booking Confirmation"], apiField: "bookingConfirmation" },
  // Written by the release action on the detail page, never edited by hand.
  { key: "houseBolRelease", title: "House BoL Release", width: 200, type: "text", readonly: true, apiField: "houseBolRelease" },
  { key: "customsProcedure", title: "Customs Procedure", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["Customs Procedure"], apiField: "customsProcedure" },
  // Picked beside a T1 in the shipment's cards (CustomsProcedureRow), from a long list; only shown here.
  { key: "customsOffice", title: "Customs Office", width: 260, type: "text", readonly: true, apiField: "customsOffice" },
  { key: "mrn", title: "MRN Number", width: 150, type: "text", apiField: "mrn" },
  // Manual override of the Customs "received" ticks: "" (follow documents) | "yes" | "no".
  { key: "csRecvInvoice", title: "Invoice Received", width: 130, type: "text", apiField: "csRecvInvoice" },
  { key: "csRecvPacking", title: "Packing List Received", width: 155, type: "text", apiField: "csRecvPacking" },
  { key: "equipmentDelivery", title: "Equipment Delivery/Pick-Up Address", width: 200, type: "text", apiField: "equipmentDelivery" },
  { key: "equipmentDeliveryDate", title: "Equipment Delivery/Pick-Up Date", width: 180, type: "date", apiField: "equipmentDeliveryDate", timeField: "equipmentDeliveryTime" },
  // Equipment & Depot card on the shipment detail page.
  { key: "releaseReference", title: "Release Reference", width: 150, type: "text", apiField: "releaseReference" },
  { key: "releaseDepot", title: "Release Depot", width: 170, type: "text", apiField: "releaseDepot" },
  { key: "redeliveryReference", title: "Redelivery Reference", width: 150, type: "text", apiField: "redeliveryReference" },
  { key: "redeliveryDepot", title: "Redelivery Depot", width: 170, type: "text", apiField: "redeliveryDepot" },
  { key: "supplierPic", title: "Supplier's Contact", width: 170, type: "text", apiField: "supplierPic" },
  { key: "vgm", title: "VGM", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["VGM"], apiField: "vgm" },
  { key: "shippingInstructions", title: "Shipping Instructions", width: 160, type: "dropdown", options: DROPDOWN_OPTIONS["Shipping Instructions"], apiField: "shippingInstructions" },
  { key: "ams", title: "AMS (if any)", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["AMS (if any)"], apiField: "ams" },
  { key: "isf", title: "ISF (if any)", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["ISF (if any)"], apiField: "isf" },
  { key: "bolDraft", title: "BoL draft", width: 140, type: "dropdown", options: DROPDOWN_OPTIONS["BoL draft"], apiField: "bolDraft" },

  // Switch BoL
  { key: "switchBol", title: "Switch BoL", width: 100, type: "dropdown", options: DROPDOWN_OPTIONS["Switch BoL"], apiField: "switchBol" },
  { key: "switchBolApprovedBy", title: "Switch BoL Approved By", width: 200, type: "user", apiField: "switchBolApprovedBy" },
  { key: "switchBolNumber", title: "Switch BoL Number", width: 150, type: "text", apiField: "switchBolNumber" },
  { key: "houseBolNumber", title: "House BoL Number", width: 140, type: "text", apiField: "houseBolNumber" },
  { key: "houseBolType", title: "House BoL Type", width: 120, type: "dropdown", options: DROPDOWN_OPTIONS["House BoL Type"], apiField: "houseBolType" },
  { key: "masterBolNumber", title: "Master BoL Number", width: 140, type: "text", apiField: "masterBolNumber" },
  { key: "masterBolType", title: "Master BoL Type", width: 120, type: "dropdown", options: DROPDOWN_OPTIONS["Master BoL Type"], apiField: "masterBolType" },
  // An import's B/L in hand (Council Outlay 11, D31): the originals or the telex release received, and the
  // delivery order. Either of the first two clears the cockpit's "OBL, not in hand"; an arrived job without
  // the third is flagged there.
  { key: "originalsReceivedDate", title: "Originals Received", width: 140, type: "date", apiField: "originalsReceivedDate" },
  { key: "telexReleaseReceivedDate", title: "Telex Release Received", width: 160, type: "date", apiField: "telexReleaseReceivedDate" },
  { key: "deliveryOrderDate", title: "Delivery Order", width: 130, type: "date", apiField: "deliveryOrderDate" },
  // Why the job was cancelled (D22): asked in a dialog when the status is set to Cancelled Shipment, changed
  // on the shipment's page; only shown here.
  { key: "cancelReason", title: "Cancel Reason", width: 220, type: "text", readonly: true, apiField: "cancelReason" },
  { key: "vessel", title: "Vessel", width: 140, type: "text", apiField: "vessel" },
  { key: "voyage", title: "Voyage", width: 90, type: "text", apiField: "voyage" },


  // Computed columns
  // Data carrier for the dimension-derived computed columns (popup type is
  // hidden from every table/picker). Dimension rows live in cargo_dimension.
  { key: "dimensions", title: "Dimensions", width: 180, type: "popup", apiField: "cargoDimensions" },
  // The dimension lines written out (2× 120×80×100 cm), one after another.
  { key: "dimensionsSummary", title: "Dimensions", width: 220, type: "computed", readonly: true },
  // Read-only projections computed by the backend from containers + cargo lines
  { key: "containerTypeSummary", title: "Container Type", width: 150, type: "text", readonly: true, apiField: "containerTypeSummary" },
  { key: "totalTeu", title: "Total TEU", width: 90, type: "text", readonly: true, apiField: "totalTeu" },
  // Shown in kg, as the shipment detail shows weights; the shipment keeps it in tons (the key stays).
  { key: "totalWeightTons", title: "Total Weight In KG", width: 140, type: "computed", readonly: true, apiField: "totalWeightTons" },
  { key: "totalVolumeCbm", title: "Total Volume In CBM", width: 140, type: "computed", readonly: true, apiField: "totalVolumeCbm" },
  { key: "freightTon", title: "Freight Ton", width: 110, type: "computed", readonly: true },
  { key: "surface", title: "Surface", width: 100, type: "computed", readonly: true },

  // Quote
  { key: "salesNumber", title: "Sales Reference", width: 140, type: "text", apiField: "salesNumber" },
  // The money of the Costs Breakdown, read apart from the row (shipments/_lib/listMoney): never the shipment's own stored
  // selling and buying, which follow no cost line. Changed on Costs Breakdown only.
  { key: "selling", title: "Selling total", width: 140, type: "text", readonly: true, apiField: "selling" },
  { key: "buying", title: "Total Buying Costs", width: 140, type: "text", readonly: true, apiField: "buying" },
  { key: "profit", title: "Profit", width: 120, type: "computed", readonly: true },
  { key: "quoteValidity", title: "Quote Validity", width: 120, type: "date", apiField: "quoteValidity" },
  { key: "validityStatus", title: "Validity Status", width: 110, type: "dropdown", options: DROPDOWN_OPTIONS["Validity Status"], apiField: "validityStatus" },

  // Misc
  // Read-only: the backend sets it from the Claim tab (Yes while a claim is filled in).
  { key: "claim", title: "Claim", width: 100, type: "dropdown", options: DROPDOWN_OPTIONS["Claim"], apiField: "claim", readonly: true },
  // Who created the shipment (their e-mail) and when (the record's creation time).
  { key: "createdBy", title: "Created by", width: 210, type: "text", readonly: true, apiField: "createdBy" },
  { key: "createdOn", title: "Created on", width: 150, type: "computed", readonly: true, apiField: "createdAt" },
];

// Column key lookup for quick access
export const COLUMN_MAP = new Map(COLUMNS.map((col) => [col.key, col]));

/**
 * The dropdown columns that were typed in before they were lists - Service Name (owner's answer 22 Nov) - so
 * a value typed then still shows in its cell. Their value can be emptied, as it could be while typed, and
 * their grid filter offers what the rows hold too (gridFilterOptions). Review of system-23.
 */
export const CLEARABLE_DROPDOWNS: ReadonlySet<string> = new Set(["serviceName"]);

/**
 * What the grid's filter on a dropdown column offers: its list - Load Type also Single Shipment, an air Full
 * Load as its cell reads - and on a column typed in before (CLEARABLE_DROPDOWNS), every other value the loaded
 * rows hold (`held`, read only there), so a value typed before can still be filtered for (review of
 * system-23). Each once, in any case or accents (the filter matches as foldIncludes does), the rows' own after
 * the list in alphabetical order.
 */
export function gridFilterOptions(key: string, held: () => readonly string[]): string[] {
  // The "---" between the import and export statuses separates them in an edit list; as a filter value it finds nothing.
  const options = (key === "loadType" ? LOAD_TYPE_FILTER_OPTIONS : (COLUMN_MAP.get(key)?.options ?? [])).filter((o) => o !== "---");
  if (!CLEARABLE_DROPDOWNS.has(key)) return options;
  const seen = new Set(options.map((o) => fold(o.trim())));
  const typed = new Map<string, string>();
  for (const value of held()) {
    const text = (value ?? "").trim();
    const folded = fold(text);
    if (text && !seen.has(folded) && !typed.has(folded)) typed.set(folded, text);
  }
  return [...options, ...[...typed.values()].sort((a, b) => a.localeCompare(b))];
}

/**
 * Whether a row passes a grid filter: what the cell shows (`shown`) contains the filter's text, or the stored
 * value (`stored`) does. A Shipment Status shows without its direction ("Billing") while the filter offers the
 * stored choices ("Billing [EXP]"), so picking one has to be matched against the stored value too, or it never
 * finds a row (SHP-0099). A date is found as it shows (22.12.2026) and as it is stored (2026-12-22).
 */
export function cellMatchesFilter(shown: string, stored: string | null | undefined, filter: string): boolean {
  const s = fold(shown);
  const q = fold(filter.trim());
  if (s.includes(q)) return true;
  return !!stored && fold(stored).includes(q);
}

// Columns that can never be hidden or removed (Internal Reference).
// Kept first, in config order, regardless of the user's selection/templates.
export const FIXED_COLUMN_KEYS = COLUMNS.filter((c) => c.fixed).map((c) => c.key);
const FIXED_KEY_SET = new Set(FIXED_COLUMN_KEYS);

export function isFixedColumn(key: string): boolean {
  return FIXED_KEY_SET.has(key);
}

// Force the fixed columns to always be present and first, preserving the rest.
export function withFixedColumns(keys: string[]): string[] {
  return [...FIXED_COLUMN_KEYS, ...keys.filter((k) => !FIXED_KEY_SET.has(k))];
}

// ─── Field Value Helpers ──────────────────────────────────────────────

// API fields that map directly to ShipmentItem properties
const API_FIELD_KEYS = new Set(
  COLUMNS.filter((c) => c.apiField).map((c) => c.key)
);

export function isApiField(key: string): boolean {
  return API_FIELD_KEYS.has(key);
}

export function getApiFieldName(key: string): string {
  const col = COLUMN_MAP.get(key);
  return col?.apiField || key;
}

// ─── Conditional Formatting ───────────────────────────────────────────

export interface CellStyle {
  backgroundColor?: string;
  color?: string;
  fontWeight?: number;
}

export function parseDateMMDDYY(dateStr: string): Date | null {
  if (!dateStr) return null;
  // ISO "YYYY-MM-DD" (current storage format)
  const iso = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(parseInt(iso[1]!, 10), parseInt(iso[2]!, 10) - 1, parseInt(iso[3]!, 10));
  // Legacy "MM/DD/YY"
  const parts = dateStr.split("/");
  if (parts.length !== 3) return null;
  const month = parseInt(parts[0]!, 10);
  const day = parseInt(parts[1]!, 10);
  const year = 2000 + parseInt(parts[2]!, 10);
  if (isNaN(month) || isNaN(day) || isNaN(year)) return null;
  return new Date(year, month - 1, day);
}

function isDateInPast(dateStr: string): boolean {
  const d = parseDateMMDDYY(dateStr);
  if (!d) return false;
  return d.getTime() < Date.now();
}

/**
 * How close a shipment is to its date without having reached the status that
 * says it is ready — drives the exclamation mark next to the chat icon.
 *
 *   Export: ETD in ≤ 7 days → warning, ≤ 4 days → critical,
 *           unless status is "All Done - Waiting To Be Shipped".
 *   Import: ETA in ≤ 14 days → warning, ≤ 8 days → critical,
 *           unless status is "Booked For Further Transport".
 *
 * A date already in the past counts as "≤" too, so an overdue shipment stays critical.
 */
export type ShipmentUrgency = "none" | "warning" | "critical";

const URGENCY_RULES = {
  export: { dateKey: "estimatedDeparture", dateLabel: "ETD", warningDays: 7, criticalDays: 4, readyStatus: "All Done - Waiting To Be Shipped" },
  import: { dateKey: "estimatedArrival", dateLabel: "ETA", warningDays: 14, criticalDays: 8, readyStatus: "Booked For Further Transport" },
} as const;

// Statuses carry decoration ("All Done - Waiting To Be Shipped [EXP]"), so compare letters only.
const lettersOnly = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

const NO_URGENCY = { level: "none", reason: "", readyStatus: "" } as const;

export function getShipmentUrgency(rowData: Record<string, string>): { level: ShipmentUrgency; reason: string; readyStatus: string } {
  // A cancelled shipment has no deadlines to warn about.
  if (rowData["status"] === CANCELLED_STATUS) return NO_URGENCY;
  const dir = (rowData["tradeDirection"] || "").trim().toLowerCase();
  const rule = dir === "export" || dir === "import" ? URGENCY_RULES[dir] : null;
  if (!rule) return NO_URGENCY;
  if (lettersOnly(rowData["status"] || "").includes(lettersOnly(rule.readyStatus))) return NO_URGENCY;
  const date = parseDateMMDDYY(rowData[rule.dateKey] || "");
  if (!date) return NO_URGENCY;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (days > rule.warningDays) return NO_URGENCY;

  const when = days < 0 ? `was ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "is today" : `is in ${days} day${days === 1 ? "" : "s"}`;
  return {
    level: days <= rule.criticalDays ? "critical" : "warning",
    // The sentence up to the colon; the tooltip appends readyStatus in bold.
    reason: `${rule.dateLabel} ${when} and the status is not yet:`,
    readyStatus: rule.readyStatus,
  };
}

/** The carrier's original B/L or telex release, as waitsForOriginalBl reads it: "yes" or "no" on a master job, "" on none. */
export const CARRIER_BL_IN_HAND = "carrierBlInHand";
export const carrierBlInHandText = (inHand: boolean | null | undefined): string => (inHand == null ? "" : inHand ? "yes" : "no");

/**
 * Whether a job waits for an original B/L: an import whose House or Master BoL Type is "OBL" and neither
 * Originals Received nor Telex Release Received has a day - the rule Shipments → Managers says
 * "not in hand" by (apps/api …/lib/managersCockpitExtra originalBlSignals): a day in either is the
 * B/L in hand, whatever the type still reads. A shipment on a master job has the two apart (Council Outlay 17, D6):
 * its own dates are its House B/L's, the Master B/L's are on the master job (CARRIER_BL_IN_HAND).
 */
export function waitsForOriginalBl(rowData: Record<string, string>): boolean {
  // An import's: on an export the forwarder issues or releases the OBL, it waits for none - and every new
  // export starts with OBL (fieldDefaults), so every export row read red (mock council S9-Q3 / R20). The
  // cockpit's "not in hand" is an import's too (originalBlSignals).
  if ((rowData["tradeDirection"] || "").trim().toLowerCase() !== "import") return false;
  const isObl = (key: string) => (rowData[key] || "").trim().toUpperCase() === "OBL";
  const inHand = !!(rowData["originalsReceivedDate"] || "").trim() || !!(rowData["telexReleaseReceivedDate"] || "").trim();
  const carrier = rowData[CARRIER_BL_IN_HAND];
  return (isObl("houseBolType") && !inHand) || (isObl("masterBolType") && (carrier ? carrier !== "yes" : !inHand));
}

export function getRowConditionalStyle(rowData: Record<string, string>): CellStyle | null {
  // An OBL not in hand only recolors the whole row's TEXT red — it does NOT override cell
  // backgrounds, so the per-column conditional coloring keeps working underneath.
  if (waitsForOriginalBl(rowData)) {
    return { color: "#b91c1c" };
  }
  return null;
}

export function getCellConditionalStyle(
  key: string,
  value: string,
  rowData: Record<string, string>,
): CellStyle | null {
  // Date columns in past → green
  const dateFieldsForPastCheck = [
    "cargoReadinessDate", "closingDate", "estimatedDeparture",
    "estimatedArrival", "etaWarehouse", "plannedDeliveryDate",
  ];
  if (dateFieldsForPastCheck.includes(key) && value && isDateInPast(value)) {
    return { backgroundColor: "rgba(34, 197, 94, 0.15)", fontWeight: 700 };
  }
  // Pick-up date (its time is shown with it)
  if (key === "pickupDate" && rowData["pickupDate"] && isDateInPast(rowData["pickupDate"])) {
    return { backgroundColor: "rgba(34, 197, 94, 0.15)", fontWeight: 700 };
  }

  // House/Master BoL Type colors
  if ((key === "houseBolType" || key === "masterBolType") && value === "OBL") {
    return { backgroundColor: "rgba(251, 146, 60, 0.2)" };
  }
  if ((key === "houseBolType" || key === "masterBolType") && (value === "SWB" || value === "Telex")) {
    return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
  }

  // Department → Internal Reference color
  if (key === "jobNumber") {
    const dept = rowData["department"] || "";
    if (dept === "Operation Department") return { color: "#14b8a6" };
    if (dept === "Custom Department") return { backgroundColor: "rgba(202, 138, 4, 0.12)", color: "#ca8a04" };
    if (dept === "Administration Department") return { color: "#9e9e9e" };
    if (dept === "Road Department") return { color: "#3b82f6" };
  }

  // Insurance
  if (key === "insurance") {
    if (value === "Yes") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Pending") return { backgroundColor: "rgba(234, 179, 8, 0.15)" };
  }

  // Booking Confirmation — pending until the carrier confirms
  if (key === "bookingConfirmation") {
    if (value === "Received") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Pending") return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
  }

  // Claim — an open claim is a problem (red), no claim is clean (green)
  if (key === "claim") {
    if (value === "Yes") return { backgroundColor: "rgba(244, 63, 94, 0.15)" };
    if (value === "No") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
  }

  // Dangerous / Out Of Gauge / Temperature Controlled — cargo that needs special handling stands out (amber)
  if (key === "dangerous" || key === "outOfGauge" || key === "temperatureControlled") {
    if (value === "Yes") return { backgroundColor: "rgba(234, 179, 8, 0.15)" };
  }

  // Credit Check
  if (key === "creditCheck") {
    if (value === "Green") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Yellow") return { backgroundColor: "rgba(234, 179, 8, 0.15)" };
    if (value === "Red") return { backgroundColor: "rgba(244, 63, 94, 0.15)" };
  }

  // Invoicing Status — Invoiced (green), Not Invoiced (red)
  if (key === "invoicingStatus") {
    if (value === "Invoiced") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Not Invoiced") return { backgroundColor: "rgba(244, 63, 94, 0.15)" };
  }

  // Customs Status
  if (key === "customsStatus") {
    if (value === "Waiting For Commercial Paperwork") return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
    if (value === "Paperwork Verification Pending" || value === "Under Customs Clearance") return { backgroundColor: "rgba(234, 179, 8, 0.12)" };
    if (value === "Paperwork Verified" || value === "Customs Cleared/Released") return { backgroundColor: "rgba(34, 197, 94, 0.12)" };
  }

  // Customs Priority — Standard (green), Urgent (red, in bold red text)
  if (key === "customsPriority") {
    if (value === "Standard") return { backgroundColor: "rgba(34, 197, 94, 0.12)" };
    if (value === "Urgent") return { backgroundColor: "rgba(244, 63, 94, 0.15)", color: "#dc2626", fontWeight: 700 };
  }

  // Customs Deadline — passed and customs not done yet: red, as on the shipment opened in Customs
  if (key === "customsDeadline" && customsOverdue({ ...rowData, customsDeadline: value }, new Date())) {
    return { color: "#dc2626", fontWeight: 700 };
  }

  // Required-fill fields: red when blank, green when filled
  const requiredFillFields = ["commercialInvoice", "commercialInvoiceValue", "hsCode", "cargoDescription"];
  if (requiredFillFields.includes(key)) {
    if (!value || value === "—") return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
    return { backgroundColor: "rgba(34, 197, 94, 0.12)" };
  }

  // Shipping Instructions — 3-state: Not Queried (red), Not Received (orange), Confirmed (green)
  if (key === "shippingInstructions") {
    if (value === "Confirmed" || value === "Confirmed (Green)") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Not Received" || value === "Pending (Red)" || value === "Pending") return { backgroundColor: "rgba(249, 115, 22, 0.15)" };
    if (value === "Not Queried") return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
    return null;
  }

  // BoL draft — 3-state: Not Processed (red), Waiting for approval (orange), Approved (green)
  if (key === "bolDraft") {
    if (value === "Approved" || value === "Confirmed (Green)") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value === "Waiting for approval" || value === "Pending (Red)" || value === "Pending") return { backgroundColor: "rgba(249, 115, 22, 0.15)" };
    if (value === "Not Processed") return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
    return null;
  }

  // Triple-state compliance fields (VGM/AMS/ISF)
  const tripleStateFields = ["vgm", "ams", "isf"];
  if (tripleStateFields.includes(key)) {
    if (value === "Confirmed (Green)") return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    // Handed over to the customer — neither done nor our pending item.
    if (value === "Customer") return { backgroundColor: "rgba(249, 115, 22, 0.15)" };
    if (value === "Not Applicable") return { backgroundColor: "rgba(156, 163, 175, 0.15)", color: "#9ca3af" };
    return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
  }

  // Shipment Status cell coloring
  if (key === "status" && value) {
    if (value.includes("Booking Confirmation Pending")) return { backgroundColor: "rgba(244, 63, 94, 0.12)" };
    if (value === "All Done - Waiting To Be Shipped [IMP]" || value === "Pick Up Date Pending From Customer [EXP]") return { backgroundColor: "rgba(234, 179, 8, 0.12)" };
    if (value === "Arrival Notice Sent - Waiting For Instructions [IMP]") return { backgroundColor: "rgba(156, 163, 175, 0.12)" };
    if (value.includes("Pre-Alert Received") || value.includes("Customs Clearance Pending") || value.includes("Loaded - Customs Clearance")) return { backgroundColor: "rgba(244, 114, 182, 0.12)" };
    if (value.includes("Booked For Further Transport") || value.includes("Delivery Date Pending") || value === "All Done - Waiting To Be Shipped [EXP]" || value === "Pre-Alert Sent [EXP]") return { backgroundColor: "rgba(34, 197, 94, 0.08)" };
    if (value.includes("Billing [")) return { backgroundColor: "rgba(34, 197, 94, 0.15)" };
    if (value.includes("Billed [")) return { backgroundColor: "rgba(234, 179, 8, 0.12)" };
  }

  // Sales Number validity
  if (key === "salesNumber") {
    const validityStatus = rowData["validityStatus"] || "";
    if (validityStatus === "Ok") return { backgroundColor: "rgba(34, 197, 94, 0.12)" };
    if (validityStatus === "Check") return { backgroundColor: "rgba(234, 179, 8, 0.12)" };
  }

  return null;
}

// ─── Computed Column Calculators ──────────────────────────────────────

// Shape of a cargo_dimension row as served by the API (volume per piece is
// derived from L×W×H, or typed for a line whose sizes are not all known).
export interface DimensionRow {
  pieces: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  // The unit the sizes were typed in; the sizes above are always cm.
  dimensionUnit?: DimensionUnit;
  weightPerPcKg: string;
  /** m³ of one piece as typed, when the sizes are not all known. */
  volumePerPcM3?: string;
}

export function computeDimensionTotals(dimensions: unknown): {
  weightKg: number;
  volumeCbm: number;
  surface: number;
} {
  if (!dimensions) return { weightKg: 0, volumeCbm: 0, surface: 0 };
  try {
    const rows: DimensionRow[] = Array.isArray(dimensions) ? dimensions : JSON.parse(String(dimensions));
    let weightKg = 0, volumeCbm = 0, surface = 0;
    for (const r of rows) {
      const pieces = parseFloat(r.pieces || "0") || 0;
      const L = parseFloat(r.lengthCm || "0") || 0;
      const W = parseFloat(r.widthCm || "0") || 0;
      const wPiece = parseFloat(r.weightPerPcKg || "0") || 0;
      weightKg += pieces * wPiece;
      volumeCbm += pieces * dimensionVolumePerPiece(r);
      surface += pieces * (L * W) / 10_000;
    }
    return { weightKg, volumeCbm, surface };
  } catch {
    return { weightKg: 0, volumeCbm: 0, surface: 0 };
  }
}

/** The dimension lines as text: pieces × L×W×H in each line's unit (cm or in), or pieces × the m³ typed for a line without its sizes; lines separated by commas. */
export function summarizeDimensions(dimensions: unknown): string {
  if (!dimensions) return "";
  try {
    const rows: DimensionRow[] = Array.isArray(dimensions) ? dimensions : JSON.parse(String(dimensions));
    const num = (v: string) => String(parseFloat(v || "0") || 0);
    // The m³ typed for a piece of a line without its sizes, read as its volume is (a comma is a point).
    const typed = (r: DimensionRow) => (hasAllSizes(r) ? 0 : dimensionVolumePerPiece(r));
    return rows
      .filter((r) => [r.lengthCm, r.widthCm, r.heightCm].some((v) => parseFloat(v || "0") > 0) || typed(r) > 0)
      .map((r) => {
        const pcs = num(r.pieces) === "0" ? "1" : num(r.pieces);
        if (typed(r) > 0) return `${pcs}\u00d7 ${typed(r)} m\u00b3`;
        // A line typed in inches shows in inches, as typed (the same conversion as Cargo Details).
        const shown = lineInUnit(r);
        return `${pcs}\u00d7 ${num(shown.lengthCm)}\u00d7${num(shown.widthCm)}\u00d7${num(shown.heightCm)} ${unitLabel(r.dimensionUnit)}`;
      })
      .join(", ");
  } catch {
    return "";
  }
}

// ISO-8601 week number (weeks start Monday; week 1 contains the year's first Thursday).
export function getISOWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7; // Mon=1 … Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // shift to the Thursday of this week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

function weekFromDate(dateStr: string): string {
  const d = parseDateMMDDYY(dateStr);
  if (!d) return "";
  return String(getISOWeek(d));
}

export function getComputedValue(key: string, rowData: Record<string, string>): string {
  const dims = computeDimensionTotals(rowData["dimensions"] || "");

  switch (key) {
    case "totalWeightTons": {
      // In kg: the dimension lines' weight, else the stored tons × 1000.
      const kg = dims.weightKg > 0 ? dims.weightKg : (parseFloat(rowData["totalWeightTons"] || "") || 0) * 1000;
      return kg > 0 ? String(Number(kg.toFixed(2))) : "";
    }
    case "totalVolumeCbm": {
      // As a number, without trailing zeros: the server keeps four decimals, so 12.5 came back as "12.5000"
      // (SHP-0043). A value that is not a number is shown as typed.
      if (dims.volumeCbm > 0) return String(Number(dims.volumeCbm.toFixed(3)));
      const stored = (rowData["totalVolumeCbm"] || "").trim();
      const n = Number(stored);
      return stored && Number.isFinite(n) ? String(Number(n.toFixed(4))) : stored;
    }
    case "freightTon": {
      const weightTons = dims.weightKg > 0 ? dims.weightKg / 1000 : parseFloat(rowData["totalWeightTons"] || "0") || 0;
      const cbm = dims.volumeCbm > 0 ? dims.volumeCbm : parseFloat(rowData["totalVolumeCbm"] || "0") || 0;
      const wm = Math.max(weightTons, cbm);
      return wm > 0 ? wm.toFixed(3) : "";
    }
    case "surface": {
      return dims.surface > 0 ? dims.surface.toFixed(2) : "";
    }
    case "dimensionsSummary":
      return summarizeDimensions(rowData["dimensions"] || "");
    case "createdOn":
      // The creation time (ISO) as DD.MM.YYYY HH:mm, local time.
      return formatDateTime(rowData["createdOn"] || "");
    case "shipmentsDate":
    case "shipmentsYear": {
      // Derived month / year: Export → ETD Estimated, Import → ETA Estimated.
      const dir = (rowData["tradeDirection"] || "").trim().toLowerCase();
      const src = dir === "export"
        ? rowData["estimatedDeparture"]
        : dir === "import"
          ? rowData["estimatedArrival"]
          : "";
      const d = parseDateMMDDYY(src || "");
      if (!d) return "";
      if (key === "shipmentsYear") return String(d.getFullYear());
      // Month as a number: 1 = January … 12 = December.
      return String(d.getMonth() + 1);
    }
    case "estimatedDepartureWeek":
      return weekFromDate(rowData["estimatedDeparture"] || "");
    case "estimatedArrivalWeek":
      return weekFromDate(rowData["estimatedArrival"] || "");
    case "actualDepartureWeek":
      return weekFromDate(rowData["actualDeparture"] || "");
    case "actualArrivalWeek":
      return weekFromDate(rowData["actualArrival"] || "");
    default:
      return "";
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────

export function getStatusBadgeStyle(status: string): React.CSSProperties {
  const color = STATUS_COLORS[status];
  if (!color) return {};
  return {
    backgroundColor: color + "22",
    color,
    border: `1px solid ${color}44`,
    borderRadius: "4px",
    padding: "0 5px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
    display: "inline-block",
    lineHeight: "22px",
  };
}

// The Incoterms® 2020 rules for sea and inland waterway only: terms of a ship.
const SEA_ONLY_INCOTERMS: ReadonlySet<string> = new Set(["FAS", "FOB", "CFR", "CIF"]);

/**
 * The Incoterms a job's Incoterms Origin / Destination offer, as a quote's picker does (sales
 * quoteIncoterms): all of them by sea or while no Freight Mode is set, on an air, rail or road job
 * only the terms for any mode. A code the job already holds stays offered, so it shows as it is
 * until another is picked (mock council S4-5).
 */
export function incotermOptionsFor(freightMode: string | null | undefined, current?: string | null): string[] {
  const mode = (freightMode ?? "").trim();
  const offered = !mode || /^sea/i.test(mode) ? [...INCOTERMS] : INCOTERMS.filter((code) => !SEA_ONLY_INCOTERMS.has(code));
  const held = (current ?? "").trim();
  return held && !offered.includes(held) ? [...offered, held] : offered;
}

/** The job fields that hold an Incoterm, whose choices follow the Freight Mode (incotermOptionsFor). */
export const INCOTERM_FIELDS: ReadonlySet<string> = new Set(["incotermOrigin", "incotermDestination"]);

// The Shipment Status choices for a Trade Direction: its own [IMP] / [EXP] / [DOM] steps plus
// Cancelled Shipment; every status while the direction is not set yet.
export function getFilteredStatusOptions(tradeDirection: string | null | undefined): string[] {
  const allOpts = DROPDOWN_OPTIONS["Shipment Status"]!;
  const tag = tradeDirection === "Import" ? "[IMP]" : tradeDirection === "Export" ? "[EXP]" : tradeDirection === "Domestic" ? "[DOM]" : null;
  if (!tag) return allOpts;
  return allOpts.filter((o) => o.includes(tag) || o === CANCELLED_STATUS);
}
