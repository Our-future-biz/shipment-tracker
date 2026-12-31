import type { interfaces } from "@/lib/api/client";
import { COLUMNS } from "@/lib/columnConfig";
import { lineInUnit, NOT_STACKABLE, STACKABLE } from "@/lib/cargo";
import { businessDateTime, formatDate } from "@/lib/date";
import { loadTypeLabel } from "@/lib/enums";
import { isPersonField } from "@/lib/personFields";
import { statusLabel } from "@/lib/shipmentStatus";
import { nameOf, NO_NAMES, personShown, type PeopleNames } from "@/lib/personNames";
import { taskLabel } from "../_components/taskDefinitions";
import { modeLabel, type JobMode } from "../freightModeFields";

// The History tab's rows (Council Outlay 11, step 6): a job's shipment_audit entries as a manager
// reads them - which field, what it was and what it became, who changed it and when, on Prague's
// clock. Pure, so it is unit-tested.

type Entry = interfaces.ShipmentHistoryEntry;

// A job field's name as the lists show it, by the key the history keeps (the API field): a column's
// title under its API field and its own key; a date's time under its time field.
const FIELD_TITLES: ReadonlyMap<string, string> = (() => {
  const titles = new Map<string, string>();
  for (const col of COLUMNS) {
    if (col.timeField) titles.set(col.timeField, `${col.title} (time)`);
    if (col.apiField) titles.set(col.apiField, col.title);
    titles.set(col.key, col.title);
  }
  // Kept on the job but in no column: what Document Reading read off its House B/L.
  titles.set("houseBlFigures", "House B/L figures");
  return titles;
})();

// The job's lists of detail rows, which the history keeps under the list's key (the API's
// lib/detailRowsAudit) and no column names (User Council x5: "cargoItems", "containers").
const LIST_TITLES: Readonly<Record<string, string>> = {
  containers: "Containers",
  cargoItems: "Cargo lines",
  cargoDimensions: "Cargo dimensions",
  commercialInvoices: "Commercial invoices",
};

/** A key nothing names, in words: "pickupSiteNote" → "Pickup site note"; a key of another form as it is. */
const keyInWords = (field: string): string =>
  /^[a-z][a-zA-Z0-9]*$/.test(field)
    ? field
        .replace(/([A-Z])/g, (c) => ` ${c.toLowerCase()}`)
        .replace(/^./, (c) => c.toUpperCase())
    : field;

/** The start of the key a tick taken back, or set by the app, is kept under; the task's key follows. */
const TASK_FIELD = "task:";

/** A tick taken back or set, by its task's name: the server's label says which, and knows the task by its key only. "" for any other entry. */
const tickLabel = ({ field, label }: Pick<Entry, "field" | "label">, job?: JobMode): string => {
  const task = field.startsWith(TASK_FIELD) ? taskLabel(field.slice(TASK_FIELD.length), job) : null;
  return task ? `${label?.startsWith("Task ticked") ? "Task ticked" : "Task tick taken back"}: ${task}` : "";
};

/**
 * What changed, in words: the server's own label (a claim, a hand-over…), else the list's or the column's title, else
 * the key in words. The lists come first: "cargoDimensions" is also the field behind the column "Dimensions". A field
 * the job page names by the job's freight mode (`job`) is named so here too: an air job's vessel is its Flight.
 */
export const historyLabel = (entry: Pick<Entry, "field" | "label">, job?: JobMode): string =>
  tickLabel(entry, job) || entry.label?.trim() || LIST_TITLES[entry.field] || modeLabel(entry.field, FIELD_TITLES.get(entry.field) ?? "", job) || keyInWords(entry.field);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An entry that only says a record's id changed ("customerId — → 5519…"): the job's link to a Customer
 * Database company, contact or site, whose name has an entry of its own in the same save. Left out (x5).
 */
export const idOnly = (entry: Pick<Entry, "field" | "oldValue" | "newValue">): boolean =>
  /Id$/.test(entry.field) && [entry.oldValue, entry.newValue].every((v) => !(v ?? "").trim() || UUID.test((v ?? "").trim()));

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A day and an hour of the wall clock, as Customs Deadline is kept. */
const DAY_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

type Item = Record<string, unknown>;

