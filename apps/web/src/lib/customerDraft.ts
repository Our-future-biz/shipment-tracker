import type { ShipmentItem } from "@/hooks/useShipments";
import type { TrackingMilestone } from "@/hooks/useShipmentTracking";
import { shipmentCargoFigures } from "@/components/warehouse/remeasuredLines";
import { fmtNum, num, shipmentDeclaredFigures } from "@/lib/cargo";
import { formatDate } from "@/lib/date";
import { CUSTOMS_DOCUMENT_TYPES } from "@/lib/documentTypes";
import type { CustomsStatus } from "@/lib/enums";
import { isAirJob, isRoadJob, needsCustoms } from "@/lib/jobMode";
import { sailingTitle, sailingWeek, stageHasLeft } from "@/lib/sailingWords";
import { shipmentEmailSubject } from "@/lib/shipmentEmailSubject";

// The message Tell the customer starts from: the app can't send e-mail, so it drafts one for the
// user's own mail program, in English or Czech, and each user may keep their own wording of each
// kind. Placeholders are filled in from the shipment. Pure, so it is unit-tested.

export type NoticeLanguage = "en" | "cs";

export const NOTICE_KIND_OPTIONS = [
  { value: "status", label: "Status update" },
  { value: "arrival_notice", label: "Arrival notice" },
  { value: "eta_change", label: "ETA change" },
  { value: "warehouse_eta_change", label: "ETA warehouse change" },
  { value: "delivery_advice", label: "Delivery advice" },
  { value: "pod_sent", label: "POD sent" },
  { value: "draft_sent", label: "BoL draft sent" },
  { value: "bl_provided", label: "Bill of Lading provided" },
  // Also recorded from a Co-Loading sailing, for several shipments at once (Council Outlay 14, C6).
  { value: "sailed", label: "Sailed" },
  { value: "rolled", label: "Rolled to a later sailing" },
  { value: "left_behind", label: "Left behind" },
  { value: "dates_changed", label: "Sailing dates changed" },
] as const;

/** What each recorded kind is called. A booking is confirmed from its Co-Loading sailing only, which knows the cut-off and where the cargo goes. */
export const NOTICE_KIND_LABEL: ReadonlyMap<string, string> = new Map<string, string>([...NOTICE_KIND_OPTIONS.map((o) => [o.value, o.label] as const), ["booking_confirmed", "Booking confirmed"]]);

export type NoticeKindValue = (typeof NOTICE_KIND_OPTIONS)[number]["value"];

/** The kind the server records: a changed warehouse ETA has its own message, and is an ETA change on record (its subject says which). */
export const recordedKind = (kind: NoticeKindValue): string => (kind === "warehouse_eta_change" ? "eta_change" : kind);

export interface DraftText {
  subject: string;
  message: string;
}

const SUBJECT = "{reference}";

export const OPENING: Record<NoticeLanguage, string> = { en: "Dear {contact},", cs: "Dobrý den {contact}," };
export const CLOSING: Record<NoticeLanguage, string> = { en: "Best regards,\n{sender}", cs: "S pozdravem\n{sender}" };

