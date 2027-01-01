// A sailing's load list (Council Outlay 14, A8): what is in the box, for the CFS, the co-loader or
// the agent - one row per shipment with its parties, its cargo and its marks, and the totals. No
// money on it. Pure, so it is tested without the browser; the PDF and the file for Excel are both
// made from the one model.

import type { interfaces } from "@/lib/api/client";
import { csvNumber } from "@/lib/csv";

/** What a shipment counts in a box, as Box utilization has it. */
type BoxRow = interfaces.BoxUtilizationRow;

/** A row of the box by what the shipment declares. */
const declaredRow = (row: BoxRow): BoxRow => (row.declared ? { ...row, ...row.declared } : row);

/** A linked shipment as the load list reads it (a shipments-list row). */
export interface LoadListShipment {
  id: string;
  jobNumber: string;
  houseBolNumber?: string | null;
  shipper?: string | null;
  consignee?: string | null;
  typeOfPackages?: string | null;
  cargoDescription?: string | null;
  deliveryAddress?: string | null;
  hsCode?: string | null;
  /**
   * The sale's Incoterm ("FOB"): prepaid or collect is read from it (freightTermsOf) - an import's
   * Incoterms Origin, an export's Incoterms Destination, as Customs reads it (saleIncotermOf).
   */
  incotermOrigin?: string | null;
  incotermDestination?: string | null;
  /** "Import" or "Export": which of the two Incoterms is the sale's. */
  tradeDirection?: string | null;
}

export interface LoadListRow {
  no: number;
  jobNumber: string;
  houseBol: string;
  shipper: string;
  consignee: string;
  colli: number;
  packages: string;
  weightKg: number;
  volumeCbm: number;
  cargo: string;
  hsCode: string;
  /** "Prepaid (CIF)" / "Collect (FOB)", read from the Incoterm; "" when none is set. */
  freight: string;
  /** "Part shipment" (on a manifest: only what this container holds of it is counted), "DG UN 1263 · class 3", "Not stackable", "Out of gauge", "Temperature controlled", "Weight missing"… */
  marks: string[];
  delivery: string;
  /** What the manifest still lacks for this house ("HS code", "House B/L"…); [] when it is ready (Owl Council 2, L12). */
  missing: string[];
}

export interface LoadList {
  title: string;
  /** The sailing's facts, each a label and its value, in the order they are printed. */
  facts: [string, string][];
  rows: LoadListRow[];
  totals: { shipments: number; colli: number; weightKg: number; volumeCbm: number };
  /** Cancelled shipments still linked: left off the list, and said so. */
  cancelled: number;
  /** The shipments marked Short-shipped (Owl Council 2, L1), by job number: left behind, so left off the list, and named under it. */
  shortShipped: string[];
  /**
   * A manifest's shipments on the sailing's Master Job - on this container of it - that are not linked to
   * the sailing, by job number (Test Council S2-06): this list does not know their cargo, so they are not
   * on it, but they are named under it, never left off unsaid. [] on a load list.
   */
  notLinked: string[];
  /** Under a manifest: each shipment on it that still lacks something, with what it lacks (COL-2508). [] on a load list. */
  lacking: string[];
  madeOn: string;
}

const text = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

// ---- the manifest (Owl Council 2, L12 / C8) -------------------------------------------------------
// The load list was not yet a manifest: no container number, seal, Master B/L, House B/L, HS code or
// prepaid/collect, and one list covered two containers. The manifest is one list per container of
// the sailing's Master Job, with those facts, and a "manifest ready" mark per house naming what it
// still lacks. Nothing is filed from the app (no ENS).

const PREPAID = new Set(["CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DAT", "DDP"]);
const COLLECT = new Set(["EXW", "FCA", "FAS", "FOB"]);

/** Prepaid or collect, read from the sale's Incoterm: the seller pays the main carriage on a C or D term. "" when not known. */
export function freightTermsOf(incoterm: string | null | undefined): string {
  const code = (incoterm ?? "").trim().toUpperCase().slice(0, 3);
  if (PREPAID.has(code)) return `Prepaid (${code})`;
  if (COLLECT.has(code)) return `Collect (${code})`;
  return "";
}

