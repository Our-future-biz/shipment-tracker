// The filings of a master job (Council Outlay 17, E1 and E3): the VGM, the SI, the AMS and the ISF, each sent once for
// everything in the box. What is due, whether it was marked as sent and whether that still holds. The windows are those
// of Shipments → Managers (lib/managersCockpit), so the two never disagree about what is urgent or missed. Pure.

import { businessDay, businessMinutes } from "../../../lib/businessDate";
import type { MasterJobFiling, MasterJobNextDeadline } from "../interfaces/interfaces";
import { sailingWeek } from "./coLoadingSailing";
import { dueState, filedBeforeDeparture, statusHas, stillBeforeDeparture, vgmNotOurs, type FilingKey, type OpsDay } from "./managersCockpit";
import { freightKindOf, type FreightKind } from "./trackingEvents";

export const FILING_NAMES: Record<FilingKey, string> = { vgmClosing: "VGM", siClosing: "SI", amsDeadline: "AMS", isfDeadline: "ISF" };
const FILINGS = Object.keys(FILING_NAMES) as FilingKey[];
export const isFilingKey = (key: string): key is FilingKey => Object.hasOwn(FILING_NAMES, key);

/** By air and by road nothing of the kind is filed; a train takes a shipping instruction alone, as the checklist has it. */
const FILED_BY: Record<FreightKind, readonly FilingKey[]> = { sea: FILINGS, rail: ["siClosing"], air: [], road: [] };

/** Why a filing is none of this master job's: nothing of the kind is sent the way it goes; null when it is. */
export function notFiledRefusal(mczNumber: string, filing: FilingKey, mj: Pick<FilingMasterJob, "freightMode" | "tradeDirection">): string | null {
  const kind = freightKindOf({ ...mj, department: "" });
  return FILED_BY[kind].includes(filing) ? null : `${mczNumber} goes by ${kind}, and no ${FILING_NAMES[filing]} is sent to the carrier there`;
}

/** A shipment in the box. */
export interface FilingHouse {
  id: string;
  jobNumber: string;
  tradeDirection: string;
  freightMode: string;
  department: string;
  vgm: string;
  ams: string;
  isf: string;
  warehouseReceivedDate: string | null;
}

/** The master job, with its mode and direction as it goes by them (its shipments' while it has none). */
export interface FilingMasterJob {
  freightMode: string;
  tradeDirection: string;
  vessel: string;
  voyage: string;
  estimatedDeparture: string | null;
  actualDeparture: string | null;
  actualArrival: string | null;
  closingDate: string | null;
  closingTime: string;
  vgmClosing: string | null;
  vgmClosingTime: string;
  siClosing: string | null;
  siClosingTime: string;
  amsDeadline: string | null;
  amsDeadlineTime: string;
  isfDeadline: string | null;
  isfDeadlineTime: string;
}

export interface SentFiling {
  id: string;
  filing: FilingKey;
  dueDate: string | null;
  dueTime: string;
  vessel: string;
  voyage: string;
  shipmentIds: readonly string[];
  sentByName: string;
  createdAt: Date;
}

type Ship = Pick<SentFiling, "vessel" | "voyage">;
const plain = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
const another = (sent: string, now: string) => !!plain(sent) && !!plain(now) && plain(sent) !== plain(now);
/** Sent for another vessel or voyage than the box goes with now. One not named, then or now, or only by its week, says nothing. */
export const otherShip = (sent: Ship, now: Ship): boolean =>
  sailingWeek(sent.vessel) === null && sailingWeek(now.vessel) === null && (another(sent.vessel, now.vessel) || another(sent.voyage, now.voyage));

/** The filings that were sent with this shipment in the box, on the vessel it goes with now. */
export const filedFor = (shipmentId: string, sent: readonly (Pick<SentFiling, "filing" | "shipmentIds"> & Ship)[], now: Ship): FilingKey[] =>
  sent.filter((f) => f.shipmentIds.includes(shipmentId) && !otherShip(f, now)).map((f) => f.filing);

