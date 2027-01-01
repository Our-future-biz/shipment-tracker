// The messages to a sailing's customers (Council Outlay 19, S3, S4): one per customer, with all of their ticked shipments in
// it, in the customer's language. The app sends nothing: the text is copied or opened in the user's mail program. Pure.

import type { SailingNoticeKind } from "@/hooks/useCoLoadingServices";
import type { interfaces } from "@/lib/api/client";
import { CLOSING, DEPARTING, fillDraft, NO_CONTACT, numberIn, OPENING, standardDraft, WAITING_LEADS, type DraftText, type NoticeLanguage, type WaitsAfter } from "@/lib/customerDraft";
import { formatDate } from "@/lib/date";
import { sailingTitle } from "@/lib/sailingWords";
import { shipmentEmailSubject } from "@/lib/shipmentEmailSubject";
import { routeOf } from "./schedule";
import { carrierEta, cutoffText } from "./sailings";

type Shipment = interfaces.MessageShipment;
type Sailing = interfaces.MessageSailing;

/** One customer's message: who it goes to, and the shipments it is about. */
export interface MessageGroup {
  key: string;
  /** "" for a shipment with no customer on it. */
  name: string;
  /** The overseas agent it is told in place of, when it is the consignee; "" for a customer. */
  agent: string;
  /** What the Customer Database says; null while not known. */
  language: NoticeLanguage | null;
  /** The addresses, comma-separated as a mail program takes them; "" when none is known. */
  to: string;
  /** The name it greets; "" when there is none, or more than one person. */
  contact: string;
  shipments: Shipment[];
}

