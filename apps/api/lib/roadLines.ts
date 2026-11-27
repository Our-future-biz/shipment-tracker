// The road price lines as the customer reads them (Owl Council 3, S3): the trucking rate engine labels its lines
// with its working notes ("Freight D1, zone 3, 0–500 kg — charged at the 500–1000 kg price (break-point,
// cheaper)", "Fuel surcharge 12 % (index 2026-10; 2026-11 not set)", "Customer uplift +3 %"). Staff see those in
// Trucking; a quote's selling lines and the job's selling lines - what the customer's invoice prints - say what
// the customer pays for, and a customer uplift is folded into the freight. Every charge keeps its own charge
// code (F8). Pure; shared by Trucking (the job's lines) and Sales (the quote's lines).

/** A price line as the engine gives it (trucking PriceLine). */
export interface RoadLine {
  code: string;
  label: string;
  qty: number;
  unit: string;
  unitPrice: number;
  amount: number;
}

/**
 * The Costs Breakdown charge code of a line (Owl Council 3, F8): fuel, toll, ADR, waiting and the other
 * surcharges under their own code; a line that already carries a charge code keeps it; the rest is road freight.
 */
export const LINE_CHARGE_CODE: Record<string, string> = {
  FUEL: "road_fuel",
  TOLL: "road_toll",
  ADR: "road_dangerous_goods",
  WAITING_TIME: "waiting_time",
  REDELIVERY: "redelivery",
  TAIL_LIFT: "tail_lift",
  TIME_WINDOW: "timed_delivery",
  REMOTE_AREA: "remote_area",
};
export const chargeCodeOf = (lineCode: string): string => LINE_CHARGE_CODE[lineCode] ?? (/^[a-z][a-z0-9_]*$/.test(lineCode) ? lineCode : "road_freight");

/** The service levels in the customer's words. */
export const LEVEL_WORDS: Record<string, string> = {
  D1: "next working day",
  D2: "2 working days",
  D3: "3 working days",
  D4: "4 working days",
  EXP_SAMEDAY: "Express, same day",
  EXP_1000: "Express by 10:00",
  EXP_1200: "Express by 12:00",
  EXP_FIXED: "Express, fixed day",
};

const SURCHARGE_WORDS: Record<string, string> = {
  FUEL: "Fuel surcharge",
  TOLL: "Road toll",
  ADR: "Dangerous goods (ADR)",
  TAIL_LIFT: "Tail lift",
  AVIZACE: "Delivery notice",
  TIME_WINDOW: "Delivery in a time window",
  B2C: "Delivery to a private person",
  WAITING_TIME: "Waiting time",
  REDELIVERY: "Second delivery",
  INSURANCE: "Insurance",
  REMOTE_AREA: "Remote area",
  NON_STACKABLE: "Non-stackable goods",
};

const pct = (n: number) => `${Math.round(n * 10000) / 100}`.replace(/\.0+$/, "");
const cents = (n: number) => Math.round(n * 100) / 100;

/** One line in the customer's words; `level` the service level's code. */
export function customerLabel(line: RoadLine, level: string | null): string {
  if (line.code === "FREIGHT") return `Road transport${level && LEVEL_WORDS[level] ? ` (${LEVEL_WORDS[level]})` : ""}`;
  if (line.code === "DISCOUNT") return `Discount ${pct(-line.unitPrice)} %`;
  const words = SURCHARGE_WORDS[line.code];
  if (!words) return line.label;
  // A percentage line (unit "base") says its rate; any other its words only (the engine's notes and minimums dropped).
  return line.unit === "base" && line.unitPrice ? `${words} ${pct(line.unitPrice)} %` : words;
}

/**
 * The lines as the customer reads them: each in its words, and a customer uplift (a DISCOUNT line above 0) folded
 * into the freight line, which then reads as one amount; the total stays the same.
 */
export function customerLines<L extends RoadLine>(lines: readonly L[], level: string | null): L[] {
  const uplift = lines.filter((l) => l.code === "DISCOUNT" && l.amount > 0).reduce((n, l) => n + l.amount, 0);
  const freightAt = lines.findIndex((l) => l.code === "FREIGHT");
  return lines
    .filter((l) => !(uplift > 0 && freightAt >= 0 && l.code === "DISCOUNT" && l.amount > 0))
    .map((l) => {
      const label = customerLabel(l, level);
      if (uplift > 0 && l === lines[freightAt]) {
        const amount = cents(l.amount + uplift);
        return { ...l, label, qty: 1, unit: l.unit === "trip" ? "trip" : "shipment", unitPrice: amount, amount };
      }
      return { ...l, label };
    });
}

/** The fuel clause on a quote (Owl Council 3, D23). */
export const FUEL_CLAUSE =
  "The fuel surcharge follows the fuel index of the month of loading: it is set again by that month's index when the order is booked.";

/** The billing basis said on a quote (Owl Council 3, S3). */
export const MEASURED_CLAUSE = "Billed on the chargeable weight of the goods as measured at loading, when it is above what was quoted.";