const BODY: Record<NoticeKindValue, Record<NoticeLanguage, { subject: string; lead: string }>> = {
  status: {
    en: { subject: "status", lead: "Here is the status of your shipment {reference}." },
    cs: { subject: "stav zásilky", lead: "posíláme stav Vaší zásilky {reference}." },
  },
  arrival_notice: {
    en: { subject: "arrival notice", lead: "Your shipment {reference} is due to arrive on {eta}." },
    cs: { subject: "avízo příjezdu", lead: "Vaše zásilka {reference} má dorazit {eta}." },
  },
  eta_change: {
    en: { subject: "new ETA {eta}", lead: "The estimated arrival of your shipment {reference} has changed to {eta}." },
    cs: { subject: "nové ETA {eta}", lead: "předpokládaný příjezd Vaší zásilky {reference} se změnil na {eta}." },
  },
  warehouse_eta_change: {
    en: { subject: "new ETA warehouse {warehouse}", lead: "The estimated arrival of your shipment {reference} at the warehouse has changed to {warehouse}." },
    cs: { subject: "nové ETA sklad {warehouse}", lead: "předpokládaný příjezd Vaší zásilky {reference} do skladu se změnil na {warehouse}." },
  },
  delivery_advice: {
    en: { subject: "delivery advice", lead: "Your shipment {reference} is planned for delivery on {delivery}." },
    cs: { subject: "avízo doručení", lead: "doručení Vaší zásilky {reference} plánujeme na {delivery}." },
  },
  pod_sent: {
    en: { subject: "proof of delivery", lead: "Please find attached the proof of delivery of your shipment {reference}." },
    cs: { subject: "doklad o doručení", lead: "v příloze posíláme doklad o doručení Vaší zásilky {reference}." },
  },
  draft_sent: {
    en: { subject: "Bill of Lading draft", lead: "Please find attached the Bill of Lading draft of your shipment {reference}. Please check it and let us know." },
    cs: { subject: "návrh konosamentu", lead: "v příloze posíláme návrh konosamentu Vaší zásilky {reference}. Prosíme o kontrolu a potvrzení." },
  },
  bl_provided: {
    en: { subject: "Bill of Lading", lead: "Please find attached the Bill of Lading of your shipment {reference}." },
    cs: { subject: "konosament", lead: "v příloze posíláme konosament Vaší zásilky {reference}." },
  },
  sailed: {
    en: { subject: "sailed", lead: "Your shipment {reference} has sailed." },
    cs: { subject: "zásilka odplula", lead: "Vaše zásilka {reference} odplula." },
  },
  // {sailing}: the sailing it is on now, with its departure. A move writes nothing onto the shipment, so its own ETD is the old sailing's.
  rolled: {
    en: { subject: "moved to a later sailing", lead: "We are sorry to inform you that your shipment {reference} has been moved to a later sailing: {sailing}." },
    cs: { subject: "přesun na pozdější odjezd", lead: "omlouváme se, Vaše zásilka {reference} byla přesunuta na pozdější odjezd: {sailing}." },
  },
  left_behind: {
    en: { subject: "not loaded", lead: "We are sorry to inform you that your shipment {reference} was not loaded on the planned sailing. We will let you know the new sailing." },
    cs: { subject: "zásilka nebyla naložena", lead: "omlouváme se, Vaše zásilka {reference} nebyla naložena na plánovaný odjezd. O novém odjezdu Vás budeme informovat." },
  },
  dates_changed: {
    en: { subject: "new sailing dates", lead: "The sailing dates of your shipment {reference} have changed: {sailing}." },
    cs: { subject: "změna termínu odjezdu", lead: "termíny odjezdu Vaší zásilky {reference} se změnily: {sailing}." },
  },
};

/** The kinds that also ask for the papers still missing (Council Outlay 17, H4 and D18). */
const PAPERS_KINDS: ReadonlySet<NoticeKindValue> = new Set(["status", "arrival_notice", "eta_change", "warehouse_eta_change"]);
export const asksForPapers = (kind: NoticeKindValue): boolean => PAPERS_KINDS.has(kind);

/** The built-in wording of a kind, with its placeholders. */
export function standardDraft(kind: NoticeKindValue, language: NoticeLanguage): DraftText {
  const body = BODY[kind][language];
  return {
    subject: `${SUBJECT} · ${body.subject}`,
    message: `${OPENING[language]}\n\n${body.lead}\n\n{facts}\n\n${asksForPapers(kind) ? "{papers}\n\n" : ""}${CLOSING[language]}`,
  };
}

/** Why a shipment waits for another sailing: its own was cancelled (Council Outlay 19, K14), or it was taken off it. */
export type WaitsAfter = "cancelled" | "taken_off";