/**
 * Which of a shipment's two Incoterms is the sale's, as Customs reads it (Test Council S2-Q5; the
 * Customs screen's customsIncoterm): an import's Incoterms Origin, an export's Incoterms Destination;
 * a shipment with no direction, whichever is filled in. `field` names it, for what a line lacks.
 */
export function saleIncotermOf(s: Pick<LoadListShipment, "tradeDirection" | "incotermOrigin" | "incotermDestination">): { incoterm: string; field: string } {
  const direction = (s.tradeDirection ?? "").trim().toLowerCase();
  if (direction === "import") return { incoterm: s.incotermOrigin ?? "", field: "Incoterms Origin" };
  if (direction === "export") return { incoterm: s.incotermDestination ?? "", field: "Incoterms Destination" };
  return { incoterm: s.incotermOrigin || s.incotermDestination || "", field: "Incoterm" };
}

/** What a house's manifest line still lacks; [] when it is ready. `freightField` names the Incoterm prepaid / collect is read from. */
export function manifestMissing(r: Pick<LoadListRow, "houseBol" | "shipper" | "consignee" | "cargo" | "hsCode" | "freight" | "colli" | "packages" | "weightKg">, freightField = "Incoterm"): string[] {
  const out: string[] = [];
  if (!r.houseBol) out.push("House B/L");
  if (!r.shipper) out.push("Shipper");
  if (!r.consignee) out.push("Consignee");
  if (!r.cargo) out.push("Cargo description");
  if (!r.hsCode) out.push("HS code");
  if (!r.freight) out.push(`Prepaid / collect (${freightField})`);
  if (!(r.colli > 0)) out.push("Colli");
  if (!r.packages) out.push("Packages");
  if (!(r.weightKg > 0)) out.push("Weight");
  return out;
}

/** A row's marks: what the stuffing must know of. */
export function loadListMarks(row: Pick<BoxRow, "dangerous" | "adr" | "notStackable" | "outOfGauge" | "temperatureControlled" | "weightMissing" | "volumeMissing">): string[] {
  const marks: string[] = [];
  if (row.dangerous) marks.push((row.adr ?? []).length > 0 ? `DG ${row.adr.join(", ")}` : "DG");
  if (row.notStackable) marks.push("Not stackable");
  if (row.outOfGauge) marks.push("Out of gauge");
  if (row.temperatureControlled) marks.push("Temperature controlled");
  if (row.weightMissing) marks.push("Weight missing");
  if (row.volumeMissing) marks.push("Volume missing");
  return marks;
}

/**
 * The load list of a sailing: its counted shipments by job number, with the box's own figures (the
 * ones Box utilization shows). A cancelled shipment is left off, and so is one marked Short-shipped:
 * it was left behind, and a list naming it would say it is in the box. The meters leave both out too.
 * `formatDate` writes a day (YYYY-MM-DD) the app's way; `madeOn` is the day it is made.
 */