/**
 * A figure with more decimals than anyone types - a weight a piece worked out by dividing, 745.454545455 -
 * to three at most, trailing zeros dropped (745.455); any other value as it is (x5).
 */
const DECIMALS = /^-?\d+\.\d{4,}$/;
export const figure = (v: string): string => (DECIMALS.test(v) ? String(Number(Number(v).toFixed(3))) : v);

/**
 * The weights and volumes the app works out (a weight a piece divided from a line's total, the job's
 * totals from its lines): only these are rounded. An HS code "8708.9997", a 4-decimal rate or any
 * typed text reads as it was saved (mock council S7-2).
 */
const FIGURE_FIELDS: ReadonlySet<string> = new Set([
  "weightPerPcKg",
  "weightPerPkg",
  "volumePerPcM3",
  "volumePerPkg",
  "grossWeight",
  "volume",
  "weightKg",
  "volumeCbm",
  "totalVolumeCbm",
]);

const text = (v: unknown): string => (v === null || v === undefined || typeof v === "object" ? "" : String(v).trim());
/** A computed weight or volume of a line, rounded as figure() does. */
const num = (v: unknown): string => figure(text(v));
const join = (parts: readonly string[]): string => parts.filter(Boolean).join(", ");

/** Whether a line may be stacked, in words; also as it was kept before the two texts ("no"). "" when it doesn't say. */
const stackability = (v: unknown): string => {
  if (v === NOT_STACKABLE || v === "no" || v === false) return "not stackable";
  return v === STACKABLE || v === "yes" || v === true ? "stackable" : "";
};

/**
 * A Cargo Details dimension line: "1 × 120×80×100 cm, 300 kg/pc, Pallets, not stackable, ADR UN1203 cl. 3 PG II LQ".
 * Its sizes are kept in cm whatever they were typed in, and read in the unit typed, as the tab shows them (SHP-0752).
 */
function dimensionLine(d: Item): string {
  const unit = text(d.dimensionUnit) === "in" ? "in" : "cm";
  const shown = lineInUnit({ lengthCm: text(d.lengthCm), widthCm: text(d.widthCm), heightCm: text(d.heightCm), dimensionUnit: unit });
  const sizes = [shown.lengthCm, shown.widthCm, shown.heightCm];
  const size = sizes.some(Boolean) ? `${sizes.map((s) => s || "?").join("×")} ${unit}` : "";
  const pieces = text(d.pieces);
  const weight = num(d.weightPerPcKg) || num(d.weightPerPkg);
  const volume = num(d.volumePerPcM3) || num(d.volumePerPkg);
  const adr = [
    text(d.adrUn) && `UN${text(d.adrUn)}`,
    text(d.adrClass) && `cl. ${text(d.adrClass)}`,
    text(d.adrPackingGroup) && `PG ${text(d.adrPackingGroup)}`,
    d.adrLimitedQuantity === true && "LQ",
  ].filter(Boolean);
  return join([
    size ? [pieces && `${pieces} ×`, size].filter(Boolean).join(" ") : pieces && `${pieces} colli`,
    weight && `${weight} kg/pc`,
    volume && `${volume} m³/pc`,
    text(d.packageType),
    text(d.palletType) && `pallet type ${text(d.palletType)}`,
    stackability(d.stackable),
    adr.length ? `ADR ${adr.join(" ")}` : "",
  ]);
}

/** A container: "GCXU2218720 20' DC, seal LKAB74987, Cartons, 7.74 m³". */
const containerLine = (c: Item): string =>
  join([
    [text(c.containerNumber), text(c.type)].filter(Boolean).join(" "),
    text(c.sealNumber) && `seal ${text(c.sealNumber)}`,
    [text(c.packages), text(c.packageType)].filter(Boolean).join(" "),
    num(c.grossWeight) && `${num(c.grossWeight)} kg`,
    num(c.volume) && `${num(c.volume)} m³`,
  ]);

/** A cargo line: "10 Pallet(s) AUTOMOTIVE PARTS, HS 870899, 1442 kg, value 5000 EUR". */
const cargoLine = (c: Item): string =>
  join([
    [text(c.pieces), text(c.packageType), text(c.cargoDescription)].filter(Boolean).join(" "),
    text(c.hsCode) && `HS ${text(c.hsCode)}`,
    num(c.grossWeight) && `${num(c.grossWeight)} kg`,
    text(c.commercialInvoiceValue) && `value ${[text(c.commercialInvoiceValue), text(c.currency)].filter(Boolean).join(" ")}`,
  ]);