const TASKS: Partial<Record<FilingKey, string>> = { vgmClosing: "exp_vgm_filed", siClosing: "exp_si_filed", amsDeadline: "exp_ams_filed" };

/** The checklist task of an export this filing does; null for a shipment that has none, or whose own statuses say it is not ours or not needed. */
export function taskOfFiling(filing: FilingKey, house: Pick<FilingHouse, "tradeDirection" | "freightMode" | "department" | "vgm" | "ams">): string | null {
  if (house.tradeDirection.trim().toLowerCase() !== "export" || !FILED_BY[freightKindOf(house)].includes(filing)) return null;
  if (filing === "vgmClosing" && vgmNotOurs(house.vgm) && !statusHas(house.vgm, "confirmed")) return null;
  if (filing === "amsDeadline" && !statusHas(house.ams, "pending") && !statusHas(house.ams, "confirmed")) return null;
  return TASKS[filing] ?? null;
}

/** Whether every shipment's own status says there is nothing to file; a shipment that says nothing leaves it open. */
function notNeeded(filing: FilingKey, houses: readonly FilingHouse[]): boolean {
  if (houses.length === 0 || filing === "siClosing") return false;
  if (filing === "vgmClosing") return houses.every((h) => vgmNotOurs(h.vgm));
  const status = (h: FilingHouse) => (filing === "amsDeadline" ? h.ams : h.isf);
  return houses.every((h) => status(h).trim() && !statusHas(status(h), "pending"));
}

/** When it is due: the deadline on the master job; an AMS or ISF that waits with none, the same days before the ETD as on a shipment. */
function dueOf(filing: FilingKey, mj: FilingMasterJob, houses: readonly FilingHouse[], holidays: readonly string[]): { date: string; time: string; workedOut: boolean } | null {
  const date = mj[filing];
  if (date) return { date, time: mj[`${filing}Time`], workedOut: false };
  if (filing === "vgmClosing" || filing === "siClosing") return null;
  if (!houses.some((h) => statusHas(filing === "amsDeadline" ? h.ams : h.isf, "pending"))) return null;
  const before = filedBeforeDeparture(mj, holidays);
  return before ? { date: before, time: "", workedOut: true } : null;
}

const listed = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

/** Why one marked as sent has to be sent again; "" while it holds. `nameOf`: the number of a shipment no longer in the box, "" when not known. */
function staleWords(sent: SentFiling, mj: FilingMasterJob, houses: readonly FilingHouse[], nameOf: (id: string) => string): string {
  if (otherShip(sent, mj)) return `Sent for ${[sent.vessel, sent.voyage].filter(Boolean).join(" ")}, it now goes with ${[mj.vessel, mj.voyage].filter(Boolean).join(" ")}`;
  const added = houses.filter((h) => !sent.shipmentIds.includes(h.id)).map((h) => h.jobNumber);
  const gone = sent.shipmentIds.filter((id) => !houses.some((h) => h.id === id));
  const known = gone.map(nameOf).filter(Boolean);
  const goneWords = known.length === gone.length ? listed(known) : `${gone.length} ${gone.length === 1 ? "shipment" : "shipments"}`;
  return [added.length > 0 && `${listed(added)} came into the box after it was sent`, gone.length > 0 && `${goneWords} ${gone.length === 1 ? "is" : "are"} no longer in the box it was sent for`].filter(Boolean).join("; ");
}

/** Whether a filing is marked as sent and holds for the box as it is: what masterJobFilings shows as "sent", not "again". */
export function stillSent(filing: FilingKey, mj: FilingMasterJob, houses: readonly FilingHouse[], sent: readonly SentFiling[]): boolean {
  const mark = sent.find((f) => f.filing === filing);
  return !!mark && (!!(mj.actualDeparture || mj.actualArrival) || staleWords(mark, mj, houses, () => "") === "");
}