const distinct = (values: readonly string[]): string[] => [...new Map(values.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()];

/** The ticked shipments by whom they are told to: the company, else the name typed on them. One with no name at all stands alone. In the order of the job numbers. */
export function messageGroups(shipments: readonly Shipment[]): MessageGroup[] {
  const byKey = new Map<string, Shipment[]>();
  for (const s of shipments) {
    const name = s.recipient.name.trim().toLowerCase();
    const key = s.recipient.id ? `id:${s.recipient.id}` : name ? `name:${name}` : `shipment:${s.shipmentId}`;
    byKey.set(key, [...(byKey.get(key) ?? []), s]);
  }
  return [...byKey].map(([key, own]) => {
    const people = distinct(own.map((s) => s.contact?.name ?? ""));
    const { language } = own[0]!.recipient;
    return {
      key,
      name: own[0]!.recipient.name,
      agent: distinct(own.map((s) => s.recipient.agent ?? "")).join(", "),
      language: language === "cs" || language === "en" ? language : null,
      to: distinct(own.map((s) => s.contact?.email ?? "")).join(", "),
      contact: people.length === 1 ? people[0]! : "",
      shipments: own,
    };
  });
}

/** What an ETA is, for a message: the day, whether it has arrived, and the day at the hub. */
export interface MessageArrival {
  eta: string | null;
  arrived: boolean;
  atHub: string | null;
}

/**
 * The arrival a message gives: the day it arrived, else the one the sailing's Master Job holds, as the schedule gives it. Without
 * one, a shipment that is to go on another sailing, was just booked or whose sailing moved takes the day worked out for that sailing - its
 * own may still be the old one; for the others its own goes first. A day before the departure is no arrival.
 */
export function messageArrival(kind: SailingNoticeKind, s: Shipment, sailing: Sailing | null): MessageArrival {
  if (s.actualArrival) return { eta: s.actualArrival, arrived: true, atHub: s.etaWarehouse && s.etaWarehouse >= s.actualArrival ? s.etaWarehouse : null };
  const masterJob = sailing?.masterJobArrival;
  const carrier = masterJob?.actualArrival || carrierEta(masterJob, sailing?.departureDate);
  if (carrier) return { eta: carrier, arrived: !!masterJob?.actualArrival, atHub: masterJob?.availableAtHub ?? null };
  const leaves = s.actualDeparture ?? sailing?.departureDate ?? null;
  const own = s.estimatedArrival && (!leaves || s.estimatedArrival >= leaves) ? { eta: s.estimatedArrival, arrived: false, atHub: s.etaWarehouse && s.etaWarehouse >= s.estimatedArrival ? s.etaWarehouse : null } : null;
  const worked = sailing?.etaPort ? { eta: sailing.etaPort, arrived: false, atHub: sailing.availableAtHub ?? null } : null;
  const byPlan = kind === "booking_confirmed" || kind === "rolled" || (kind === "dates_changed" && !!s.departureMoved);
  return (byPlan ? (worked ?? own) : (own ?? worked)) ?? { eta: null, arrived: false, atHub: null };
}

const FACTS = {
  en: { sailing: "Sailing", route: "Route", cutoff: "Cargo in by", documents: "Documents by", etd: "ETD", atd: "ATD", eta: "ETA", ata: "ATA", hub: "Available at hub", deliver: "Please deliver the cargo to:", planned: "Planned dates; they may change with the carrier.", reference: "Shipment", cargo: "Cargo", colli: "colli", of: "of" },
  cs: { sailing: "Spoj", route: "Trasa", cutoff: "Náklad do", documents: "Dokumenty do", etd: "ETD", atd: "ATD", eta: "ETA", ata: "ATA", hub: "V hubu od", deliver: "Náklad prosím doručte na adresu:", planned: "Plánovaná data, dopravce je může změnit.", reference: "Zásilka", cargo: "Náklad", colli: "ks", of: "z" },
} as const satisfies Record<NoticeLanguage, Record<string, string>>;

/** Off its sailing and on no other yet (Council Outlay 19, K14): no sailing, and no dates, to give. */
const isUnplaced = (kind: SailingNoticeKind, s: Shipment): boolean => kind === "rolled" && !s.sailingId;
const noSailingToName = (kind: SailingNoticeKind, s: Shipment): boolean => kind === "left_behind" || isUnplaced(kind, s);
/** Why those that wait do: "cancelled" only when every one of them lost its sailing that way - one moved on and taken off since did not. */
const waitsFor = (unplaced: readonly Shipment[]): WaitsAfter => (unplaced.every((s) => s.sailingCancelled) ? "cancelled" : "taken_off");

/** What is said first to a customer with several shipments that wait for another sailing: all of them, or some beside those moved. One alone: lib/customerDraft WAITING_LEADS. */
const WAITING_MANY: Record<WaitsAfter, Record<"all" | "some", Record<NoticeLanguage, string>>> = {
  cancelled: {
    all: {
      en: "We are sorry to inform you that the planned sailing of your shipments has been cancelled. We will let you know the new sailing.",
      cs: "omlouváme se, plánovaný odjezd Vašich zásilek byl zrušen. O novém odjezdu Vás budeme informovat.",
    },
    some: {
      en: "We are sorry to inform you that the planned sailing of your shipments has been cancelled. Where the new sailing is known, it is given below; we will let you know the others.",
      cs: "omlouváme se, plánovaný odjezd Vašich zásilek byl zrušen. Kde je nový odjezd známý, uvádíme jej níže; o ostatních Vás budeme informovat.",
    },
  },
  taken_off: {
    all: {
      en: "We are sorry to inform you that your shipments will not go on the planned sailing. We will let you know the new sailing.",
      cs: "omlouváme se, Vaše zásilky neodjedou plánovaným odjezdem. O novém odjezdu Vás budeme informovat.",
    },
    some: {
      en: "We are sorry to inform you that your shipments will not go on the planned sailing. Where the new sailing is known, it is given below; we will let you know the others.",
      cs: "omlouváme se, Vaše zásilky neodjedou plánovaným odjezdem. Kde je nový odjezd známý, uvádíme jej níže; o ostatních Vás budeme informovat.",
    },
  },
};

type Lead = { subject: string; one: string; many: string };
/** What each message says first, of one shipment and of several. One shipment's other messages are worded as Tell the customer words them. */
const LEADS: Record<SailingNoticeKind, Record<NoticeLanguage, Lead>> = {
  booking_confirmed: {
    en: { subject: "booking confirmed", one: "We confirm the booking of your shipment {reference}.", many: "We confirm the booking of your shipments:" },
    cs: { subject: "potvrzení rezervace", one: "potvrzujeme rezervaci Vaší zásilky {reference}.", many: "potvrzujeme rezervaci Vašich zásilek:" },
  },
  sailed: {
    en: { subject: "sailed", one: "", many: "Your shipments have sailed:" },
    cs: { subject: "zásilky odpluly", one: "", many: "Vaše zásilky odpluly:" },
  },
  rolled: {
    en: { subject: "moved to a later sailing", one: "", many: "We are sorry to inform you that your shipments have been moved to a later sailing:" },
    cs: { subject: "přesun na pozdější odjezd", one: "", many: "omlouváme se, Vaše zásilky byly přesunuty na pozdější odjezd:" },
  },
  left_behind: {
    en: { subject: "not loaded", one: "", many: "We are sorry to inform you that your shipments were not loaded on the planned sailing. We will let you know the new sailing." },
    cs: { subject: "zásilky nebyly naloženy", one: "", many: "omlouváme se, Vaše zásilky nebyly naloženy na plánovaný odjezd. O novém odjezdu Vás budeme informovat." },
  },
  dates_changed: {
    en: { subject: "new sailing dates", one: "", many: "The sailing dates of your shipments have changed. The new dates:" },
    cs: { subject: "změna termínu odjezdu", one: "", many: "termíny odjezdu Vašich zásilek se změnily. Nové termíny:" },
  },
};

const waitingLead = (unplaced: readonly Shipment[], of: number, language: NoticeLanguage): Lead => {
  const { subject, lead } = WAITING_LEADS[waitsFor(unplaced)][language];
  return { subject, one: lead, many: WAITING_MANY[waitsFor(unplaced)][unplaced.length === of ? "all" : "some"][language] };
};

const lines = (facts: readonly (readonly [string, string])[]): string => facts.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");

const cargoOf = (s: Shipment, language: NoticeLanguage): string => {
  const n = numberIn[language];
  // Loaded in part: how much of it went, in colli - its weight and volume are the whole shipment's.
  if (s.loadedColli) return `${n(s.loadedColli)} ${FACTS[language].of} ${n(s.colli)} ${FACTS[language].colli}`;
  return [s.colli > 0 ? `${n(s.colli)} ${FACTS[language].colli}` : "", s.weightKg > 0 ? `${n(s.weightKg)} kg` : "", s.volumeCbm > 0 ? `${n(s.volumeCbm)} m³` : ""].filter(Boolean).join(", ");
};

/** What the sailing brings to a shipment's message: its dates, and for a booking where the cargo goes and by when. A cargo left behind has no sailing to name. */
function sailingFacts(kind: SailingNoticeKind, s: Shipment, sailing: Sailing | null, language: NoticeLanguage): string {
  const words = FACTS[language];
  const route = (sailing && routeOf(sailing)) || [s.pol, s.pod].filter(Boolean).join(" → ");
  if (noSailingToName(kind, s)) return lines([[words.route, route]]);
  const booking = kind === "booking_confirmed";
  const { eta, arrived, atHub } = messageArrival(kind, s, sailing);
  const left = s.actualDeparture ?? (kind === "sailed" ? sailing?.departureDate : null);
  const facts = lines([
    [words.sailing, sailing ? sailingTitle(sailing) : ""],
    [words.route, route],
    [words.cutoff, booking ? cutoffText(sailing?.cutoffDate, sailing?.cutoffTime, formatDate) : ""],
    [words.documents, booking ? cutoffText(sailing?.docsCutoffDate, sailing?.docsCutoffTime, formatDate) : ""],
    left ? [words.atd, formatDate(left)] : [words.etd, formatDate(sailing?.departureDate)],
    [arrived ? words.ata : words.eta, formatDate(eta)],
    [words.hub, formatDate(atHub)],
  ]);
  const deliverTo = booking ? (sailing?.deliverTo ?? "").trim() : "";
  return [facts, deliverTo && `${words.deliver}\n${deliverTo}`, kind !== "sailed" && !arrived && (sailing?.departureDate || eta) ? words.planned : ""].filter(Boolean).join("\n\n");
}

const sailingOf = (s: Shipment, sailings: readonly Sailing[]): Sailing | null => sailings.find((x) => x.id === s.sailingId) ?? null;

/** The shipments of a message, each on a line, with what their sailing says under them: said once for those it is the same for. */
function severalFacts(kind: SailingNoticeKind, shipments: readonly Shipment[], sailings: readonly Sailing[], language: NoticeLanguage): string {
  const bySailing = new Map<string, string[]>();
  for (const s of shipments) {
    const facts = sailingFacts(kind, s, sailingOf(s, sailings), language);
    const cargo = cargoOf(s, language);
    bySailing.set(facts, [...(bySailing.get(facts) ?? []), `- ${shipmentEmailSubject(s) || FACTS[language].reference}${cargo ? `: ${cargo}` : ""}`]);
  }
  return [...bySailing].map(([facts, own]) => [own.join("\n"), facts].filter(Boolean).join("\n\n")).join("\n\n");
}

/** The references in a subject: up to three are named, more are counted. */
const subjectReferences = (shipments: readonly Shipment[], language: NoticeLanguage): string =>
  shipments.length <= 3 ? shipments.map((s) => s.jobNumber).filter(Boolean).join(", ") : language === "cs" ? `Počet zásilek: ${shipments.length}` : `${shipments.length} shipments`;

/**
 * A customer's message, filled in. `own`: the user's kept wording of this kind for one shipment (Tell the customer), taken when
 * the message is about one; a booking is confirmed from here only, so it has none.
 */
export function messageOf(kind: SailingNoticeKind, group: MessageGroup, sailings: readonly Sailing[], language: NoticeLanguage, sender: string, own?: DraftText): DraftText {
  const [first] = group.shipments;
  const one = group.shipments.length === 1;
  const unplaced = group.shipments.filter((s) => isUnplaced(kind, s));
  const lead = unplaced.length === 0 ? LEADS[kind][language] : waitingLead(unplaced, group.shipments.length, language);
  const sailing = sailingOf(first!, sailings);
  const arrival = messageArrival(kind, first!, sailing);
  const words = FACTS[language];
  const day = (d: string | null | undefined) => (noSailingToName(kind, first!) ? "" : formatDate(d));
  const wording: DraftText = one && kind !== "booking_confirmed" && unplaced.length === 0 ? (own ?? standardDraft(kind, language)) : { subject: `{reference} · ${lead.subject}`, message: `${OPENING[language]}\n\n${one ? lead.one : lead.many}\n\n{facts}\n\n${CLOSING[language]}` };
  return fillDraft(wording, {
    contact: group.contact || NO_CONTACT[language],
    reference: one ? shipmentEmailSubject(first!) : subjectReferences(group.shipments, language),
    eta: day(arrival.eta),
    warehouse: day(arrival.atHub),
    delivery: "",
    papers: "",
    facts: one ? [lines([[words.cargo, cargoOf(first!, language)]]), sailingFacts(kind, first!, sailing, language)].filter(Boolean).join("\n") : severalFacts(kind, group.shipments, sailings, language),
    sender,
    sailing: sailing ? [sailingTitle(sailing), sailing.departureDate ? `${DEPARTING[language]} ${formatDate(sailing.departureDate)}` : ""].filter(Boolean).join(", ") : "",
  });
}

/** What is sent with the recording of a written message: who each shipment's went to, and the ETA it gives - one the user took out of the text is not recorded. */
export function toldOf(kind: SailingNoticeKind, group: MessageGroup, sailings: readonly Sailing[], text: string): { shipmentId: string; party: string; eta?: string }[] {
  return group.shipments.map((s) => {
    const { eta } = messageArrival(kind, s, sailingOf(s, sailings));
    return { shipmentId: s.shipmentId, party: s.recipient.party, ...(!noSailingToName(kind, s) && eta && text.includes(formatDate(eta)) ? { eta } : {}) };
  });
}

const apart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) >= 3 * 86_400_000;