/** What a customer is told whose shipment waits for another sailing: there is none to name, and no dates. */
export const WAITING_LEADS: Record<WaitsAfter, Record<NoticeLanguage, { subject: string; lead: string }>> = {
  cancelled: {
    en: { subject: "sailing cancelled", lead: "We are sorry to inform you that the planned sailing of your shipment {reference} has been cancelled. We will let you know the new sailing." },
    cs: { subject: "odjezd zrušen", lead: "omlouváme se, plánovaný odjezd Vaší zásilky {reference} byl zrušen. O novém odjezdu Vás budeme informovat." },
  },
  taken_off: {
    en: { subject: "change of sailing", lead: "We are sorry to inform you that your shipment {reference} will not go on the planned sailing. We will let you know the new sailing." },
    cs: { subject: "změna odjezdu", lead: "omlouváme se, Vaše zásilka {reference} neodjede plánovaným odjezdem. O novém odjezdu Vás budeme informovat." },
  },
};

/** The wording of "Rolled" for a shipment that waits for another sailing. */
export const waitingDraft = (why: WaitsAfter, language: NoticeLanguage): DraftText => ({
  subject: `${SUBJECT} · ${WAITING_LEADS[why][language].subject}`,
  message: `${OPENING[language]}\n\n${WAITING_LEADS[why][language].lead}\n\n{facts}\n\n${CLOSING[language]}`,
});

const sameName = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/**
 * Why a shipment on no sailing waits for another one, or null: it was taken off one (`takenOff`), has not left, and the vessel
 * still on it is that sailing's, or none. Another vessel on it is the one it was rolled to, by its master job's new schedule.
 */
export function waitsAfter(shipment: { vessel?: string | null; voyage?: string | null; actualDeparture?: string | null }, takenOff: { vessel: string; voyage: string; cancelled: boolean } | null | undefined): WaitsAfter | null {
  if (!takenOff || shipment.actualDeparture) return null;
  const holdsOld = !(shipment.vessel ?? "").trim() || (sameName(shipment.vessel, takenOff.vessel) && sameName(shipment.voyage, takenOff.voyage));
  return holdsOld ? (takenOff.cancelled ? "cancelled" : "taken_off") : null;
}

/** "1,500" is one and a half to a Czech reader: figures are written the way of the message's language. */
export const numberIn: Record<NoticeLanguage, (n: number) => string> = {
  en: fmtNum,
  cs: (n) => n.toLocaleString("cs-CZ", { maximumFractionDigits: 2 }).replace(/\s/g, " "),
};

const FACT_LABELS = {
  en: { mode: "Mode", houseBol: "House B/L", houseAwb: "House AWB", vessel: "Vessel", flight: "Flight", containers: "Containers", colli: "Colli", weight: "Weight", volume: "Volume", route: "Route", etd: "ETD", atd: "ATD", eta: "ETA", ata: "ATA", hub: "ETA warehouse", delivery: "Planned delivery" },
  cs: { mode: "Doprava", houseBol: "House B/L", houseAwb: "House AWB", vessel: "Loď", flight: "Let", containers: "Kontejnery", colli: "Počet kusů", weight: "Hmotnost", volume: "Objem", route: "Trasa", etd: "ETD", atd: "ATD", eta: "ETA", ata: "ATA", hub: "ETA sklad", delivery: "Plánované doručení" },
} as const satisfies Record<NoticeLanguage, Record<string, string>>;

type Paper = (typeof CUSTOMS_DOCUMENT_TYPES)[number];
const PAPER_WORDS: Record<NoticeLanguage, Record<Paper, string>> = {
  en: { Invoice: "commercial invoice", "Packing list": "packing list" },
  cs: { Invoice: "obchodní fakturu", "Packing list": "packing list" },
};
const PAPERS_ASKED: Record<NoticeLanguage, (papers: string, several: boolean) => string> = {
  en: (papers, several) => `We still need your ${papers}. Please send ${several ? "them" : "it"} to us.`,
  cs: (papers) => `Stále od Vás potřebujeme ${papers}. Prosíme o zaslání.`,
};
const AND: Record<NoticeLanguage, string> = { en: " and ", cs: " a " };

const CLEARED: CustomsStatus = "Customs Cleared/Released";

