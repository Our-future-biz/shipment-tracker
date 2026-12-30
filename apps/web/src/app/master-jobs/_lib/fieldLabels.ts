import { modeLabel, type JobMode } from "@/lib/jobMode";
import { COLUMN_MAP } from "@/lib/columnConfig";

/** The carrier's release of the Master B/L. The shipments keep their own release, under dates of the same names. */
export const RELEASE_ROWS = [
  { key: "originalsReceivedDate", label: "Carrier's Originals Received" },
  { key: "telexReleaseReceivedDate", label: "Carrier's Telex Release" },
  { key: "deliveryOrderDate", label: "Carrier's Delivery Order" },
] as const;

/** Fields whose name here differs from the Shipments column's, or that have no column there. */
const FIELD_LABELS: Record<string, string> = {
  mczNumber: "Master Job",
  equipment: "Equipment",
  estimatedDeparture: "ETD Estimated",
  actualDeparture: "ATD Actual",
  estimatedArrival: "ETA Estimated",
  actualArrival: "ATA Actual",
  closingDate: "Closing Date (Cargo Closing)",
  masterBolNumber: "Master BoL Number",
  masterBolType: "Master BoL Type",
  totalWeightKg: "Total Weight In KG",
  ...Object.fromEntries(RELEASE_ROWS.map(({ key, label }) => [key, label])),
};

/** A master job's field by the name its page gives it, in the words of its freight mode. */
export const masterJobFieldLabel = (fieldKey: string, names: JobMode): string =>
  modeLabel(fieldKey, FIELD_LABELS[fieldKey] ?? COLUMN_MAP.get(fieldKey)?.title ?? fieldKey, names);
