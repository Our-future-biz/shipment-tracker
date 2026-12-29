// Shared enums and constants — used by both backend and frontend
// Copy to apps/web/src/lib/enums.ts at build time or import from shared package

export const ROLES = ["admin", "user"] as const;
export type Role = (typeof ROLES)[number];

export const CURRENCIES = ["CZK", "USD", "EUR", "GBP", "CHF", "CNY", "JPY"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const TRADE_DIRECTIONS = ["Import", "Export"] as const;
export type TradeDirection = (typeof TRADE_DIRECTIONS)[number];

/** For imports and exports alike; left out of every count, deadline and warning. */
export const CANCELLED_STATUS = "Cancelled Shipment";

/** Whether a job's status reads cancelled. Here, so any feature can ask (a feature imports nothing from another). */
export const isCancelled = (status: string | null | undefined): boolean => (status ?? "").trim() === CANCELLED_STATUS;

export const SHIPMENT_STATUSES = [
  "Billed [IMP]",
  "Billed [EXP]",
  "Delivery Date Pending From Customer [IMP]",
  "Pre-Alert Received - Further Transport To Be Booked [IMP]",
  "Booked For Further Transport [IMP]",
  "All Done - Waiting To Be Shipped [IMP]",
  "All Done - Waiting To Be Shipped [EXP]",
  "Booking Confirmation Pending [IMP]",
  "Booking Confirmation Pending [EXP]",
  "Pick Up Date Pending From Customer [EXP]",
  "Billing [IMP]",
  "Billing [EXP]",
  "Arrival Notice Sent - Waiting For Instructions [IMP]",
  "Customs Clearance Pending [IMP]",
  "Loaded - Customs Clearance In Progress [EXP]",
  "Pre-Alert Sent [EXP]",
  CANCELLED_STATUS,
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const CUSTOMS_STATUSES = [
  "Customs Cleared/Released",
  "Paperwork Verified",
  "Paperwork Verification Pending",
  "Waiting For Commercial Paperwork",
] as const;
export type CustomsStatus = (typeof CUSTOMS_STATUSES)[number];

export const DEPARTMENTS = [
  "Operation Department",
  "Custom Department",
  "Administration Department",
  "Road Department",
] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const LOAD_TYPES = ["Full Load", "Consolidation", "Project Shipment"] as const;
export type LoadType = (typeof LOAD_TYPES)[number];
/** The load type whose master job reads its containers from the linked shipments. */
export const FULL_LOAD: LoadType = "Full Load";
/** By air a Full Load is called a Single Shipment; it is still stored as "Full Load". */
export const SINGLE_SHIPMENT = "Single Shipment";
/** What a Load Type filter offers: the stored load types and the air name of a Full Load. */
export const LOAD_TYPE_FILTER_OPTIONS: string[] = [...LOAD_TYPES, SINGLE_SHIPMENT];

/** A load type as shown: "Single Shipment" for an Air Freight Full Load, otherwise as stored. */
export function loadTypeLabel(loadType: string | null | undefined, freightMode: string | null | undefined): string {
  return loadType === FULL_LOAD && /^air/i.test(freightMode ?? "") ? SINGLE_SHIPMENT : (loadType ?? "");
}

export const BOL_TYPES = ["OBL", "SWB", "TLX", "Express"] as const;
export type BolType = (typeof BOL_TYPES)[number];

// Cost categories are charge codes: the catalogue is CHARGE_CODES in @/lib/chargeCodes.

// Status badge colors for the UI
export const STATUS_COLORS: Record<string, string> = {
  "Billed [IMP]": "#4CAF50",
  "Billed [EXP]": "#4CAF50",
  "Delivery Date Pending From Customer [IMP]": "#FFC107",
  "Pre-Alert Received - Further Transport To Be Booked [IMP]": "#FF9800",
  "Booked For Further Transport [IMP]": "#FFD54F",
  "All Done - Waiting To Be Shipped [IMP]": "#2196F3",
  "All Done - Waiting To Be Shipped [EXP]": "#2196F3",
  "Booking Confirmation Pending [IMP]": "#F44336",
  "Booking Confirmation Pending [EXP]": "#F44336",
  "Pick Up Date Pending From Customer [EXP]": "#CE93D8",
  "Billing [IMP]": "#66BB6A",
  "Billing [EXP]": "#66BB6A",
  "Arrival Notice Sent - Waiting For Instructions [IMP]": "#9E9E9E",
  "Customs Clearance Pending [IMP]": "#F48FB1",
  "Loaded - Customs Clearance In Progress [EXP]": "#F48FB1",
  "Pre-Alert Sent [EXP]": "#9CCC65",
  [CANCELLED_STATUS]: "#78909C",
};

export const CUSTOMS_STATUS_COLORS: Record<string, string> = {
  "Customs Cleared/Released": "#E8F5E9",
  "Paperwork Verified": "#E8F5E9",
  "Paperwork Verification Pending": "#FFF9C4",
  "Waiting For Commercial Paperwork": "#FFFFFF",
};

export function isCompletedStatus(status: string): boolean {
  return ["Billed [IMP]", "Billed [EXP]", "Billed [DOM]"].includes(status);
}

// Neither finished nor cancelled.
export function isActiveStatus(status: string): boolean {
  return !isCompletedStatus(status) && status !== CANCELLED_STATUS;
}