export function loadListOf(
  sailing: { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; cutoffTime?: string; departureDate: string | null },
  serviceName: string,
  shipments: readonly LoadListShipment[],
  boxRows: readonly BoxRow[],
  madeOn: string,
  formatDate: (day: string) => string = (d) => d,
): LoadList {
  const byId = new Map(shipments.map((s) => [s.id, s]));
  // Papers go by what the shipment declares, never by what a handling agent measured.
  const counted = boxRows.map(declaredRow).filter((r) => r.counted).sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
  const leftBehind = counted.filter((r) => r.loadState === "short_shipped");
  const rows: LoadListRow[] = counted.filter((r) => r.loadState !== "short_shipped").map((r, i) => {
    const s = byId.get(r.shipmentId);
    // Prepaid or collect from the sale's own Incoterm, by direction (Test Council S2-Q5).
    const sale = saleIncotermOf(s ?? {});
    const line = {
      no: i + 1,
      jobNumber: r.jobNumber,
      houseBol: text(s?.houseBolNumber),
      shipper: text(s?.shipper),
      consignee: text(s?.consignee),
      colli: r.colli,
      // The dimensions' own where the shipment names none, as the master job's manifest has it (MJ32-5793).
      packages: text(s?.typeOfPackages) || text(r.packages),
      weightKg: r.weightKg,
      volumeCbm: r.volumeCbm,
      cargo: text(s?.cargoDescription),
      hsCode: text(s?.hsCode),
      freight: freightTermsOf(sale.incoterm),
      marks: loadListMarks(r),
      delivery: text(s?.deliveryAddress),
    };
    return { ...line, missing: manifestMissing(line, sale.field) };
  });
  const sum = (pick: (r: LoadListRow) => number, decimals: number) => Math.round(rows.reduce((t, r) => t + pick(r), 0) * 10 ** decimals) / 10 ** decimals;
  const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
  return {
    title: `Load list ${name}`,
    facts: [
      ["Service", serviceName],
      ["Vessel / voyage", name],
      ["Port of Loading", sailing.pol],
      ["Port of Discharge", sailing.pod],
      ["HUB", sailing.hub],
      ["Containers", sailing.containerCount > 1 ? `${sailing.containerCount} × ${sailing.containerType}` : sailing.containerType],
      ["Cut-off", sailing.cutoffDate ? [formatDate(sailing.cutoffDate), sailing.cutoffTime].filter(Boolean).join(" ") : "—"],
      ["Departure", sailing.departureDate ? formatDate(sailing.departureDate) : "—"],
    ],
    rows,
    totals: { shipments: rows.length, colli: sum((r) => r.colli, 0), weightKg: sum((r) => r.weightKg, 1), volumeCbm: sum((r) => r.volumeCbm, 3) },
    cancelled: boxRows.length - counted.length,
    shortShipped: leftBehind.map((r) => r.jobNumber),
    notLinked: [],
    lacking: [],
    madeOn: formatDate(madeOn),
  };
}

export const LOAD_LIST_COLUMNS = ["No.", "Shipment", "House B/L", "Shipper", "Consignee", "Colli", "Packages", "Weight (kg)", "Volume (cbm)", "Cargo", "HS code", "Freight", "Marks", "Delivery"] as const;

/** The list as rows of cells for a spreadsheet: the sailing's facts, a blank row, the headings, the shipments, the totals. Numbers plain, so they add up. */
export function loadListCells(list: LoadList): string[][] {
  const n = (v: number) => (v > 0 ? csvNumber(v) : "");
  return [
    [list.title],
    ...list.facts.map(([label, value]) => [label, value]),
    ["Made on", list.madeOn],
    [],
    [...LOAD_LIST_COLUMNS],
    ...list.rows.map((r) => [String(r.no), r.jobNumber, r.houseBol, r.shipper, r.consignee, n(r.colli), r.packages, n(r.weightKg), n(r.volumeCbm), r.cargo, r.hsCode, r.freight, r.marks.join("; "), r.delivery]),
    ["", `Total: ${list.totals.shipments} ${list.totals.shipments === 1 ? "shipment" : "shipments"}`, "", "", "", String(list.totals.colli), "", csvNumber(list.totals.weightKg), csvNumber(list.totals.volumeCbm), "", "", "", "", ""],
    ...(list.cancelled > 0 ? [["", `${list.cancelled} cancelled, not on the list`]] : []),
    ...(list.shortShipped.length > 0 ? [["", `Short-shipped, not on the list: ${list.shortShipped.join(", ")}`]] : []),
    ...(list.notLinked.length > 0 ? [["", notLinkedWords(list.notLinked)]] : []),
    ...(list.lacking.length > 0 ? [["", lackingWords(list.lacking)]] : []),
  ];
}

/** What a manifest says under it of the Master Job's shipments not linked to the sailing (Test Council S2-06). */
export const notLinkedWords = (jobNumbers: readonly string[]): string =>
  `On the Master Job but not linked to this sailing, so not on the list: ${jobNumbers.join(", ")}. Link ${jobNumbers.length === 1 ? "it" : "them"} to the sailing, or take ${jobNumbers.length === 1 ? "it" : "them"} off the Master Job.`;

/** What a manifest says under it of what its shipments still lack: an empty cell alone would pass unseen (COL-2508). */
export const lackingWords = (lacking: readonly string[]): string => `Still missing on this manifest: ${lacking.join("; ")}.`;

/** The file name of a sailing's load list, without its ending: letters, digits, spaces, dashes and underscores only. */
export const loadListFileName = (title: string): string =>
  title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 _-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Load list";

