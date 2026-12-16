import { APIError } from "encore.dev/api";

// The keys of the House B/L's figures, as Document Reading writes them (apps/web documents/_components
// DocumentReadingWorkflow writeBlDetails): the House B/L they are of, its Colli, kg and m³, and when it was read.
const HOUSE_BL_KEYS = ["houseBol", "colli", "weightKg", "volumeCbm", "readAt"] as const;

/**
 * The House B/L's figures are taken only as Document Reading writes them (review of system-23): an object of
 * exactly HOUSE_BL_KEYS - a House B/L, three numbers of 0 or more and the time it was read. Anyone who may patch
 * Shipment Details could store any object, which Cargo Details and the Warehouse tab then read as the B/L's.
 */
export function checkHouseBlFigures(value: string): void {
  // Empty clears the figures.
  if (!value) return;
  let figures: unknown;
  try {
    figures = JSON.parse(value);
  } catch {
    figures = null;
  }
  const o = figures && typeof figures === "object" && !Array.isArray(figures) ? (figures as Record<string, unknown>) : null;
  const keys = o ? Object.keys(o) : [];
  const figure = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  const asWritten =
    !!o &&
    keys.length === HOUSE_BL_KEYS.length &&
    HOUSE_BL_KEYS.every((k) => keys.includes(k)) &&
    figure(o.colli) &&
    figure(o.weightKg) &&
    figure(o.volumeCbm) &&
    typeof o.houseBol === "string" &&
    !!o.houseBol.trim() &&
    typeof o.readAt === "string" &&
    !Number.isNaN(Date.parse(o.readAt));
  if (!asWritten) {
    throw APIError.invalidArgument(
      "Bill Of Lading details must be { houseBol, colli, weightKg, volumeCbm, readAt }: the House B/L, its Colli, kg and CBM as numbers of 0 or more, and when it was read",
    );
  }
}