/** A commercial invoice: "INV-1, 100 USD". */
const invoiceLine = (i: Item): string => join([text(i.invoiceNumber), text(i.value) && [text(i.value), text(i.currency)].filter(Boolean).join(" ")]);

/** A measured total (remeasurement): "1 colli, 500 kg, 6.292 m³". */
const totalsLine = (t: Item): string =>
  join([
    text(t.colli) && `${text(t.colli)} colli`,
    num(t.weightKg) && `${num(t.weightKg)} kg`,
    num(t.volumeCbm) && `${num(t.volumeCbm)} m³`,
  ]);

/** Anything else kept as a record: its filled plain values, ids left out. */
const otherLine = (o: Item): string =>
  join(
    Object.entries(o)
      .filter(([k]) => !/(^id|Id)$/.test(k))
      .map(([k, v]) => {
        const shown = FIGURE_FIELDS.has(k) ? num(v) : text(v);
        return shown ? `${k}: ${shown}` : "";
      }),
  );

function itemLine(o: Item): string {
  if ("lengthCm" in o || "weightPerPcKg" in o) return dimensionLine(o);
  if ("containerNumber" in o || "teu" in o) return containerLine(o);
  if ("cargoDescription" in o || "hsCode" in o) return cargoLine(o);
  if ("invoiceNumber" in o && "value" in o) return invoiceLine(o);
  if ("colli" in o || "weightKg" in o || "volumeCbm" in o) return totalsLine(o);
  return otherLine(o);
}

const isItem = (v: unknown): v is Item => typeof v === "object" && v !== null && !Array.isArray(v);