const minutesOf = (time: string): number | null => (/^\d{2}:\d{2}$/.test(time) ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null);
function sentLate({ createdAt, dueDate, dueTime }: SentFiling): boolean {
  if (!dueDate) return false;
  const day = businessDay(createdAt);
  const until = minutesOf(dueTime);
  return day > dueDate || (day === dueDate && until !== null && businessMinutes(createdAt) > until);
}

/**
 * The filings of a master job, each with its deadline and whether it was sent. `houses`: the shipments in its box. An
 * export has the VGM and the SI always; anything else shows once it has a deadline, a shipment waits for it or it was
 * sent. One that has left has nothing more to send, so what was sent stands.
 */
export function masterJobFilings(mj: FilingMasterJob, houses: readonly FilingHouse[], sent: readonly SentFiling[], day: OpsDay, nameOf: (id: string) => string = () => ""): MasterJobFiling[] {
  const isExport = mj.tradeDirection.trim().toLowerCase() === "export";
  const left = !!(mj.actualDeparture || mj.actualArrival);
  return FILED_BY[freightKindOf(mj)].flatMap((filing): MasterJobFiling[] => {
    const mark = sent.find((f) => f.filing === filing);
    const due = dueOf(filing, mj, houses, day.holidays);
    if (!mark && !due && !(isExport && (filing === "vgmClosing" || filing === "siClosing"))) return [];
    const stale = mark && !left ? staleWords(mark, mj, houses, nameOf) : "";
    const at = due && dueState(due, day);
    const until = at && minutesOf(at.time);
    return [
      {
        filing,
        name: FILING_NAMES[filing],
        date: at?.date ?? null,
        time: at?.time ?? "",
        workedOut: due?.workedOut ?? false,
        days: at?.days ?? null,
        due: at?.state ?? null,
        minutesLeft: at?.days === 0 && at.state !== "missed" && typeof until === "number" ? until - day.minutes : null,
        state: mark ? (stale ? "again" : "sent") : left ? "left" : notNeeded(filing, houses) ? "not_needed" : "open",
        why: stale,
        sent: mark ? { id: mark.id, byName: mark.sentByName, at: mark.createdAt.toISOString(), late: sentLate(mark), shipments: mark.shipmentIds.length } : null,
      },
    ];
  });
}

/**
 * The deadline that comes next, or the one that passed with its filing not sent: what is left to send, and the Closing
 * while cargo is still to come. A Closing that passed is not told: whether the cargo made it is on each shipment. Null
 * once it has left, and once "ETD passed, no ATD" speaks instead.
 */
export function nextDeadline(mj: FilingMasterJob, houses: readonly FilingHouse[], sent: readonly SentFiling[], day: OpsDay): MasterJobNextDeadline | null {
  if (mj.actualDeparture || mj.actualArrival) return null;
  const all: MasterJobNextDeadline[] = masterJobFilings(mj, houses, sent, day).flatMap((f) =>
    f.date && f.due && f.days !== null && (f.state === "open" || f.state === "again") ? [{ key: f.filing, date: f.date, time: f.time, days: f.days, state: f.due }] : [],
  );
  if (mj.closingDate && !(houses.length > 0 && houses.every((h) => h.warehouseReceivedDate))) {
    const closing = dueState({ date: mj.closingDate, time: mj.closingTime }, day);
    if (closing.state !== "missed") all.push({ key: "closingDate", ...closing });
  }
  const asJob = { ...mj, department: "" };
  const at = (d: MasterJobNextDeadline) => `${d.date} ${d.time || "24:00"}`;
  const [first] = all.filter((d) => d.state !== "missed" || stillBeforeDeparture(asJob, d.date, day.today)).sort((a, b) => at(a).localeCompare(at(b)));
  return first ?? null;
}
