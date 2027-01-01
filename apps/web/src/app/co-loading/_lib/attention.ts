// What needs a look on a Co-Loading sailing or service (Council Outlay 14, A7): the things
// the app already knows and used to show only on the right tab. Pure, so it is tested without React.
// Every mark is a few words with a tone; none of them stops anything.

import { cbm, fillOfBox, isAboard, kg, overBy, type BoxFill, type BoxUtilization, type MeterKind } from "./boxUtilization";
import { exportMrnWords } from "./customs";
import { formatDate } from "@/lib/date";
import { carrierEta, cutoffState, cutoffWords, SAILING_STAGE_LABEL, sailingDeparted, sailingStepDays, sailingTitle, stageBehind, stageHasLeft, stageOf } from "./sailings";

export interface AttentionFlag {
  key: string;
  tone: "red" | "amber" | "slate";
  text: string;
  /** It counts cargo that is not in the hub: a click may open those shipments (Council Outlay 19, K6). */
  missing?: boolean;
}

/** The days before departure from which a sailing with no box costs is marked for managers. */
export const BOX_COSTS_DUE_DAYS = 3;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`);

/** What a sailing's marks are worked out from: its dates, its box in short, and what the box holds. */
export interface AttentionSailing {
  cutoffDate: string | null;
  /** The hour of the cut-off, "HH:MM"; "" or left out for the whole day. */
  cutoffTime?: string;
  departureDate: string | null;
  /** Where it stands, set by hand; open when left out. */
  stage?: string | null;
  fill?: BoxFill | null;
  /** Cancelled shipments still linked. */
  cancelled?: number;
  /** Counted shipments with dangerous cargo. */
  dangerous?: number;
  /** Of them, those with no UN number and class: only a manager closes the box with one (Council Outlay 19, C4). The server's count. */
  dangerousUnnamed?: number;
  /** On an export sailing: of the shipments that want an export MRN, how many have none (Council Outlay 19, C5). The server's count. */
  exportMrn?: { missing: number; of: number } | null;
  /** Customers still to tell: of shipments rolled on from it and, once it has left, of those that sailed. The server's count, as the board's. */
  notTold?: number;
  /** Bookings still to confirm to the customer before the cut-off (Council Outlay 19, S4). Left out while not known. */
  toConfirm?: number;
  /** Things on it to put right by hand (Council Outlay 19, T2). The server's count, as the board's. */
  toPutRight?: number;
  /** Its arrival worked out from its departure, and what its Master Job holds, which goes before it. */
  etaPort?: string | null;
  masterJobArrival?: { estimatedArrival: string | null; actualArrival: string | null; availableAtHub: string | null } | null;
  /** Counted shipments marked Short-shipped that are still on it. The server's count, as the board's. */
  shortShipped?: number;
  /** As its cut-off comes: how much of its cargo is not in the hub, of all that is to go (Council Outlay 19, K6). Left out while not known. */
  inHub?: { missing: number; of: number } | null;
  /** The steps of its checklist whose due day has passed (Council Outlay 19, K13). The server's judgement. */
  checklist?: { overdue?: string[] };
  /** Colli of shipments loaded in part that stayed behind, with nobody having said where they went (W4). The server's count. */
  restOpen?: number;
  /** Its service's direction, import | export: an Arrived export box is off the water (onTheWater). Left out while not known. */
  direction?: string | null;
  /**
   * Its parties not screened for sanctions (never, or its screening has run out), and those that matched (Owl Council 2, C9).
   * `read: false` when the Customer Database could not be read (Test Council S2-15); null or left out while not known.
   */
  screening?: { unscreened: number; hits: number; read?: boolean } | null;
}

/** The mark for shipments whose customer nobody has told yet (Owl Council 2, S2), counted by shipment; none when all were told, or the count was not read. */
const notToldFlag = (s: AttentionSailing): AttentionFlag[] => ((s.notTold ?? 0) > 0 ? [{ key: "told", tone: "amber", text: many(s.notTold!, "shipment not told", "shipments not told") }] : []);

/** Bookings nobody has confirmed to the customer yet (Council Outlay 19, S4): a mark of its own, as nothing has gone wrong for them. */
const toConfirmFlag = (s: AttentionSailing): AttentionFlag[] => ((s.toConfirm ?? 0) > 0 ? [{ key: "confirm", tone: "amber", text: many(s.toConfirm!, "booking to confirm", "bookings to confirm") }] : []);

/** What a step on the sailing could not write (Council Outlay 19, T2): red on every sailing, coming or gone, until each is ticked. */
const putRightFlag = (s: AttentionSailing): AttentionFlag[] => ((s.toPutRight ?? 0) > 0 ? [{ key: "put-right", tone: "red", text: `${s.toPutRight} to put right by hand` }] : []);

/** Steps of the checklist past their due day (Council Outlay 19, K13): amber only, no bell. */
const overdueFlag = (s: AttentionSailing): AttentionFlag[] => {
  const late = s.checklist?.overdue ?? [];
  return late.length > 0 ? [{ key: "overdue", tone: "amber", text: late.length === 1 ? `Overdue: ${late[0]}` : `${late.length} checklist steps overdue` }] : [];
};

/** Colli left behind by shipments loaded in part (W4): said on every sailing, coming or gone, until somebody says where they went. */
const restFlag = (s: AttentionSailing): AttentionFlag[] => ((s.restOpen ?? 0) > 0 ? [{ key: "rest", tone: "amber", text: `${s.restOpen} colli left: say where` }] : []);

/**
 * A sailing still at Departed though it has arrived (Council Outlay 19, K3), or should have: by the arrival day its Master Job
 * holds, else by the carrier's ETA or the one worked out, once it has passed. A mark only: a person sets the stage.
 */
export function arrivedFlag(s: AttentionSailing, today: string): AttentionFlag[] {
  if (stageOf(s) !== "departed") return [];
  const arrived = s.masterJobArrival?.actualArrival;
  if (arrived && arrived <= today) return [{ key: "arrival", tone: "amber", text: `Arrived ${formatDate(arrived)}, still Departed` }];
  const eta = arrived ? null : carrierEta(s.masterJobArrival, s.departureDate) || s.etaPort;
  const days = eta ? daysBetween(eta, today) : 0;
  return days > 0 ? [{ key: "arrival", tone: "amber", text: `ETA passed ${days === 1 ? "yesterday" : `${days} days ago`}, still Departed` }] : [];
}

/**
 * A party whose screening matched (Owl Council 2, C9): red on every sailing, coming or gone - one
 * listed party holds the whole box. Where the Customer Database could not be read, the same places
 * say so (Test Council S2-15): no mark there is no "no match", so a match is never silently hidden.
 */
const screeningHitFlag = (s: AttentionSailing): AttentionFlag[] => [
  ...((s.screening?.hits ?? 0) > 0 ? [{ key: "screening-hit", tone: "red" as const, text: `${many(s.screening!.hits, "party", "parties")} matched in screening` }] : []),
  ...(s.screening?.read === false ? [{ key: "screening-unread", tone: "amber" as const, text: "Screening could not be read" }] : []),
];

/** Parties nobody has screened, or whose screening has run out: amber, on a sailing still to leave. */
const unscreenedFlag = (s: AttentionSailing): AttentionFlag[] =>
  (s.screening?.unscreened ?? 0) > 0 ? [{ key: "screening", tone: "amber", text: `${many(s.screening!.unscreened, "party", "parties")} not screened` }] : [];

/** A shipment's parties' screening as the server judges it (Test Council S2-Q2), carried on the read that shows the shipment. */
export interface ShipmentScreening {
  parties: { name: string; customerId: string | null; roles: string[]; state: string }[];
  unscreened: number;
  hits: number;
  /** False when the Customer Database could not be read: only the matches recorded for names typed by hand are known then. */
  read?: boolean;
}

/** A screening mark beside a shipment: a few words, a tone, and the parties it is about. */
export interface ScreeningMark {
  tone: "red" | "amber";
  text: string;
  /** "Acme s.r.o. (Customer): Match; Ningbo Tools (Shipper, typed by hand): Not screened" */
  detail: string;
}

/** What is read of a shipment's screening, or of a booking's; `customerId` is left out where it does not say who is in the Customer Database. */
type Screened = { unscreened: number; hits: number; parties: readonly { name: string; roles: readonly string[]; state: string; customerId?: string | null }[] };

const STATE_WORDS: Record<string, string> = { match: "Match", possible_match: "Possible match", none: "Not screened", due: "Screening due again", clear: "Screened, clear" };
const partyWords = (p: Screened["parties"][number]) => `${p.name} (${[...p.roles, ...(p.customerId === null ? ["typed by hand"] : [])].join(", ")}): ${STATE_WORDS[p.state] ?? p.state}`;
const isHitState = (state: string) => state === "match" || state === "possible_match";

/**
 * The screening mark beside a shipment where people decide (Test Council S2-Q2): before it is linked
 * to a sailing, and on its own page. Red for a party that matched, amber for one not screened (never,
 * or its screening has run out); null when every party is screened and clear, or while it is not known.
 */
export function shipmentScreeningMark(s: Screened | null | undefined): ScreeningMark | null {
  if (!s) return null;
  if (s.hits > 0) {
    const hits = s.parties.filter((p) => isHitState(p.state));
    return { tone: "red", text: hits.some((p) => p.state === "match") ? "Screening match" : "Possible match", detail: hits.map(partyWords).join("; ") };
  }
  if (s.unscreened > 0) {
    const open = s.parties.filter((p) => p.state === "none" || p.state === "due");
    return { tone: "amber", text: open.length === 1 ? "1 party not screened" : `${open.length} parties not screened`, detail: open.map(partyWords).join("; ") };
  }
  return null;
}

/**
 * The screening marks beside a shipment on its own page (Test Council S2-Q2). When the Customer
 * Database could not be read, the match known all the same - recorded for a name typed by hand -
 * stays red beside the amber "not read", as Link shipments shows it: "not read" alone would hide it
 * (Review 2, minor 8). `read` is the answer's; a failed read knows nothing and says only "not read".
 */
export function shipmentScreeningMarks(s: Screened | null | undefined, read: boolean): { known: ScreeningMark | null; notRead: boolean } {
  return { known: shipmentScreeningMark(s && !read ? { ...s, unscreened: 0 } : s), notRead: !read };
}

/**
 * The ticked shipments as Link shipments judges their screening (Test Council S2-Q2): each by its screening as read now,
 * else as read when it was ticked - a tick stays through a new search that no longer lists it.
 */
export const tickedScreenings = (
  selected: readonly string[],
  now: ReadonlyMap<string, ShipmentScreening>,
  kept: Readonly<Record<string, { jobNumber: string; screening: ShipmentScreening | null }>>,
): { jobNumber: string; screening: ShipmentScreening | null }[] => selected.map((id) => ({ jobNumber: kept[id]?.jobNumber ?? id, screening: now.get(id) ?? kept[id]?.screening ?? null }));

/**
 * Whether the ticked shipments' screening is known (Test Council S2-15): each came with one, read from the Customer
 * Database. One left out, or not read, and no mark is no "all clear".
 */
export const tickedScreeningRead = (ticked: readonly { screening?: ShipmentScreening | null }[]): boolean => ticked.every((t) => !!t.screening && t.screening.read !== false);

/**
 * What Link shipments says of the ticked shipments' screening (Test Council S2-Q2): the ones carrying
 * a party that matched, by job number and party - a warning, the decision is the user's - or that the
 * screening could not be read, so no mark is no "all clear". Null when there is nothing to say. `managersOnly`: the box is
 * closed for cargo and who links is no manager - the server refuses such a shipment then (Council Outlay 19, C8).
 */
export function linkScreeningWarning(ticked: readonly { jobNumber: string; screening?: ShipmentScreening | null }[], read: boolean, managersOnly = false): { tone: "red" | "amber"; text: string } | null {
  const hit = ticked.filter((t) => (t.screening?.hits ?? 0) > 0);
  if (hit.length > 0) {
    const names = [...new Set(hit.flatMap((t) => t.screening!.parties.filter((p) => isHitState(p.state)).map((p) => p.name)))];
    const jobs = hit.map((t) => t.jobNumber).join(", ");
    return {
      tone: "red",
      text: `${hit.length === 1 ? `${jobs} carries a party` : `${jobs} carry parties`} that matched in sanctions screening (${names.join(", ")}). One listed party holds the whole box - ${managersOnly ? "this one is closed for cargo, so only managers and admins put it in" : "have it looked at before the cargo goes in"}.`,
    };
  }
  if (!read && ticked.length > 0) return { tone: "amber", text: "The parties' sanctions screening could not be read from the Customer Database: a match would not show here." };
  return null;
}

/**
 * The box is on the water (Owl Council 2, L6), as the board's list of them reads it (the API's
 * onTheWaterOfServices): set to Departed, or set to Arrived on any service but an export one - an
 * export box is unpacked abroad, not at our hub, so its work here ends once it has Arrived (Test
 * Council S1-Q3). Devanned, its work is done.
 */
export const onTheWater = (s: Pick<AttentionSailing, "stage" | "direction">): boolean => stageOf(s) === "departed" || (stageOf(s) === "arrived" && s.direction !== "export");

/**
 * The marks of a sailing on the water (onTheWater): cargo left behind that is still on it, one
 * that has arrived but still stands at Departed, and customers not yet told.
 */
export function waterAttention(s: AttentionSailing, today: string): AttentionFlag[] {
  const flags: AttentionFlag[] = [];
  if ((s.shortShipped ?? 0) > 0) flags.push({ key: "short", tone: "red", text: `${many(s.shortShipped!, "short-shipped shipment", "short-shipped shipments")} still on it` });
  return [...screeningHitFlag(s), ...putRightFlag(s), ...flags, ...restFlag(s), ...arrivedFlag(s, today), ...overdueFlag(s), ...notToldFlag(s)];
}

/**
 * The cut-off's mark (Council Outlay 19, K6): "Cut-off tomorrow · 3 of 9 not in the hub" from 3 days before, and red once it has
 * passed with cargo missing. Passed with nothing known to be missing it is amber on an Open sailing - to be closed for cargo - and in
 * order on a Closed one. `said`: the sailing is late by this very cut-off, which is said already, so only the cargo is added.
 */
function cutoffFlag(s: AttentionSailing, today: string, said: boolean): AttentionFlag[] {
  const state = cutoffState(s.cutoffDate, today, s.cutoffTime);
  if (state !== "passed" && state !== "near") return [];
  const { missing, of } = s.inHub ?? { missing: 0, of: 0 };
  const words = state === "passed" ? `Cut-off passed ${cutoffWords(s.cutoffDate, today, s.cutoffTime)}` : `Cut-off ${cutoffWords(s.cutoffDate, today, s.cutoffTime)}`;
  if (missing > 0) return [{ key: "cutoff", tone: state === "passed" ? "red" : "amber", text: `${said ? "" : `${words} · `}${missing} of ${of} not in the hub`, missing: true }];
  if (said || (state === "passed" && stageOf(s) !== "open")) return [];
  return [{ key: "cutoff", tone: "amber", text: of > 0 ? `${words} · all in the hub` : words }];
}

/** Export cargo with no MRN (Council Outlay 19, C5): said once its cut-off is near or passed, or it is closed for cargo - before, its papers are still to come. */
const exportMrnFlag = (s: AttentionSailing, today: string): AttentionFlag[] => {
  const words = exportMrnWords(s.exportMrn);
  return words && (stageOf(s) === "closed" || ["near", "passed"].includes(cutoffState(s.cutoffDate, today, s.cutoffTime) ?? "")) ? [{ key: "mrn", tone: "amber", text: words }] : [];
};

/**
 * A sailing's marks, the most pressing first. `today` is YYYY-MM-DD. `boxCostsSet` only for
 * managers (the others never learn whether costs are set): undefined leaves that mark out.
 * A sailing that has left and is still on the water (onTheWater) gets the marks the board gives it
 * there (waterAttention): a party that matched in screening, short-shipped cargo still on it and
 * customers not told - so its own page says what the board says. Off the water - Devanned, or an
 * export box that has Arrived - it is off the board and its work here is done: only a match in
 * screening, what is to be put right by hand, colli left behind and overdue checklist steps stay. A late one (stageBehind) says so first and keeps its other marks until it is set to
 * Departed: its box may still be loaded.
 */
export function sailingAttention(s: AttentionSailing, today: string, boxCostsSet?: boolean): AttentionFlag[] {
  const late = stageBehind(s, today);
  if (!late && sailingDeparted(s, today)) return onTheWater(s) ? waterAttention(s, today) : [...screeningHitFlag(s), ...putRightFlag(s), ...restFlag(s), ...overdueFlag(s)];
  const flags: AttentionFlag[] = [];
  // Its date has passed and its stage was not moved on (C3); with no departure date, its cut-off has. Red: until its date
  // or its stage is moved, no quote offers it, and past its departure date nothing can be moved onto it (Owl Council 2, L5).
  if (late) flags.push({ key: "stage", tone: "red", text: `${s.departureDate ? "Departure date passed" : `Cut-off passed ${cutoffWords(s.cutoffDate, today)}`}, still ${SAILING_STAGE_LABEL[stageOf(s)].toLowerCase()}` });
  flags.push(...screeningHitFlag(s), ...putRightFlag(s));
  const fill = s.fill ?? null;
  const over = [fill?.volume, fill?.weight].some((m) => m && (m.state === "over" || m.state === "beyond"));
  if (over) flags.push({ key: "over", tone: "red", text: "Over the limit" });
  // Together within the limits, and one of its containers over its own (Council Outlay 19, W5).
  if (!over && (fill?.containersOver ?? 0) > 0) flags.push({ key: "container-over", tone: "amber", text: fill!.containersOver === 1 ? "1 container over its own limit" : `${fill!.containersOver} containers over their own limit` });
  flags.push(...cutoffFlag(s, today, late && !s.departureDate), ...overdueFlag(s), ...restFlag(s));
  // What the handling agent booked in this box and waits for (Council Outlay 19, K4).
  if ((fill?.waiting ?? 0) > 0) flags.push({ key: "agent", tone: "amber", text: many(fill!.waiting!, "agent booking to answer", "agent bookings to answer") });
  if (fill && fill.missing > 0) flags.push({ key: "missing", tone: "amber", text: `${fill.missing} without weight or volume` });
  if ((s.dangerous ?? 0) > 0) flags.push({ key: "dangerous", tone: "amber", text: `${many(s.dangerous!, "dangerous shipment", "dangerous shipments")}${(s.dangerousUnnamed ?? 0) > 0 ? ` · ${s.dangerousUnnamed} without UN, class` : ""}` });
  flags.push(...exportMrnFlag(s, today));
  flags.push(...unscreenedFlag(s));
  if (boxCostsSet === false && s.departureDate && daysBetween(today, s.departureDate) <= BOX_COSTS_DUE_DAYS) flags.push({ key: "costs", tone: "amber", text: "No box costs yet" });
  if ((s.cancelled ?? 0) > 0) flags.push({ key: "cancelled", tone: "slate", text: `${many(s.cancelled!, "cancelled shipment", "cancelled shipments")} still linked` });
  if (!s.departureDate) flags.push({ key: "departure", tone: "slate", text: "No departure date" });
  // Rolled on from this sailing, and their customers not told yet (Owl Council 2, S2).
  flags.push(...notToldFlag(s), ...toConfirmFlag(s));
  return flags;
}

/** What a row of the service's list of sailings has no column for: its fill, its cut-off and its agent's bookings stand in the row themselves. */
const IN_LIST: ReadonlySet<string> = new Set(["stage", "screening-hit", "screening-unread", "put-right", "container-over", "rest", "overdue", "told"]);

/** A sailing's marks in its service's list, as the board says them (Council Outlay 19, T1): the ones its row does not show otherwise, and cargo not in the hub. */
export const sailingListAttention = (s: AttentionSailing, today: string): AttentionFlag[] =>
  onTheWater(s) ? waterAttention(s, today) : sailingAttention(s, today).filter((f) => IN_LIST.has(f.key) || (f.key === "cutoff" && f.missing));

/**
 * The marks in a sailing's own page header (Council Outlay 14, A7), from what the page reads: the
 * sailing - which brings the board's own counts of its customers still to tell and its short-shipped
 * cargo, and its service's direction - its box and its parties' screening. What the board counts is
 * taken as the server gives it, never counted again here, so the header says what the board says.
 * `today` and `boxCostsSet` as sailingAttention takes them. `box` null: it could not be read, so the marks that need it
 * (its fill, its cancelled and its dangerous cargo) are left out; the page says so.
 */
export function sailingPageAttention(sailing: AttentionSailing, box: BoxUtilization | null, screening: AttentionSailing["screening"], today: string, boxCostsSet?: boolean): AttentionFlag[] {
  return sailingAttention(
    { ...sailing, fill: box && fillOfBox(box), cancelled: box?.notCounted, dangerous: box?.rows.filter((r) => isAboard(r) && r.dangerous).length, screening: screening ?? null },
    today,
    boxCostsSet,
  );
}

/** How much waits, after how many (Council Outlay 19, K7): " · 12.4 cbm, 3,400 kg" as the box would count it; "" when no figure is known or an older API says nothing. */
export function waitingSizeWords(service: { waitingCbm?: number; waitingKg?: number }): string {
  const parts = [(service.waitingCbm ?? 0) > 0 ? `${service.waitingCbm!.toLocaleString("en-US", { maximumFractionDigits: 1 })} cbm` : "", (service.waitingKg ?? 0) > 0 ? `${Math.round(service.waitingKg!).toLocaleString("en-US")} kg` : ""].filter(Boolean);
  return parts.length ? ` · ${parts.join(", ")}` : "";
}

/**
 * A service's marks: shipments waiting for a box, what its handling agent waits for (Council Outlay 19, K4), and - on a service that sails every week or every
 * other week - no sailing ahead to put them on.
 */
export function serviceAttention(service: { frequency: string; waiting: number; waitingCbm?: number; waitingKg?: number; agentWaiting?: number }, comingSailings: number): AttentionFlag[] {
  const flags: AttentionFlag[] = [];
  if (comingSailings === 0 && (sailingStepDays(service.frequency) !== null || service.waiting > 0)) flags.push({ key: "none-ahead", tone: "amber", text: "No sailing ahead" });
  if (service.waiting > 0) flags.push({ key: "waiting", tone: comingSailings === 0 ? "amber" : "slate", text: `${service.waiting} waiting for a sailing${waitingSizeWords(service)}` });
  if ((service.agentWaiting ?? 0) > 0) flags.push({ key: "agent", tone: "amber", text: `Handling agent waits for ${many(service.agentWaiting!, "answer", "answers")}` });
  return flags;
}

/**
 * The sailings that are really still ahead: not the late ones, whose departure date - without one, their cut-off - has passed
 * while they still stand at Open or Closed for cargo (stageBehind). Those stay on the board with their red mark, but none is a next one.
 */
export const sailingsAhead = <T extends { stage?: string | null; departureDate: string | null; cutoffDate?: string | null }>(sailings: readonly T[], today: string): T[] => sailings.filter((s) => !stageBehind(s, today));

/** A service's late sailings as one mark on its tile, where only the ones ahead are named. */
export function lateSailingsFlag(sailings: readonly { stage?: string | null; departureDate: string | null; cutoffDate?: string | null; vessel: string; voyage: string }[], today: string): AttentionFlag[] {
  const late = sailings.filter((s) => stageBehind(s, today));
  if (late.length === 0) return [];
  // Which day passed: one with no departure date is late by its cut-off.
  const past = [late.some((s) => s.departureDate) && "departure date", late.some((s) => !s.departureDate) && "cut-off"].filter(Boolean).join(" or ");
  return [{ key: "late", tone: "red", text: late.length === 1 ? `${sailingTitle(late[0]!)}: ${past} passed` : `${late.length} sailings past their ${past}` }];
}

/** At most this many sailings are named in one line of a question. */
const NAMED = 10;

/** The start of a sentence: bookings of the handling agent that wait for our answer, which the server asks for first. */
export const waitingBookingsWords = (n: number): string => (n === 1 ? "1 booking of the handling agent waits: accept or refuse it" : `${n} bookings of the handling agent wait: accept or refuse them`);

/** The same of a whole service, where what the agent asks for and its files wait too. */
export const waitingOnServiceWords = (n: number): string => (n === 1 ? "1 request or file of the handling agent waits: accept or refuse it" : `${n} requests or files of the handling agent wait: accept or refuse them`);

/**
 * What closing a service warns of: its sailings still Open or Closed for cargo and those on the water, by name - they are
 * gone from "Sailings to come" for everyone while it is closed - and what of its handling agent is `waiting`:
 * closing is refused until they are answered. "" when it has none.
 */
export function closingWarning(sailings: readonly { stage?: string | null; vessel: string; voyage: string }[], direction: string, waiting = 0): string {
  const bookings = waiting > 0 ? `${waitingOnServiceWords(waiting)} before the service is closed.` : "";
  const names = (list: typeof sailings) => `${list.slice(0, NAMED).map(sailingTitle).join(", ")}${list.length > NAMED ? ` and ${list.length - NAMED} more` : ""}`;
  const ahead = sailings.filter((s) => !stageHasLeft(s));
  const water = sailings.filter((s) => onTheWater({ stage: s.stage, direction }));
  const parts = [ahead.length > 0 && `still Open or Closed for cargo: ${names(ahead)}`, water.length > 0 && `on the water: ${names(water)}`].filter(Boolean);
  if (parts.length === 0) return bookings;
  return `${bookings && `${bookings} `}It has sailings ${parts.join("; ")}. While the service is closed, ${ahead.length + water.length === 1 ? "it disappears" : "they disappear"} from "Sailings to come" for everyone, managers too.`;
}

/** The board's order: by cut-off, the soonest first; a sailing with no cut-off by its departure; the ones with neither last. */
export function byCutoff<T extends { cutoffDate: string | null; departureDate: string | null; createdAt: string }>(sailings: readonly T[]): T[] {
  const key = (s: T) => s.cutoffDate ?? s.departureDate ?? "9999-12-31";
  return [...sailings].sort((a, b) => key(a).localeCompare(key(b)) || a.createdAt.localeCompare(b.createdAt));
}

/** The room left in a box, in words: "55.8 cbm · 24,250 kg", "over by 2.1 cbm · 1,200 kg"; a dash where the box has no meter. */
export function freeWords(free: { cbm: number | null; kg: number | null }): string {
  const one = (value: number | null, kind: MeterKind) => (value === null ? null : value < 0 ? `over by ${overBy(kind, -value)}` : kind === "volume" ? cbm(value) : kg(value));
  return [one(free.cbm, "volume"), one(free.kg, "weight")].filter(Boolean).join(" · ") || "—";
}