/** The invoice and the packing list customs still waits for, missing or declined; none once it is cleared or delivered, or when customs does not clear it. */
export const missingPapers = (shipment: ShipmentItem): Paper[] =>
  !needsCustoms(shipment) || shipment.customsStatus === CLEARED || shipment.actualDeliveryDate ? [] : CUSTOMS_DOCUMENT_TYPES.filter((type) => !(shipment.documentTypes ?? []).includes(type));

// With no person to name: Czech says hello without a name, English needs someone to be dear.
export const NO_CONTACT: Record<NoticeLanguage, string> = { en: "Sir or Madam", cs: "" };

export type DraftValues = Record<"contact" | "reference" | NoticeDateKey | "facts" | "papers" | "sender" | "sailing", string>;

/** A Co-Loading sailing a shipment was moved to, as a roll notice names it. */
export interface DraftSailing {
  vessel: string;
  voyage: string;
  departureDate: string | null;
}

/** The dates a notice gives and keeps: each a day (YYYY-MM-DD), null for none. */
export type NoticeDateKey = "eta" | "warehouse" | "delivery";
export type NoticeDates = Record<NoticeDateKey, string | null>;

const NOTICE_DATE_NAMES: Record<NoticeDateKey, string> = { eta: "ETA", warehouse: "ETA warehouse", delivery: "Delivery" };
export const NOTICE_DATE_KEYS = ["eta", "warehouse", "delivery"] as const;

/** The job's dates a notice gives, as the page has them. */
export function noticeDates(shipment: ShipmentItem, milestones: readonly TrackingMilestone[]): NoticeDates {
  const planned = (key: string) => milestones.find((m) => m.key === key)?.planned || null;
  return { eta: planned("arrived"), warehouse: shipment.etaWarehouse || null, delivery: planned("delivered") };
}

/** "ETA 04.01.2027 · Delivery 11.01.2027": the dates there are, of the ones named. */
export const noticeDatesText = (dates: NoticeDates, keys: readonly NoticeDateKey[] = NOTICE_DATE_KEYS): string =>
  keys.filter((key) => dates[key]).map((key) => `${NOTICE_DATE_NAMES[key]} ${formatDate(dates[key])}`).join(" · ");

/** The dates that differ, in words: "ETA 04.01.2027 → 07.01.2027"; "" when none does. */
export const movedDatesText = (from: NoticeDates, to: NoticeDates): string =>
  NOTICE_DATE_KEYS.filter((key) => from[key] !== to[key])
    .map((key) => `${NOTICE_DATE_NAMES[key]} ${formatDate(from[key]) || "none"} → ${formatDate(to[key]) || "none"}`)
    .join(" · ");

/**
 * The dates a message tells: the ones it was written with, not the job's own by now - a colleague may have moved one
 * since (28 Dec 2026, no. 31). A date the user put right in the text (the new one is there, the old one is not) is
 * told as it is now.
 */
export function datesTold(writtenWith: NoticeDates, now: NoticeDates, text: string): NoticeDates {
  const told = (key: NoticeDateKey) => {
    const old = writtenWith[key];
    const current = now[key];
    const putRight = !!current && text.includes(formatDate(current)) && !(old && text.includes(formatDate(old)));
    return putRight ? current : old;
  };
  return { eta: told("eta"), warehouse: told("warehouse"), delivery: told("delivery") };
}

/**
 * The dates of a rolled shipment that lie before the new sailing leaves: the old sailing's, impossible now, so the
 * message leaves them out (28 Dec 2026, no. 33). None once it has departed.
 */
export function datesBeforeSailing(dates: NoticeDates, milestones: readonly TrackingMilestone[], sailing: DraftSailing | null): NoticeDateKey[] {
  const leaves = sailing?.departureDate;
  if (!leaves || milestones.some((m) => m.key === "departed" && m.actual)) return [];
  return NOTICE_DATE_KEYS.filter((key) => !!dates[key] && dates[key]! < leaves);
}

/**
 * The dates of a rolled shipment at or after the new departure but before its ETA: the cargo cannot be at the warehouse
 * or delivered before it arrives, so they are the old sailing's too and are left out. None while its ETA is not known,
 * or is itself left out.
 */