/** What to look at before the messages go out, in words: the service says nothing of where to deliver, a sailing without its dates, a shipment that holds another ETA than its message gives. */
export function messageRemarks(kind: SailingNoticeKind, shipments: readonly Shipment[], sailings: readonly Sailing[]): string[] {
  const remarks: string[] = [];
  if (kind === "left_behind") return remarks;
  const used = sailings.filter((x) => shipments.some((s) => s.sailingId === x.id));
  if (kind === "booking_confirmed") {
    if (used.some((x) => !x.deliverTo.trim())) remarks.push("The service does not say where the cargo is delivered to, so the messages leave it out: a manager sets it in the service's Settings, under Deliver cargo to.");
    for (const x of used) if (!x.cutoffDate) remarks.push(`${sailingTitle(x)} has no cut-off, so the messages give none.`);
  }
  for (const x of used) if (!x.departureDate) remarks.push(`${sailingTitle(x)} has no departure date, so the messages give none.`);
  for (const s of shipments) if (s.loadedColli) remarks.push(`${s.jobNumber}: only ${s.loadedColli} of ${s.colli} colli were loaded, and the message gives that many. Add when the rest follows, if it is known.`);
  const nowhere = shipments.filter((s) => !s.sailingId);
  if (nowhere.length > 0) remarks.push(`${nowhere.map((s) => s.jobNumber).join(", ")}: on no sailing now, so the message names none.`);
  const differ = shipments.filter((s) => !isUnplaced(kind, s)).filter((s) => {
    const { eta } = messageArrival(kind, s, sailingOf(s, sailings));
    return !!eta && !!s.estimatedArrival && !s.actualArrival && apart(eta, s.estimatedArrival);
  });
  if (differ.length > 0) remarks.push(`${differ.map((s) => `${s.jobNumber} (${formatDate(s.estimatedArrival)})`).join(", ")}: ${differ.length === 1 ? "the shipment holds" : "the shipments hold"} another ETA than the message gives. Bring the dates in line on Linked shipments.`);
  return remarks;
}
