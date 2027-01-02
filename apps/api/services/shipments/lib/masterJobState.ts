// Where a master job stands and what on it needs a look (Council Outlay 17, step 3: S1, S2, D7, D10). Worked out from its
// own dates and its shipments each time it is read: nothing is stored, and nobody sets it by hand. Its limits and its
// words are those of Shipments → Managers (lib/cockpitThresholds, lib/managersCockpitExtra), so the two never disagree.

import { addDays } from "../../../lib/businessDate";
import type { MasterJobMark, MasterJobState } from "../interfaces/interfaces";
import { ETA_PASSED_AFTER_DAYS, ETD_PASSED_AFTER_DAYS, PAPERWORK_ATTENTION_DAYS, PAPERWORK_URGENT_DAYS } from "./cockpitThresholds";
import { isCancelledStatus } from "./fieldDefaults";
import { PAPERWORK_WAITING, arrivingIn, originalBlSignals, paperworkSignals, shownCustomsStatus, type DocumentFact } from "./managersCockpitExtra";
import { isInvoicedStatus } from "./shipmentEditRule";
import { freightKindOf, isTruckingJob } from "./trackingEvents";

/** What is read of a shipment on a master job. */
export interface StateHouse {
  id: string;
  status: string;
  invoicingStatus: string;
  tradeDirection: string;
  freightMode: string;
  department: string;
  estimatedArrival: string | null;
  actualArrival: string | null;
  actualDeliveryDate: string | null;
  warehouseReceivedDate: string | null;
  mrn: string;
  customsDeadline: string;
  customsProcedure: string;
}

/** What is read of the master job itself, its mode and direction as it goes by them (its shipments' while it has none). */
export interface StateMasterJob {
  freightMode: string;
  tradeDirection: string;
  estimatedDeparture: string | null;
  actualDeparture: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
  masterBolNumber: string;
  masterBolType: string;
  originalsReceivedDate: string | null;
  telexReleaseReceivedDate: string | null;
  personInCharge: string;
}

const same = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.toLowerCase();
const going = (houses: readonly StateHouse[]) => houses.filter((h) => !isCancelledStatus(h.status));

/**
 * The stage its dates and its shipments put it at, the furthest first: Done once every shipment that is not cancelled is invoiced,
 * Delivered as soon as one is delivered (with how many are), In warehouse as soon as one is received, then its own ATA
 * and ATD. `houses`: without those left behind (Short-shipped), which did not go with it. An export is received into the warehouse before it sails, so there that says nothing. A master job with no
 * shipments, or with cancelled ones only, goes by its dates alone and is never Done: its booking still runs.
 */