export function datesBeforeEta(dates: NoticeDates, milestones: readonly TrackingMilestone[], sailing: DraftSailing | null): NoticeDateKey[] {
  const leaves = sailing?.departureDate;
  if (!leaves || milestones.some((m) => m.key === "departed" && m.actual)) return [];
  const { eta } = dates;
  if (!eta || eta < leaves) return [];
  return NOTICE_DATE_KEYS.filter((key) => key !== "eta" && !!dates[key] && dates[key]! >= leaves && dates[key]! < eta);
}

export const DEPARTING: Record<NoticeLanguage, string> = { en: "departing", cs: "odjezd" };

/**
 * What each placeholder stands for on this shipment. `sailing` is the Co-Loading sailing it is on
 * now, given for a roll notice: a move writes none of the new sailing's dates onto the shipment, so
 * its ETD is taken from the sailing, and the dates before that departure or before the ETA - the old sailing's - are left out.
 * `dates`: the dates the message is written with, when they are not the job's own now. `ownSailing`: it is on no
 * Co-Loading sailing and has not left, so the vessel and ETD on it are the sailing it was rolled to (a master job's new schedule).
 * `unplaced`: it waits for another sailing (waitsAfter), so its vessel and every date on it are the old one's and are left out.
 */
export function draftValues(
  shipment: ShipmentItem,
  milestones: readonly TrackingMilestone[],
  language: NoticeLanguage,
  contactName: string,
  sender: string,
  sailing: DraftSailing | null = null,
  dates: NoticeDates = noticeDates(shipment, milestones),
  ownSailing = false,
  unplaced = false,
): DraftValues {
  const row = (key: string) => milestones.find((m) => m.key === key);
  const labels = FACT_LABELS[language];
  const departed = row("departed");
  const arrived = row("arrived");
  const containers = (shipment.containers ?? []).map((c) => c.containerNumber).filter(Boolean).join(", ");
  const fromSailing = sailing !== null && !departed?.actual;
  const etd = fromSailing ? (sailing.departureDate ?? "") : (departed?.planned ?? "");
  const leftOut = unplaced ? NOTICE_DATE_KEYS : [...datesBeforeSailing(dates, milestones, sailing), ...datesBeforeEta(dates, milestones, sailing)];
  const air = isAirJob(shipment);
  // Its own vessel is the old sailing's once it was moved in Co-Loading; a week is no vessel's name.
  const vessel = fromSailing ? (sailingWeek(sailing.vessel) ? "" : sailingTitle(sailing)) : sailingTitle({ vessel: shipment.vessel ?? "", voyage: air ? "" : (shipment.voyage ?? "") });
  // Its Dimensions lines come before the typed totals, as on its own page; a weight in neither, from its Description lines.
  const cargo = shipmentCargoFigures(shipment);
  const kg = cargo.weightKg || (shipment.cargoItems ?? []).reduce((sum, i) => sum + num(i.grossWeight), 0);
  const figure = (value: number, unit: string) => (value > 0 ? `${numberIn[language](value)}${unit}` : "");
  const papers = missingPapers(shipment).map((paper) => PAPER_WORDS[language][paper]);
  const leavesOn = sailing ? sailing.departureDate : etd;
  const leaves = leavesOn ? `${DEPARTING[language]} ${formatDate(leavesOn)}` : "";
  const day = (key: NoticeDateKey) => (leftOut.includes(key) ? "" : formatDate(dates[key]));
  const facts: [string, string][] = [
    [labels.mode, [shipment.freightMode, shipment.tradeDirection].filter(Boolean).join(" ")],
    [air ? labels.houseAwb : labels.houseBol, (shipment.houseBolNumber ?? "").trim()],
    [air ? labels.flight : labels.vessel, isRoadJob(shipment) || unplaced ? "" : vessel],
    [labels.containers, containers],
    [labels.colli, figure(Number(shipmentDeclaredFigures(shipment).packages), "")],
    [labels.weight, figure(kg, " kg")],
    [labels.volume, figure(cargo.volumeCbm, " m³")],
    [labels.route, [shipment.pol, shipment.pod].filter(Boolean).join(" → ")],
    departed?.actual ? [labels.atd, formatDate(departed.actual)] : [labels.etd, unplaced ? "" : formatDate(etd)],
    arrived?.actual ? [labels.ata, formatDate(arrived.actual)] : [labels.eta, day("eta")],
    [labels.hub, day("warehouse")],
    [labels.delivery, day("delivery")],
  ];
  return {
    contact: contactName.trim() || NO_CONTACT[language],
    reference: shipmentEmailSubject(shipment),
    eta: day("eta"),
    warehouse: day("warehouse"),
    delivery: day("delivery"),
    facts: facts.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n"),
    sender,
    papers: papers.length > 0 ? PAPERS_ASKED[language](papers.join(AND[language]), papers.length > 1) : "",
    sailing: sailing || (ownSailing && vessel) ? [sailing ? sailingTitle(sailing) : vessel, leaves].filter(Boolean).join(", ") : "",
  };
}