/** What the history kept as JSON; undefined when it is no JSON (or was cut and no longer reads). */
function parsedRecord(v: string): unknown {
  if (!/^[[{]/.test(v)) return undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}

/** A list's rows, a line each; `note`: a word more on a row, by its place. */
function listText(rows: readonly unknown[], note: (i: number) => string = () => ""): string {
  const lines = rows.map((row, i) => ((isItem(row) ? itemLine(row) : text(row)) || "an empty line") + note(i));
  return lines.length > 1 ? lines.map((l, i) => `${i + 1}. ${l}`).join("\n") : (lines[0] ?? "none");
}

/**
 * What the cell shows of a list: the lines `other` (the other side of the change) does not have, by their numbers - the
 * cell has room for two, and the changed line of twelve was not among them (SH31-1375). Any other text, or a list with
 * nothing of its own, as it is.
 */
export function changedLines(value: string, other: string): string {
  const lines = value.split("\n");
  if (lines.length < 2 || !lines.every((l, i) => l.startsWith(`${i + 1}. `))) return value;
  const others = new Set(other.split("\n"));
  return lines.filter((l) => !others.has(l)).join("\n") || value;
}

/** A list or record the history kept as JSON, a line per row; null when it is not one. */
function recordValue(v: string): string | null {
  const parsed = parsedRecord(v);
  if (Array.isArray(parsed)) return listText(parsed);
  return isItem(parsed) ? itemLine(parsed) || "none" : null;
}

/**
 * What a list became when its rows read the same as before: which of them went to another container, the one part of
 * a line its text has no name for. Null when none did.
 */
function movedRows(before: string | null | undefined, after: string | null | undefined): string | null {
  const [was, now] = [before, after].map((v) => parsedRecord((v ?? "").trim()));
  if (!Array.isArray(was) || !Array.isArray(now) || was.length !== now.length) return null;
  const box = (row: unknown) => (isItem(row) ? text(row.containerId) : "");
  const moved = (i: number) => box(was[i]) !== box(now[i]);
  if (!now.some((_, i) => moved(i))) return null;
  return listText(now, (i) => (!moved(i) ? "" : box(now[i]) ? " (moved to another container)" : " (taken out of its container)"));
}

/** The fields a document's receipt is ticked by hand in, kept as "yes" or "no". */
const YES_NO_FIELDS: ReadonlySet<string> = new Set(["csRecvInvoice", "csRecvPacking"]);
const YES_NO: Readonly<Record<string, string>> = { yes: "Yes", no: "No" };

/**
 * A value as the row shows it: a day as DD.MM.YYYY, a moment on Prague's clock, a list (cargo lines,
 * containers…) a line per row, a computed weight or volume of `field` rounded, anything else as stored;
 * "" for none. The total weight, kept in tons, reads in kg as its label says. A Load Type reads as the job's
 * page names it (`job`): by air a Full Load is a Single Shipment.
 */
export function historyValue(value: string | null | undefined, field?: string, job?: JobMode): string {
  const v = (value ?? "").trim();
  if (field === "loadType") return loadTypeLabel(v, job?.freightMode);
  if (field === "totalWeightTons" && v && Number.isFinite(Number(v))) return String(Number((Number(v) * 1000).toFixed(3)));
  if (field && YES_NO_FIELDS.has(field)) return YES_NO[v] ?? v;
  if (DAY.test(v)) return formatDate(v);
  const dayTime = DAY_TIME.exec(v);
  if (dayTime) return `${formatDate(dayTime[1])} ${dayTime[2]}`;
  if (MOMENT.test(v)) return businessDateTime(v) || v;
  return recordValue(v) ?? (field && FIGURE_FIELDS.has(field) && DECIMALS.test(v) ? figure(v) : (value ?? ""));
}

/** Who made the change: their name with their e-mail beside it (once, for an account with no name: its e-mail stands in for it); the user id when the names could not be read. */
export function historyWho(entry: Pick<Entry, "userId" | "userName" | "userEmail">, namesKnown: boolean): { who: string; hint: string } {
  const name = entry.userName.trim();
  const email = entry.userEmail.trim();
  if (name || email) return { who: name || email, hint: name && name.toLowerCase() !== email.toLowerCase() ? email : "" };
  if (!namesKnown) return { who: entry.userId, hint: "The names could not be read just now" };
  return { who: "A user no longer known", hint: entry.userId };
}

// The server's key of a "Remeasurement: customer told" entry (shipments lib/remeasureNotice). Its value is the id of
// the "Operations informed" entry it answers, which no one reads.
const REMEASURE_CUSTOMER_TOLD = "remeasurementCustomerTold";

/**
 * What a "customer told" became: told, of the remeasurement informed at that time when its entry is among those read,
 * rather than the entry's bare id (SHP-1853).
 */
export function customerToldValue(informedId: string | null | undefined, madeAt: ReadonlyMap<string, string>): string {
  const at = madeAt.get((informedId ?? "").trim());
  const when = at ? businessDateTime(at) : "";
  return when ? `Told (remeasurement of ${when})` : "Told";
}

// The server's key of a hand-over's line (shipments lib/handOver): "<from> → <to>; Holiday Cover <from> → <to>: <reason>".
const HAND_OVER = "handOver";

/** A hand-over's line with its people by name, as "Who" has them; an e-mail no user has stays. The reason is left as it was typed. */
export function handOverValue(line: string, names: PeopleNames): string {
  const end = line.indexOf(": ");
  const people = end < 0 ? line : line.slice(0, end);
  return people.replace(/[^\s;→]+@[^\s;→]+/g, (email) => nameOf(email, names)) + line.slice(people.length);
}

export interface HistoryRow {
  id: string;
  label: string;
  from: string;
  to: string;
  /** A value was too long and is cut. */
  cut: boolean;
  who: string;
  whoHint: string;
  /** "05.03.2026 14:05", Prague time. */
  when: string;
}

/**
 * Saves of one field by one person this close together are one change: the job page saves a field as
 * it is typed, so one dimensions line typed box by box made a row per box (User Council x5, E16).
 */
export const ONE_EDIT_MS = 5 * 60 * 1000;

// What is typed box by box, whose saves merge: a free-text or number column, and the job's lists of
// detail rows. A dropdown, a tick, a status, a date, a person or a money field keeps a row per save, so a job
// set to Cancelled and back within minutes says so (mock council S7-3). So does a reason: it is saved by a button, and
// each one is a statement of its own (SHP-3247). And a Sales Reference: joined, the number of the quote before its revision
// was gone from the list (SH31-0839).
const MONEY_FIELDS: ReadonlySet<string> = new Set(["commercialInvoiceValue", "buying", "selling"]);
// The master job is no typed field either: one it was on for minutes may have changed its vessel and days (MJ31-1152).
const REFERENCE_FIELDS: ReadonlySet<string> = new Set(["salesNumber", "masterJob"]);
const TYPED_FIELDS: ReadonlySet<string> = (() => {
  const typed = new Set<string>(Object.keys(LIST_TITLES));
  for (const col of COLUMNS) {
    if (col.type !== "text" || MONEY_FIELDS.has(col.key) || REFERENCE_FIELDS.has(col.key) || YES_NO_FIELDS.has(col.key) || /reason$/i.test(col.key)) continue;
    typed.add(col.key);
    if (col.apiField) typed.add(col.apiField);
  }
  return typed;
})();

/** Whether saves of this field, close together, are one change: a typed field's (TYPED_FIELDS). */
export const mergesSaves = (field: string): boolean => TYPED_FIELDS.has(field);

/** A run of saves of one field, newest first, as one row - or two when it ends where it began (historyRows). */
function mergedRun(run: readonly HistoryRow[]): HistoryRow[] {
  const newest = run[0];
  if (!newest) return [];
  const merged = { ...newest, from: run.at(-1)!.from, cut: run.some((r) => r.cut) };
  return run.length > 1 && merged.from === merged.to ? [newest, ...mergedRun(run.slice(1))] : [merged];
}

/**
 * The rows of the pages read so far, newest first, each page's entries with what it says of the names.
 * An id-only entry is left out; a run of saves of the same field by the same person, each within
 * ONE_EDIT_MS of the next, is one row: what it was before the first, what it became after the last. A run that
 * ends where it began (typed and taken out again) keeps its last save as a row of its own, so what was there shows.
 * `job` names its fields by its freight mode (historyLabel); `names` are the company's users by e-mail: a person field and a hand-over
 * read by name.
 */
export function historyRows(
  pages: readonly Pick<interfaces.ShipmentHistoryPage, "entries" | "namesKnown">[],
  job?: JobMode,
  names: PeopleNames = NO_NAMES,
): HistoryRow[] {
  const rows: HistoryRow[] = [];
  // When each entry was made, by its id: a "customer told" names the remeasurement it answers by that entry's id.
  const madeAt = new Map(pages.flatMap((page) => page.entries.map((e) => [e.id, e.changedAt] as const)));
  // The entry before this one, and the saves gathered so far for one row, newest first.
  let newer: Entry | null = null;
  let run: HistoryRow[] = [];
  const closeRun = () => rows.push(...mergedRun(run));
  for (const page of pages) {
    for (const e of page.entries) {
      if (idOnly(e)) continue;
      const { who, hint } = historyWho(e, page.namesKnown);
      // A status without its direction, as the app shows it - but a change of the direction alone would read as none.
      const plainStatus = e.field === "status" && statusLabel(e.oldValue) !== statusLabel(e.newValue);
      const shown = (value: string | null | undefined) =>
        isPersonField(e.field) ? personShown(value, names).text : historyValue(plainStatus ? statusLabel(value) : value, e.field, job);
      const from = shown(e.oldValue);
      const to = shown(e.newValue);
      const became = () => {
        if (e.field === REMEASURE_CUSTOMER_TOLD) return customerToldValue(e.newValue, madeAt);
        if (e.field === HAND_OVER) return handOverValue(to, names);
        return (from === to && movedRows(e.oldValue, e.newValue)) || to;
      };
      const row: HistoryRow = {
        id: e.id,
        label: historyLabel(e, job),
        from,
        to: became(),
        cut: e.cut,
        who,
        whoHint: hint,
        when: businessDateTime(e.changedAt),
      };
      // Newest first, so `e` is the older one: the same field by the same person just before the row above joins it.
      // Only typed fields merge: an entry the server labels is an event of its own (a claim, a struck tracking
      // event, a task tick, a nudge…) and keeps its row.
      if (
        newer &&
        mergesSaves(e.field) &&
        !e.label?.trim() &&
        !newer.label?.trim() &&
        newer.field === e.field &&
        newer.userId === e.userId &&
        Date.parse(newer.changedAt) - Date.parse(e.changedAt) <= ONE_EDIT_MS
      ) {
        run.push(row);
        newer = e;
        continue;
      }
      closeRun();
      run = [row];
      newer = e;
    }
  }
  closeRun();
  return rows;
}
