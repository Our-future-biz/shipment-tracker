import type { interfaces } from "@/lib/api/client";
import { csvNumber } from "@/lib/csv";
import { freightTermsOf, manifestsOf, saleIncotermOf, type LoadList } from "@/lib/loadList";
import { sailingWeek } from "@/lib/sailingWords";

// The papers for the carrier made from a master job (Council Outlay 17, E2): the shipping instruction and the VGM list,
// each one model for its PDF, its file for Excel and the text to paste, and the cargo manifest a sailing has too
// (lib/loadList). Each says what is missing before it is sent. Pure; the app sends none of them.

export type CarrierPapers = interfaces.MasterJobCarrierPapers;

export interface PaperColumn {
  label: string;
  /** Its share of the page's width. */
  width: number;
}

export interface CarrierPaper {
  title: string;
  /** Printed on top, each with its label; a party keeps its lines. */
  facts: [label: string, value: string][];
  columns: PaperColumn[];
  /** A number is written the reader's way: with a point on paper, with a comma in the file for Excel. */
  rows: (string | number)[][];
  total: (string | number)[] | null;
  madeOn: string;
}

/** A paper and what it still lacks, in words; shown in the window, never on the paper. */
export interface MadePaper {
  paper: CarrierPaper;
  missing: string[];
}

export type FormatDay = (day: string) => string;

const line = (...parts: (string | null | undefined)[]) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
const unique = (values: readonly string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))];
const sum = (values: readonly number[], decimals: number) => Math.round(values.reduce((t, v) => t + v, 0) * 10 ** decimals) / 10 ** decimals;
const at = (day: string | null, time: string, formatDay: FormatDay) => (day ? line(formatDay(day), time) : "");

/** What shipments lack, each named once: one on two containers has a row on each. */
const lackedBy = (what: string, jobNumbers: readonly string[]): string[] => {
  const jobs = unique(jobNumbers);
  return jobs.length > 0 ? [`${what}: ${jobs.join(", ")}`] : [];
};

/** What a typed weight is kept by: the container's number, so that a list read again never puts it beside another one; its place while it has none. */
export const vgmKey = (c: Pick<interfaces.MasterJobPaperContainer, "containerNumber">, i: number): string => c.containerNumber.trim() || `#${i}`;

const containerName = (c: Pick<interfaces.MasterJobPaperContainer, "containerNumber">, i: number) => c.containerNumber.trim() || `container ${i + 1}`;

function voyageMissing({ vessel, voyage, freightMode }: CarrierPapers["masterJob"]): string[] {
  if (/^rail/i.test(freightMode.trim())) return [];
  // "WEEK 44" is no vessel yet.
  return [...(!vessel.trim() || sailingWeek(vessel) !== null ? ["Vessel"] : []), ...(voyage.trim() ? [] : ["Voyage"])];
}

/** The cargo manifest: one list per container, those on none last. The one a sailing of Co-Loading makes, from either page. */
export function manifestOf(papers: CarrierPapers, madeOn: string, formatDay: FormatDay): LoadList[] {
  const { masterJob: mj, containers, shipments, rows } = papers;
  const sailing = { ...mj, containerType: "", containerCount: 1, cutoffDate: mj.closingDate, departureDate: mj.estimatedDeparture };
  const lists = manifestsOf(sailing, mj.serviceName, shipments, rows, { ...mj, containers }, madeOn, formatDay);
  // A vessel not known yet leaves a title of nothing: it goes by the master job's number.
  return lists.map((list) => {
    const [, which] = list.title.split(" — ");
    return { ...list, title: [`Manifest ${mj.mczNumber}`, which].filter(Boolean).join(" — ") };
  });
}