/**
 * Why the manifest cannot be made yet, or null (Test Council S2-13): it is one list per container of
 * the sailing's Master Job, so it waits for the Master Job's read - made before that answered, or
 * when it failed, it printed "Master job: none linked" with no container or seal.
 */
export const manifestNotReady = (masterJob: { answered: boolean; failed: boolean }): string | null =>
  masterJob.answered ? null : masterJob.failed ? "the sailing's Master Job could not be read" : "reading the sailing's Master Job…";

/** What the load list menu makes (Owl Council 2, A8, L12 / C8): the load list or the manifest, as a PDF or a CSV file. */
export type LoadListKind = "pdf" | "csv" | "manifestPdf" | "manifestCsv";

const isManifest = (kind: LoadListKind): boolean => kind === "manifestPdf" || kind === "manifestCsv";

/** Why this file cannot be made yet, or null: a manifest waits for the Master Job's read (manifestNotReady), a load list for nothing. */
export const listUnready = (kind: LoadListKind, masterJob: { answered: boolean; failed: boolean }): string | null => (isManifest(kind) ? manifestNotReady(masterJob) : null);

/** A file the browser could not make, named as the one asked for: it is made in the browser, so there are no server's words to show. */
export const listFailedWords = (kind: LoadListKind): string =>
  `The ${isManifest(kind) ? "manifest's" : "load list's"} ${kind === "pdf" || kind === "manifestPdf" ? "PDF" : "CSV file"} could not be made. Try again.`;

/** What one container holds of a shipment that is on more than one; a figure not known is 0. */
export interface ContainerPart {
  shipmentId: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  /** The dangerous goods in it; left out when it is not known which container they are in. */
  adr?: readonly string[];
}

/** The mark of a shipment on more than one container: its row counts this container's part only. */
export const PART_SHIPMENT = "Part shipment";

/** A sailing's Master Job as the manifest reads it: its Master B/L, booking and containers with the shipments on each. */
export interface ManifestMasterJob {
  mczNumber: string;
  masterBolNumber: string;
  bookingNumber: string;
  containers: { containerNumber: string; sealNumber: string; type: string; shipmentIds: string[]; parts?: readonly ContainerPart[] }[];
  /** Its shipments by job number, the sailing's own or not (Test Council S2-06); left out by an API from before it. */
  houses?: readonly { shipmentId: string; jobNumber: string }[];
}

/**
 * The manifest of a sailing (Owl Council 2, L12 / C8): one list per container of its Master Job, the
 * container's number and seal and the Master B/L and booking among its facts; the shipments on no
 * container of the Master Job are a last list of their own, so nobody is left off. Without a Master
 * Job the sailing's one load list, titled a manifest, says so in its facts. A shipment on the Master
 * Job that is not linked to the sailing has no cargo on its lists, so each list names those of its
 * container under it (Test Council S2-06) - the ones on no container on the last list. A shipment on
 * more than one container is marked "Part shipment" on each and counted with that container's figures
 * only; one nobody gave for it is left empty and named under the list, never the whole shipment's.
 */
