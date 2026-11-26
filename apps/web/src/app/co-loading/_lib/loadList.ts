// A sailing's load list (Council Outlay 14, A8): what is in the box, for the CFS, the co-loader or
// the agent - one row per shipment with its parties, its cargo and its marks, and the totals. No
// money on it. Pure, so it is tested without the browser; the PDF and the file for Excel are both
// made from the one model.

import type { BoxRow } from "./boxUtilization";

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
  /** The sale's Incoterm ("FOB"): prepaid or collect is read from it (freightTermsOf). */
  incotermOrigin?: string | null;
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
  /** "DG UN 1263 · class 3", "Not stackable", "Out of gauge", "Temperature controlled", "Weight missing"… */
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

/** What a house's manifest line still lacks; [] when it is ready. */
export function manifestMissing(r: Pick<LoadListRow, "houseBol" | "shipper" | "consignee" | "cargo" | "hsCode" | "freight" | "colli" | "packages" | "weightKg">): string[] {
  const out: string[] = [];
  if (!r.houseBol) out.push("House B/L");
  if (!r.shipper) out.push("Shipper");
  if (!r.consignee) out.push("Consignee");
  if (!r.cargo) out.push("Cargo description");
  if (!r.hsCode) out.push("HS code");
  if (!r.freight) out.push("Prepaid / collect (Incoterm)");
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
 * it was left behind, and a list naming it would say it is in the box. (The meters still count a
 * short-shipped one until it is moved or taken off, so after a departure the two can differ.)
 * `formatDate` writes a day (YYYY-MM-DD) the app's way; `madeOn` is the day it is made.
 */
export function loadListOf(
  sailing: { vessel: string; voyage: string; pol: string; pod: string; hub: string; containerType: string; containerCount: number; cutoffDate: string | null; departureDate: string | null },
  serviceName: string,
  shipments: readonly LoadListShipment[],
  boxRows: readonly BoxRow[],
  madeOn: string,
  formatDate: (day: string) => string = (d) => d,
): LoadList {
  const byId = new Map(shipments.map((s) => [s.id, s]));
  const counted = boxRows.filter((r) => r.counted).sort((a, b) => a.jobNumber.localeCompare(b.jobNumber));
  const leftBehind = counted.filter((r) => r.loadState === "short_shipped");
  const rows: LoadListRow[] = counted.filter((r) => r.loadState !== "short_shipped").map((r, i) => {
    const s = byId.get(r.shipmentId);
    const line = {
      no: i + 1,
      jobNumber: r.jobNumber,
      houseBol: text(s?.houseBolNumber),
      shipper: text(s?.shipper),
      consignee: text(s?.consignee),
      colli: r.colli,
      packages: text(s?.typeOfPackages),
      weightKg: r.weightKg,
      volumeCbm: r.volumeCbm,
      cargo: text(s?.cargoDescription),
      hsCode: text(s?.hsCode),
      freight: freightTermsOf(s?.incotermOrigin),
      marks: loadListMarks(r),
      delivery: text(s?.deliveryAddress),
    };
    return { ...line, missing: manifestMissing(line) };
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
      ["Cut-off", sailing.cutoffDate ? formatDate(sailing.cutoffDate) : "—"],
      ["Departure", sailing.departureDate ? formatDate(sailing.departureDate) : "—"],
    ],
    rows,
    totals: { shipments: rows.length, colli: sum((r) => r.colli, 0), weightKg: sum((r) => r.weightKg, 1), volumeCbm: sum((r) => r.volumeCbm, 3) },
    cancelled: boxRows.length - counted.length,
    shortShipped: leftBehind.map((r) => r.jobNumber),
    madeOn: formatDate(madeOn),
  };
}

export const LOAD_LIST_COLUMNS = ["No.", "Shipment", "House B/L", "Shipper", "Consignee", "Colli", "Packages", "Weight (kg)", "Volume (cbm)", "Cargo", "HS code", "Freight", "Marks", "Delivery"] as const;

/** The list as rows of cells for a spreadsheet: the sailing's facts, a blank row, the headings, the shipments, the totals. Numbers plain, so they add up. */
export function loadListCells(list: LoadList): string[][] {
  const n = (v: number) => (v > 0 ? String(v) : "");
  return [
    [list.title],
    ...list.facts.map(([label, value]) => [label, value]),
    ["Made on", list.madeOn],
    [],
    [...LOAD_LIST_COLUMNS],
    ...list.rows.map((r) => [String(r.no), r.jobNumber, r.houseBol, r.shipper, r.consignee, n(r.colli), r.packages, n(r.weightKg), n(r.volumeCbm), r.cargo, r.hsCode, r.freight, r.marks.join("; "), r.delivery]),
    ["", `Total: ${list.totals.shipments} ${list.totals.shipments === 1 ? "shipment" : "shipments"}`, "", "", "", String(list.totals.colli), "", String(list.totals.weightKg), String(list.totals.volumeCbm), "", "", ""],
    ...(list.cancelled > 0 ? [["", `${list.cancelled} cancelled, not on the list`]] : []),
    ...(list.shortShipped.length > 0 ? [["", `Short-shipped, not on the list: ${list.shortShipped.join(", ")}`]] : []),
  ];
}

/** The file name of a sailing's load list, without its ending: letters, digits, spaces, dashes and underscores only. */
export const loadListFileName = (title: string): string =>
  title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 _-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Load list";

/** A sailing's Master Job as the manifest reads it: its Master B/L, booking and containers with the shipments on each. */
export interface ManifestMasterJob {
  mczNumber: string;
  masterBolNumber: string;
  bookingNumber: string;
  containers: { containerNumber: string; sealNumber: string; type: string; shipmentIds: string[] }[];
}

/**
 * The manifest of a sailing (Owl Council 2, L12 / C8): one list per container of its Master Job, the
 * container's number and seal and the Master B/L and booking among its facts; the shipments on no
 * container of the Master Job are a last list of their own, so nobody is left off. Without a Master
 * Job the sailing's one load list, titled a manifest, says so in its facts.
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
  const of = (rows: readonly BoxRow[], title: string, facts: [string, string][]) => {
    const list = loadListOf(sailing, serviceName, shipments, rows, madeOn, formatDate);
    return { ...list, title, facts: [...list.facts.filter(([label]) => label !== "Containers"), ...facts] };
  };
  if (!masterJob || masterJob.containers.length === 0) {
    return [of(boxRows, `Manifest ${name}`, [["Master job", masterJob?.mczNumber || "none linked"], ["Master B/L", masterJob?.masterBolNumber || "—"], ["Booking", masterJob?.bookingNumber || "—"], ["Container", "—"]])];
  }
  const placed = new Set(masterJob.containers.flatMap((c) => c.shipmentIds));
  const lists = masterJob.containers.map((c) =>
    of(
      boxRows.filter((r) => c.shipmentIds.includes(r.shipmentId)),
      `Manifest ${name} — ${c.containerNumber || "container"}`,
      [
        ["Container", [c.containerNumber || "no number yet", c.type].filter(Boolean).join(" · ")],
        ["Seal", c.sealNumber || "—"],
        ["Master B/L", masterJob.masterBolNumber || "—"],
        ["Booking", masterJob.bookingNumber || "—"],
      ],
    ),
  );
  const rest = boxRows.filter((r) => !placed.has(r.shipmentId));
  if (rest.some((r) => r.counted)) {
    lists.push(of(rest, `Manifest ${name} — not on a container yet`, [["Container", "not on a container of the master job"], ["Seal", "—"], ["Master B/L", masterJob.masterBolNumber || "—"], ["Booking", masterJob.bookingNumber || "—"]]));
  }
  return lists;
}

/** Every manifest's cells one after another, a blank row between, for one spreadsheet. */
export const manifestCells = (lists: readonly LoadList[]): string[][] => lists.flatMap((l, i) => [...(i > 0 ? [[], []] : []), ...loadListCells(l)]);
