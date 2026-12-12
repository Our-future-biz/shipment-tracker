// Which shipments go on which master job (owner decision, 19 Nov 2026): only those of its filling,
// told by the Load Type - a CZLCL (Consolidation) job on a CZCONSOL master, a CZFCL (Full Load) one
// on a CZFULL master, a Project Shipment on a PROJECT one; an air, rail or road job by its Load Type
// too. The server holds the rule (shipments lib/masterJobKind); here it only narrows what is offered.

type Kinded = { loadType?: string | null };

const filled = (loadType: string | null | undefined): string => (loadType ?? "").trim();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The distinct Load Types of these shipments, as first written; those without one say nothing. */
export function loadTypesOf(shipments: readonly Kinded[]): string[] {
  const out: string[] = [];
  for (const s of shipments) {
    const own = filled(s.loadType);
    if (own && !out.some((k) => same(k, own))) out.push(own);
  }
  return out;
}

/**
 * A master job's filling: its own Load Type, else - a plain MCZ - the one of the shipments on it.
 * "mixed" for a plain one already holding two (linked before the rule): it takes no more of either.
 */
export function masterJobKindOf(masterLoadType: string | null | undefined, houses: readonly Kinded[]): string | "mixed" | null {
  const own = filled(masterLoadType);
  if (own) return own;
  const kinds = loadTypesOf(houses);
  return kinds.length > 1 ? "mixed" : (kinds[0] ?? null);
}

/** Whether shipments of these Load Types may go on a master job of this filling. */
export function kindFits(kind: string | "mixed" | null, loadTypes: readonly string[]): boolean {
  if (kind === "mixed") return loadTypes.length === 0;
  return !kind || loadTypes.every((k) => same(k, kind));
}

/** Whether one shipment fits a master job of this filling: one without a Load Type fits any. */
export function shipmentFits(kind: string | "mixed" | null, shipment: Kinded): boolean {
  const own = filled(shipment.loadType);
  if (kind === "mixed") return !own;
  return !kind || !own || same(own, kind);
}

// Only shipments of one freight mode go on a master job (owner decision, 9 Dec 2026): a rail
// Consolidation never joins sea LCL ones. Its mode is its own Freight Mode, else its shipments' one;
// a shipment without a Freight Mode fits any. The server holds the rule (shipments lib/masterJobKind).

/**
 * A freight mode as the rule compares it, read as the server reads a stored one (shipments lib/fieldDefaults
 * freightModeOf): by its first word, so "Sea", "Sea FCL", "Ocean Freight" and "Sea Freight" are one mode; Sea Break
 * Bulk is its own. One it does not know is compared as it is written.
 */
export const modeKey = (mode: string | null | undefined): string => {
  const t = (mode ?? "").trim().toLowerCase();
  if (/^(sea\s+)?break\s*bulk$/.test(t)) return "sea break bulk";
  const word = /^(sea|ocean|air|rail|road)\b/.exec(t)?.[1];
  if (word) return word === "ocean" ? "sea" : word;
  return t.replace(/\s+freight$/, "");
};

/** The mode a master job takes: its own, else the one of these shipments; "mixed" when they hold several; null when none says. */
export function masterJobModeKindOf(masterMode: string | null | undefined, houses: readonly { freightMode?: string | null }[]): string | "mixed" | null {
  const own = filled(masterMode);
  if (own) return own;
  const modes: string[] = [];
  for (const h of houses) {
    const m = filled(h.freightMode);
    if (m && !modes.some((x) => modeKey(x) === modeKey(m))) modes.push(m);
  }
  return modes.length > 1 ? "mixed" : (modes[0] ?? null);
}

/** Whether one shipment fits a master job of this mode: one without a Freight Mode fits any. */
export function shipmentModeFits(mode: string | "mixed" | null, shipment: { freightMode?: string | null }): boolean {
  const own = filled(shipment.freightMode);
  if (!own || !mode) return true;
  return mode !== "mixed" && modeKey(own) === modeKey(mode);
}