export function manifestLacks(papers: CarrierPapers, lists: readonly LoadList[]): string[] {
  const { masterJob: mj, containers } = papers;
  return [
    ...(mj.masterBolNumber.trim() ? [] : ["Master B/L number"]),
    ...(mj.bookingNumber.trim() ? [] : ["Booking number"]),
    ...voyageMissing(mj),
    ...containersLack(papers),
    ...(containers.length > 0 ? containers.flatMap((c, i) => (c.sealNumber.trim() ? [] : [`Seal of ${containerName(c, i)}`])) : []),
    ...unique(lists.flatMap((l) => l.lacking)),
  ];
}

function containersLack({ containers, rows }: CarrierPapers): string[] {
  if (containers.length === 0) return ["Containers"];
  const placed = new Set(containers.flatMap((c) => c.shipmentIds));
  return [
    ...containers.flatMap((c, i) => (c.containerNumber.trim() ? [] : [`Number of container ${i + 1}`])),
    ...lackedBy("On no container", rows.filter((r) => r.counted && r.loadState !== "short_shipped" && !placed.has(r.shipmentId)).map((r) => r.jobNumber)),
  ];
}

/** What the person adds in the window; none of it is kept. */
export interface TypedForSi {
  notify: string;
  /** "Prepaid" | "Collect" | "" */
  freight: string;
}

/** Prepaid or collect as the master job's own Incoterm has it; "" when it says neither. */
export const usualFreight = ({ masterJob }: CarrierPapers): string => freightTermsOf(saleIncotermOf(masterJob).incoterm).split(" ")[0] ?? "";

/**
 * The shipping instruction: the parties and the voyage of the Master B/L, and one row per container with what is in it.
 * No shipment, no customer of ours is named on it: the carrier's B/L names the master job's own parties.
 */
export function shippingInstructionOf(papers: CarrierPapers, typed: TypedForSi, madeOn: string, formatDay: FormatDay): MadePaper {
  const { masterJob: mj, containers } = papers;
  const lists = manifestOf(papers, madeOn, formatDay);
  const rows = lists.map((list, i): (string | number)[] => {
    const c = containers[i];
    return [
      c ? c.containerNumber : "No container yet",
      c?.sealNumber ?? "",
      c?.type ?? "",
      list.totals.colli,
      unique(list.rows.flatMap((r) => r.packages.split(","))).join(", "),
      unique(list.rows.map((r) => r.cargo)).join("; "),
      unique(list.rows.flatMap((r) => r.hsCode.split(","))).join(", "),
      unique(list.rows.flatMap((r) => r.marks.filter((m) => m.startsWith("DG") || m === "Temperature controlled"))).join("; "),
      list.totals.weightKg,
      list.totals.volumeCbm,
    ];
  });
  const houseRows = lists.flatMap((l) => l.rows);
  const lacking = (what: string, is: (r: LoadList["rows"][number]) => boolean) => lackedBy(what, houseRows.filter(is).map((r) => r.jobNumber));
  const total = (pick: (l: LoadList) => number, decimals: number) => sum(lists.map(pick), decimals);
  return {
    paper: {
      title: `Shipping instruction ${mj.mczNumber}`,
      facts: [
        ["Shipper", mj.shipper],
        ["Consignee", mj.consignee],
        ["Notify party", typed.notify.trim()],
        ["Booking number", mj.bookingNumber],
        ["Master B/L number", mj.masterBolNumber],
        ["B/L type", mj.masterBolType],
        ["Freight", typed.freight],
        ["Carrier", mj.shippingLine],
        ["Vessel / voyage", line(mj.vessel, mj.voyage)],
        ["Port of Loading", mj.pol],
        ["Port of Discharge", mj.pod],
        ["ETD", mj.estimatedDeparture ? formatDay(mj.estimatedDeparture) : ""],
      ],
      columns: [
        { label: "Container", width: 12 },
        { label: "Seal", width: 10 },
        { label: "Type", width: 7 },
        { label: "Colli", width: 6 },
        { label: "Packages", width: 9 },
        { label: "Description of goods", width: 22 },
        { label: "HS code", width: 10 },
        { label: "Dangerous / special", width: 10 },
        { label: "Gross weight (kg)", width: 8 },
        { label: "Volume (cbm)", width: 6 },
      ],
      rows,
      total: rows.length > 1 ? ["Total", "", "", total((l) => l.totals.colli, 0), "", "", "", "", total((l) => l.totals.weightKg, 1), total((l) => l.totals.volumeCbm, 3)] : null,
      madeOn: formatDay(madeOn),
    },
    missing: [
      ...(mj.bookingNumber.trim() ? [] : ["Booking number"]),
      ...(mj.shipper.trim() ? [] : ["Shipper"]),
      ...(mj.consignee.trim() ? [] : ["Consignee"]),
      ...(typed.notify.trim() ? [] : ["Notify party"]),
      ...(mj.masterBolType.trim() ? [] : ["B/L type"]),
      ...(typed.freight ? [] : ["Prepaid or collect"]),
      ...voyageMissing(mj),
      ...(mj.pol.trim() ? [] : ["Port of Loading"]),
      ...(mj.pod.trim() ? [] : ["Port of Discharge"]),
      ...containersLack(papers),
      ...containers.flatMap((c, i) => [...(c.sealNumber.trim() ? [] : [`Seal of ${containerName(c, i)}`]), ...(c.type.trim() ? [] : [`Type of ${containerName(c, i)}`])]),
      ...(houseRows.length > 0 ? [] : ["Cargo: no shipment in the box"]),
      ...lacking("Colli", (r) => !(r.colli > 0)),
      ...lacking("Packages", (r) => !r.packages),
      ...lacking("Weight", (r) => !(r.weightKg > 0)),
      ...lacking("Volume", (r) => !(r.volumeCbm > 0)),
      ...lacking("Cargo description", (r) => !r.cargo),
      ...lacking("HS code", (r) => !r.hsCode),
    ],
  };
}