export function manifestsOf(
  sailing: Parameters<typeof loadListOf>[0],
  serviceName: string,
  shipments: readonly LoadListShipment[],
  boxRows: readonly BoxRow[],
  masterJob: ManifestMasterJob | null,
  madeOn: string,
  formatDate: (day: string) => string = (d) => d,
): LoadList[] {
  const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
  // The Master Job's shipments that are not linked to the sailing - cancelled or not, a linked one is on its lists - by job number.
  const linked = new Set(boxRows.map((r) => r.shipmentId));
  const notLinked = (masterJob?.houses ?? []).filter((h) => !linked.has(h.shipmentId));
  const jobsOf = (pick: (shipmentId: string) => boolean) =>
    notLinked
      .filter((h) => pick(h.shipmentId))
      .map((h) => h.jobNumber)
      .sort((a, b) => a.localeCompare(b));
  const of = (rows: readonly BoxRow[], title: string, facts: [string, string][], unlinked: string[], split: ReadonlySet<string> = new Set()): LoadList => {
    const whole = loadListOf(sailing, serviceName, shipments, rows, madeOn, formatDate);
    const parts = new Set(rows.filter((r) => split.has(r.shipmentId)).map((r) => r.jobNumber));
    const list = parts.size === 0 ? whole : { ...whole, rows: whole.rows.map((r) => (parts.has(r.jobNumber) ? { ...r, marks: [PART_SHIPMENT, ...r.marks] } : r)) };
    return { ...list, title, facts: [...list.facts.filter(([label]) => label !== "Containers"), ...facts], notLinked: unlinked, lacking: list.rows.filter((r) => r.missing.length > 0).map((r) => `${r.jobNumber} (${r.missing.join(", ")})`) };
  };
  if (!masterJob || masterJob.containers.length === 0) {
    return [of(boxRows, `Manifest ${name}`, [["Master job", masterJob?.mczNumber || "none linked"], ["Master B/L", masterJob?.masterBolNumber || "—"], ["Booking", masterJob?.bookingNumber || "—"], ["Container", "—"]], jobsOf(() => true))];
  }
  const placed = new Set(masterJob.containers.flatMap((c) => c.shipmentIds));
  const split = new Set(boxRows.map((r) => r.shipmentId).filter((id) => masterJob.containers.filter((c) => c.shipmentIds.includes(id)).length > 1));
  const partOf = (row: BoxRow, c: ManifestMasterJob["containers"][number]): BoxRow => {
    if (!split.has(row.shipmentId)) return row;
    const part = c.parts?.find((p) => p.shipmentId === row.shipmentId) ?? { colli: 0, weightKg: 0, volumeCbm: 0, adr: undefined };
    return { ...row, colli: part.colli, weightKg: part.weightKg, volumeCbm: part.volumeCbm, weightMissing: !(part.weightKg > 0), volumeMissing: !(part.volumeCbm > 0), declared: undefined, ...(part.adr ? { dangerous: part.adr.length > 0, adr: [...part.adr] } : {}) };
  };
  const lists = masterJob.containers.map((c) =>
    of(
      boxRows.filter((r) => c.shipmentIds.includes(r.shipmentId)).map((r) => partOf(r, c)),
      `Manifest ${name} — ${c.containerNumber || "container"}`,
      [
        ["Container", [c.containerNumber || "no number yet", c.type].filter(Boolean).join(" · ")],
        ["Seal", c.sealNumber || "—"],
        ["Master B/L", masterJob.masterBolNumber || "—"],
        ["Booking", masterJob.bookingNumber || "—"],
      ],
      jobsOf((id) => c.shipmentIds.includes(id)),
      split,
    ),
  );
  const rest = boxRows.filter((r) => !placed.has(r.shipmentId));
  const restNotLinked = jobsOf((id) => !placed.has(id));
  if (rest.some((r) => r.counted) || restNotLinked.length > 0) {
    lists.push(
      of(rest, `Manifest ${name} — not on a container yet`, [["Container", "not on a container of the master job"], ["Seal", "—"], ["Master B/L", masterJob.masterBolNumber || "—"], ["Booking", masterJob.bookingNumber || "—"]], restNotLinked),
    );
  }
  return lists;
}

/**
 * What each shipment, by job number, still lacks on the manifests; [] when it is ready on all of them. One on several
 * containers is judged by each container's own part: what only some of them lack names the container ("Colli on MSCU6119027 · 40' HC").
 */
export function manifestMissingOf(lists: readonly LoadList[]): Map<string, string[]> {
  const lines = new Map<string, { container: string; missing: string[] }[]>();
  for (const list of lists) {
    const container = list.facts.find(([label]) => label === "Container")?.[1] ?? "";
    for (const r of list.rows) lines.set(r.jobNumber, [...(lines.get(r.jobNumber) ?? []), { container, missing: r.missing }]);
  }
  return new Map(
    [...lines].map(([jobNumber, on]) => {
      const lacked = [...new Set(on.flatMap((l) => l.missing))];
      return [jobNumber, lacked.flatMap((what) => (on.every((l) => l.missing.includes(what)) ? [what] : on.filter((l) => l.missing.includes(what)).map((l) => `${what} on ${l.container}`)))];
    }),
  );
}

/** Every manifest's cells one after another, a blank row between, for one spreadsheet. */
export const manifestCells = (lists: readonly LoadList[]): string[][] => lists.flatMap((l, i) => [...(i > 0 ? [[], []] : []), ...loadListCells(l)]);