// Where a placeholder had nothing to fill in, while the stray marks around it are cleaned up.
const EMPTY = "\u0000";

/**
 * The wording with its placeholders filled in; a line left with nothing to say loses its stray marks ("Dear ,",
 * "sailing: .", and "due to arrive on ." with no ETA: "due to arrive." - SHP-1802).
 */
export function fillDraft(text: DraftText, values: DraftValues): DraftText {
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? values[key as keyof DraftValues] || EMPTY : whole));
  // An empty placeholder before "." or ",": it goes, with a word that led up to it ("on", "to", "na") or a colon.
  const tidy = (s: string) => s.replace(/(?: (?:on|to|na)| *:)? *\u0000+ *(?=[.,])/g, "").replace(/\u0000/g, "");
  return {
    subject: tidy(fill(text.subject)).replace(/ · $/, "").trim(),
    message: tidy(fill(text.message)).replace(/ +,/g, ",").replace(/: +\./g, ".").replace(/\n{3,}/g, "\n\n"),
  };
}

/**
 * Why a notice cannot be marked as told yet: an arrival notice or an ETA change with no such ETA, a delivery advice
 * with no planned delivery, would tell the customer no date at all (SHP-1802). Null when nothing is missing.
 */
export function missingDateOf(kind: NoticeKindValue, dates: NoticeDates): string | null {
  if ((kind === "arrival_notice" || kind === "eta_change") && !dates.eta) return "This job has no ETA yet, so the notice gives the customer no arrival date. Add the ETA in Shipment Details first.";
  if (kind === "warehouse_eta_change" && !dates.warehouse) return "This job has no ETA Warehouse/HUB yet, so the notice gives the customer no date. Add it in Shipment Details first.";
  if (kind === "delivery_advice" && !dates.delivery) return "This job has no planned delivery date yet, so the notice gives the customer no date. Add it in Shipment Details first.";
  return null;
}

/**
 * Why "Sailed" cannot be marked as told yet: the shipment is on a Co-Loading sailing not set to Departed, as the sailing's
 * own Customers to tell says it. Null for another kind, and for a shipment on no sailing.
 */
export const notSailedYet = (kind: NoticeKindValue, sailing: { vessel: string; voyage: string; stage?: string | null } | null): string | null =>
  kind === "sailed" && sailing && !stageHasLeft(sailing) ? `This shipment is on ${sailingTitle(sailing)}, which is not set to Departed yet: set the sailing's stage first.` : null;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// What a line says a date is, before the date. A warehouse's arrival is the warehouse's, whatever "arrival" stands by it.
const DATE_CUES: readonly [NoticeDateKey, RegExp][] = [
  ["warehouse", /warehouse|sklad/i],
  ["delivery", /deliver|doruč|dodá/i],
  ["eta", /\bETA\b|arriv|příjezd|přije|doraz/i],
];

/** Which of the dates sharing a day the words before it mean; null when they name none of them, or more than one. */
function dateMeant(before: string, keys: readonly NoticeDateKey[]): NoticeDateKey | null {
  const named = DATE_CUES.filter(([, cue]) => cue.test(before)).map(([key]) => key);
  const meant = named.includes("warehouse") ? named.filter((key) => key !== "eta") : named;
  return meant.length === 1 && keys.includes(meant[0]!) ? meant[0]! : null;
}