export const VGM_METHODS = ["Method 1 (weighed)", "Method 2 (calculated)"];

export interface TypedForVgm {
  /** As typed, by the container (`vgmKey`); left out, the warehouse's own VGM stands. */
  kg: Readonly<Record<string, string>>;
  method: string;
  /** The person who answers for the weights to the carrier. */
  person: string;
}

/** A weight as a person types it: "24 350", "24350,5"; null for none, or one that is no weight. */
export function typedKg(text: string): number | null {
  const kg = Number(text.replace(/\s/g, "").replace(",", "."));
  return text.trim() && Number.isFinite(kg) && kg > 0 ? kg : null;
}

/** A container's VGM before anybody types one: what the warehouse sent, else the one typed in the container plan. */
export const usualVgm = (c: Pick<interfaces.MasterJobPaperContainer, "vgm" | "plannedVgmKg">): number | null => c.vgm?.kg ?? c.plannedVgmKg;

/** The VGM list: one row per container with its verified gross mass, as the warehouse sent it, planned or typed here. */
export function vgmListOf(papers: CarrierPapers, typed: TypedForVgm, madeOn: string, formatDay: FormatDay): MadePaper {
  const { masterJob: mj, containers } = papers;
  const cargo = manifestOf(papers, madeOn, formatDay);
  const weights = containers.map((c, i) => (typed.kg[vgmKey(c, i)] === undefined ? usualVgm(c) : typedKg(typed.kg[vgmKey(c, i)]!)));
  return {
    paper: {
      title: `VGM ${mj.mczNumber}`,
      facts: [
        ["Booking number", mj.bookingNumber],
        ["Carrier", mj.shippingLine],
        ["Vessel / voyage", line(mj.vessel, mj.voyage)],
        ["Port of Loading", mj.pol],
        ["VGM closing", at(mj.vgmClosing, mj.vgmClosingTime, formatDay)],
        ["Method", typed.method],
        ["Authorised person", typed.person.trim()],
      ],
      columns: [
        { label: "Container", width: 30 },
        { label: "Seal", width: 25 },
        { label: "Type", width: 20 },
        { label: "VGM (kg)", width: 25 },
      ],
      rows: containers.map((c, i) => [c.containerNumber, c.sealNumber, c.type, weights[i] ?? ""]),
      total: null,
      madeOn: formatDay(madeOn),
    },
    missing: [
      ...(mj.bookingNumber.trim() ? [] : ["Booking number"]),
      ...voyageMissing(mj),
      ...(containers.length > 0 ? [] : ["Containers"]),
      ...containers.flatMap((c, i) => {
        const [name, kg] = [containerName(c, i), weights[i] ?? null];
        const inside = cargo[i]?.totals.weightKg ?? 0;
        return [
          ...(c.containerNumber.trim() ? [] : [`Number of container ${i + 1}`]),
          ...(kg === null ? [`VGM of ${name}`] : []),
          ...(kg !== null && kg <= inside ? [`VGM of ${name}: ${kg} kg is not more than its cargo alone (${inside} kg)`] : []),
          // Also over a figure typed here, until it is what the warehouse weighs now.
          ...(kg !== null && c.vgm?.differs && kg !== c.vgm.nowKg ? [`VGM of ${name}: the warehouse weighs ${c.vgm.nowKg === null ? "another figure" : `${c.vgm.nowKg} kg`} now, since it was sent`] : []),
        ];
      }),
      ...(typed.method ? [] : ["Method"]),
      ...(typed.person.trim() ? [] : ["Authorised person"]),
    ],
  };
}

