// What a save of a master job's own fields is held to, on the server too: the lists its screen offers, the
// lengths, the cargo figures and the years its dates may be of. A value sent back as it is stored is no change
// and passes, so a master job keeping one from before a rule is saved as before. Pure.

/** The lists of the master job's dropdowns (the web's lib/columnConfig DROPDOWN_OPTIONS); its Freight Mode has its own (lib/fieldDefaults). */
const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DPU", "DAP", "DDP"];
const LISTS: Record<string, { label: string; values: readonly string[] }> = {
  loadType: { label: "Load Type", values: ["Full Load", "Consolidation", "Project Shipment"] },
  tradeDirection: { label: "Trade Direction", values: ["Import", "Export", "Domestic"] },
  masterBolType: { label: "Master BoL Type", values: ["OBL", "SWB", "Telex", "OMBL ok"] },
  serviceName: { label: "Service Name", values: ["ISHA", "Domestic"] },
  incotermOrigin: { label: "Incoterms Origin", values: INCOTERMS },
  incotermDestination: { label: "Incoterms Destination", values: INCOTERMS },
};

/** The longest Master B/L number, as on creating a master job. */
export const MASTER_BOL_MAX = 100;
/** The longest of the other texts. */
export const MASTER_JOB_TEXT_MAX = 500;

/** How many years from this one a date may be, as the date boxes have it (web typedDate YEAR_SPAN). */
const YEAR_SPAN = 20;

const FIGURES = { totalWeightTons: "Total Weight", totalVolumeCbm: "Total Volume" } as const;
// A minus as typed or as a text processor writes it.
const MINUS = /^[-−–]/;

/** Whether the value is the one stored (null and "" are both none). */
const isStored = (value: unknown, stored: unknown) => String(value ?? "") === String(stored ?? "");

/**
 * A figure as people type it, with a decimal point and no spaces: "1 500,5" is 1500.5. Of a comma and a point the last
 * is the decimal mark; a comma alone is one whatever follows it, as for every volume and ton (web volumeInputText).
 */
function figure(typed: string): string {
  const t = typed.replace(/\s/g, "");
  const thousands = t.lastIndexOf(",") > t.lastIndexOf(".") ? /\./g : /,/g;
  return t.replace(thousands, "").replace(",", ".");
}

/**
 * The changed fields of `data` as they are stored, set on it - a listed value in the list's spelling, COLLI without its
 * thousands separators, a figure with a decimal point - or why the save is refused.
 */
export function masterJobFieldsRefusal(data: Record<string, unknown>, stored: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string" || !value || isStored(value, stored[key])) continue;
    const max = key === "masterBolNumber" ? MASTER_BOL_MAX : MASTER_JOB_TEXT_MAX;
    if (value.length > max) return `${key === "masterBolNumber" ? "Master B/L" : wordsOf(key)} is too long (at most ${max} characters)`;
    const list = LISTS[key];
    if (list) {
      const listed = list.values.find((v) => v.toLowerCase() === value.toLowerCase());
      if (!listed) return `${list.label} must be one of ${list.values.join(", ")}, or empty`;
      data[key] = listed;
    }
    if (key === "pcs") {
      if (MINUS.test(value)) return "COLLI can't be negative";
      const colli = /^\d{1,3}([ ,.\u00a0]\d{3})+$/.test(value) ? value.replace(/\D/g, "") : value;
      if (!/^\d+$/.test(colli)) return `COLLI must be a whole number, not "${value}"`;
      data[key] = colli;
    }
    if (key in FIGURES) {
      const label = FIGURES[key as keyof typeof FIGURES];
      if (MINUS.test(value)) return `${label} can't be negative`;
      const number = figure(value);
      if (!/^(\d+\.?\d*|\.\d+)$/.test(number)) return `${label} must be a number, not "${value}"`;
      data[key] = number;
    }
  }
  return null;
}

/** Why a master job's date (YYYY-MM-DD) is refused by its year, or null: a slip such as 2062 or 0026. */
export function yearRefusal(label: string, day: string, today: string): string | null {
  const year = Number(day.slice(0, 4));
  return Math.abs(year - Number(today.slice(0, 4))) > YEAR_SPAN ? `${label}: ${year} is more than ${YEAR_SPAN} years from today` : null;
}

/** The fields the screen names otherwise than by their key. */
const LABELS: Record<string, string> = { supplierPic: "Supplier's Contact", shippingLine: "Shipping line / Coloader", pcs: "COLLI", pol: "Port of Loading", pod: "Port of Discharge", hub: "HUB" };

/** A field's name as the screen has it ("bookingNumber" is "Booking Number"), for a refusal. */
export function wordsOf(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const spaced = key.replace(/([A-Z])/g, " $1");
  return `${spaced[0]!.toUpperCase()}${spaced.slice(1)}`;
}