const WRITTEN_DATE = /\d{1,2}\. ?\d{1,2}\. ?\d{4}/g;

// A day that is the departure's, or the real arrival's: none of the dates a notice gives, though it may be the same day.
const OTHER_DATE_CUE = /\b(?:ETD|ATD|ATA)\b|depart|odjezd/i;

/**
 * Which of the told dates the message really gives, for the customer's Communication log: not one whose line the user
 * deleted, nor one left out (`leftOut`) unless a line names it all the same. Of dates on one day, the one the words
 * before it name; where they don't tell, all of them. `reference`: its words are the job's, not the date's.
 */
export function datesInText(told: NoticeDates, leftOut: readonly NoticeDateKey[], text: string, reference = ""): NoticeDateKey[] {
  const found = new Set<NoticeDateKey>();
  for (const line of (reference ? text.replaceAll(reference, "") : text).split("\n")) {
    let from = 0;
    for (const match of line.matchAll(WRITTEN_DATE)) {
      const before = line.slice(from, match.index);
      from = match.index + match[0].length;
      const [day, month, year] = match[0].split(".").map((part) => part.trim());
      const onDay = NOTICE_DATE_KEYS.filter((key) => told[key] === `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`);
      const meant = dateMeant(before, onDay);
      if (meant) found.add(meant);
      else if (!OTHER_DATE_CUE.test(before)) for (const key of onDay) if (!leftOut.includes(key)) found.add(key);
    }
  }
  return NOTICE_DATE_KEYS.filter((key) => found.has(key));
}

/** The dates written out in a kept wording, each once: the same in every job's message, so the user is told of them. */
export const fixedDates = (text: DraftText): string[] => [...new Set(`${text.subject}\n${text.message}`.match(WRITTEN_DATE) ?? [])];

/**
 * The other way round: what a user wrote, with this shipment's values back as placeholders, to keep
 * as their wording. Only a value standing as a whole word goes back ("Eva" in "Evaluation" stays),
 * and a date two placeholders share (the ETA on the day of the planned delivery) goes back as the one the words
 * before it on its line name (28 Dec 2026, no. 30). Where they don't tell, it stays as written: see fixedDates.
 * With no paper missing here, the place that asks for them ({papers}) is kept after the facts, for a job that misses one.
 */
export function toTemplate(text: DraftText, values: DraftValues, withPapers = false): DraftText {
  const keysOf = new Map<string, (keyof DraftValues)[]>();
  for (const [key, value] of Object.entries(values) as [keyof DraftValues, string][]) {
    if (!value.trim()) continue;
    keysOf.set(value, [...(keysOf.get(value) ?? []), key]);
  }
  if (keysOf.size === 0) return { ...text };
  // The longest first, in one pass: a reference or the facts can hold the shorter values.
  const alternatives = [...keysOf.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`, "gu");
  const isDate = (key: keyof DraftValues): key is NoticeDateKey => (NOTICE_DATE_KEYS as readonly string[]).includes(key);
  // The words that lead up to a value: its line, from the last date or value on it ("Delivery" in a customer's name is no cue).
  const wordsBefore = (s: string, at: number) =>
    s.slice(s.lastIndexOf("\n", at - 1) + 1, at).replace(pattern, (value) => (keysOf.get(value)!.some(isDate) ? "\u0000" : "")).replace(WRITTEN_DATE, "\u0000").split("\u0000").pop()!;
  const back = (s: string) =>
    s.replace(pattern, (value: string, at: number) => {
      const keys = keysOf.get(value)!;
      const key = keys.length === 1 ? keys[0]! : keys.every(isDate) ? dateMeant(wordsBefore(s, at), keys) : null;
      return key ? `{${key}}` : value;
    });
  const message = back(text.message);
  const keepPapers = withPapers && !values.papers && !message.includes("{papers}");
  return { subject: back(text.subject), message: keepPapers ? message.replace("{facts}", "{facts}\n\n{papers}") : message };
}