/** A cell as it is printed or pasted; a figure of nothing is left empty. No thousands are parted: a carrier could read "24,350" as 24 and a bit. */
export const paperCell = (cell: string | number): string => (typeof cell === "string" ? cell : cell > 0 ? String(cell) : "");

/** The paper as rows of cells for a spreadsheet. */
export function paperCells({ title, facts, columns, rows, total, madeOn }: CarrierPaper): string[][] {
  const cells = (row: (string | number)[]) => row.map((c) => (typeof c === "string" ? c : c > 0 ? csvNumber(c) : ""));
  return [[title], ...facts, ["Made on", madeOn], [], columns.map((c) => c.label), ...rows.map(cells), ...(total ? [cells(total)] : [])];
}

/** The paper as text for an e-mail or the carrier's website; what is empty is left out. */
export function paperText({ title, facts, columns, rows, total }: CarrierPaper): string {
  const labelled = (label: string, value: string) => (value.trim() ? [`${label}: ${value.trim()}`] : []);
  const row = (cells: (string | number)[]) => cells.flatMap((c, i) => labelled(columns[i]!.label, paperCell(c)));
  return [
    [title],
    facts.flatMap(([label, value]) => labelled(label, value)),
    ...rows.map(row),
    ...(total ? [["Total", ...row(total.map((c, i) => (i === 0 ? "" : c)))]] : []),
  ]
    .filter((block) => block.length > 0)
    .map((block) => block.join("\n"))
    .join("\n\n");
}

/** A manifest as text to paste, one container after another. */
export const manifestText = (lists: readonly LoadList[]): string =>
  lists
    .map((l) =>
      paperText({
        title: l.title,
        facts: l.facts.map(([label, value]) => [label, value === "—" ? "" : value]),
        columns: ["Shipment", "House B/L", "Shipper", "Consignee", "Colli", "Packages", "Weight (kg)", "Volume (cbm)", "Cargo", "HS code", "Freight", "Marks"].map((label) => ({ label, width: 1 })),
        rows: l.rows.map((r) => [r.jobNumber, r.houseBol, r.shipper, r.consignee, r.colli, r.packages, r.weightKg, r.volumeCbm, r.cargo, r.hsCode, r.freight, r.marks.join(", ")]),
        total: ["", "", "", "", l.totals.colli, "", l.totals.weightKg, l.totals.volumeCbm, "", "", "", ""],
        madeOn: l.madeOn,
      }),
    )
    .join("\n\n\n");