export function masterJobState(mj: Pick<StateMasterJob, "tradeDirection" | "actualDeparture" | "actualArrival">, houses: readonly StateHouse[]): MasterJobState {
  const live = going(houses);
  const of = live.length;
  if (live.length > 0 && live.every((h) => isInvoicedStatus(h.invoicingStatus))) return { stage: "done", reached: 0, of };
  const delivered = live.filter((h) => h.actualDeliveryDate).length;
  if (delivered > 0) return { stage: "delivered", reached: delivered, of };
  const received = same(mj.tradeDirection, "export") ? 0 : live.filter((h) => h.warehouseReceivedDate).length;
  if (received > 0) return { stage: "in_warehouse", reached: received, of };
  return { stage: mj.actualArrival ? "arrived" : mj.actualDeparture ? "sailed" : "booked", reached: 0, of };
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** "27.12."; of another year than this one with the year, so a day long ago, or a mistyped year, does not read as a recent one. */
const shortDay = (day: string, today: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4) === today.slice(0, 4) ? "" : day.slice(0, 4)}`;
const inDays = (n: number) => (n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);
const etaWords = (eta: string, today: string) => (eta < today ? `ETA ${shortDay(eta, today)} passed` : `ETA ${inDays(daysBetween(today, eta))}`);

/** The shipments whose customs papers are asked about now, by the Managers' rule: their files are read, nobody else's. */
export const housesAwaitingPapers = (houses: readonly StateHouse[], today: string, holidays: readonly string[]): StateHouse[] =>
  going(houses).filter((h) => !isInvoicedStatus(h.invoicingStatus) && paperworkSignals(h, PAPERWORK_WAITING, today, holidays).length > 0);

/** What its marks need besides itself and its shipments. */
export interface MarkFacts {
  /** The numbers of its containers, "" for one without a number (lib/masterJobSync: a Full Load's are its shipments', with a "" for each shipment that has none). */
  containerNumbers: readonly string[];
  /** The files of the shipments housesAwaitingPapers named, by shipment. */
  documentsOf: ReadonlyMap<string, readonly Pick<DocumentFact, "documentType" | "customsStatus">[]>;
  today: string;
  holidays: readonly string[];
}

/**
 * The marks of a master job (D10): a late ETD or ETA with no actual date; an import arriving with its Master B/L or a
 * container number missing; shipments waiting for customs papers; an original B/L not in hand; only cancelled shipments
 * linked; nobody in Handled By.
 * None once it is Done.
 */
export function masterJobMarks(mj: StateMasterJob, houses: readonly StateHouse[], facts: MarkFacts): MasterJobMark[] {
  const state = masterJobState(mj, houses);
  if (state.stage === "done") return [];
  const { today, holidays } = facts;
  const kind = freightKindOf(mj);
  const isImport = same(mj.tradeDirection, "import");
  const isExport = same(mj.tradeDirection, "export");
  // One delivered shipment says the box is here, whatever date nobody typed.
  const landed = state.stage === "delivered" || state.stage === "in_warehouse";
  const out: MasterJobMark[] = [];

  // Trucking within the country has no ATD or ATA to ask for (lib/trackingAttention).
  if (!isTruckingJob(mj)) {
    const late = (day: string | null, after: number): day is string => !!day && day <= addDays(today, -after);
    if (!mj.actualArrival && !landed && late(mj.estimatedArrival, ETA_PASSED_AFTER_DAYS[kind])) {
      out.push({ key: "eta_passed", tone: "red", text: `ETA ${shortDay(mj.estimatedArrival, today)} passed, no ATA`, tab: "mbl" });
    }
    if (!mj.actualDeparture && (isExport || (!mj.actualArrival && !landed)) && late(mj.estimatedDeparture, ETD_PASSED_AFTER_DAYS[kind])) {
      out.push({ key: "etd_passed", tone: "red", text: `ETD ${shortDay(mj.estimatedDeparture, today)} passed, no ATD`, tab: "mbl" });
    }
  }

  const ahead = isImport && !landed ? arrivingIn({ ...mj, actualDeliveryDate: null }, today, holidays) : null;
  if (ahead !== null && kind !== "road" && ahead <= PAPERWORK_ATTENTION_DAYS[kind]) {
    const tone = ahead <= PAPERWORK_URGENT_DAYS ? "red" : "amber";
    const eta = etaWords(mj.estimatedArrival!, today);
    if (!mj.masterBolNumber.trim()) out.push({ key: "no_master_bol", tone, text: `${eta} · no ${kind === "air" ? "MAWB" : "Master B/L"} number`, tab: "mbl" });
    // Break bulk and air cargo travel in no container.
    if (kind !== "air" && !same(mj.freightMode, "sea break bulk") && !(facts.containerNumbers.length > 0 && facts.containerNumbers.every((n) => n.trim()))) {
      out.push({ key: "no_container", tone, text: `${eta} · no container number`, tab: "containers" });
    }
  }

  const asked = housesAwaitingPapers(houses, today, holidays).flatMap((h) => {
    const signals = paperworkSignals(h, shownCustomsStatus("", facts.documentsOf.get(h.id) ?? []), today, holidays);
    return signals.length ? [{ house: h, urgent: signals.some((s) => s.urgent) }] : [];
  });
  if (asked.length > 0) {
    // Its own dates, or - while it has none - those of the shipment that waits.
    const ata = mj.actualArrival ?? asked.find((a) => a.house.actualArrival)?.house.actualArrival;
    const eta = mj.estimatedArrival ?? asked.find((a) => a.house.estimatedArrival)?.house.estimatedArrival;
    const when = ata ? `Arrived ${shortDay(ata, today)}` : eta ? etaWords(eta, today) : "";
    out.push({ key: "papers", tone: asked.some((a) => a.urgent) ? "red" : "amber", text: [when, `${asked.length} of ${state.of} without customs paperwork`].filter(Boolean).join(" · "), tab: "shipments" });
  }

  if (!landed && originalBlSignals({ ...mj, actualDeliveryDate: null, masterJobId: null }, today, holidays).length > 0) {
    out.push({ key: "original", tone: "red", text: `${etaWords(mj.estimatedArrival!, today)} · original B/L not in hand`, tab: "mbl" });
  }

  if (houses.length > 0 && state.of === 0) out.push({ key: "only_cancelled", tone: "amber", text: "Only cancelled shipments linked", tab: "shipments" });

  if (!mj.personInCharge.trim()) out.push({ key: "nobody", tone: "red", text: "Nobody in Handled By", tab: "mbl" });
  return out;
}
