import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import type { Actor } from "../../../lib/rbac";
import { addWorkingDays } from "../../../lib/workingDays";
import type { TruckingApprovalAnswer, TruckingApprovalNote, TruckingApprovalNoteQueue, TruckingApprovalNoteView, TruckingApprovalQueue, TruckingApprovalRow, TruckingManagersApprovals } from "../interfaces/managers.interfaces";
import { exceptionLineText } from "../lib/avizaceRules";
import { ownCoverRefusal } from "../lib/cover";
import { proposalRefusal } from "../lib/avizaceRules";
import { BEFORE_PICKUP, lastPricedBy, marginAskedAt, marginFloorCzk, OWN_MARGIN, ownMargin } from "../lib/consignmentRules";
import { czHolidays } from "../lib/czHolidays";
import { formatDay } from "../lib/format";
import { approvalCounts, approvalRow, invoiceApprovalLevel, invoiceAsks, marginAnsweredAt, noteFor, sortedRows, type Answerer, type WaitingItem } from "../lib/managersApprovals";
import { gross } from "../lib/managersMoney";
import { isManager } from "../lib/roles";
import { userName } from "../lib/users";
import { approvalNoteRepository, type ApprovalNoteRecord } from "../repositories/approvalNote.repository";
import type { Tx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { answerEvents, priceEvents } from "../repositories/event.repository";
import { legRepository } from "../repositories/leg.repository";
import { tripRepository } from "../repositories/trip.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { consignmentService, type JudgedInWork } from "./consignment.service";
import { exceptionService } from "./exception.service";
import { haulierService } from "./haulier.service";
import { haulierInvoiceService } from "./haulierInvoice.service";
import { newHaulierCompanies } from "./newHaulierCompanies";
import { settingsService } from "./settings.service";
import { sharedInWork } from "./sharedInWork";
import { tariffService } from "./tariff.service";
import { tripService } from "./trip.service";
import { ANSWERED_SHOWN_DAYS, HAULIER_FIGURES_SHARED_SECONDS, PRICE_STARTS_WORKING_DAYS, managersLimits } from "../lib/managersLimits";
import { SharedReads } from "../lib/sharedReads";
import { haulierRepository } from "../repositories/haulier.repository";

// Trucking → Managers, the Approvals tab (Council Outlay 16, step 4). READ ONLY. There is no table of requests: what
// waits is worked out from the records each time, with the rules and the refusals of the actions themselves, so a row
// is here exactly while the server would still take its answer. Only the dispatcher's optional note is stored. A queue
// that cannot be read is null and named, never an empty one (D29).

const MAX_NOTE = 500;

/** The notices that ask a manager to record charges on a trip (D14: on the trip, which the row opens; cleared here when there are none). */
const CHARGES_NOTICES: readonly string[] = ["CANCELLED_AFTER_CONFIRM", "RETURNED_TO_SENDER"];

const NOT_READ = {
  holidays: "the company's holidays (counting only weekends and public holidays)",
  consignments: "the margins, the notices, the charges and the goods above cover",
  margin: "the margins",
  notice: "the notices and the charges",
  invoice: "the haulier invoices",
  claims: "the claims on the haulier invoices (who gave one up may not approve)",
  invoicesCut: "the newest haulier invoices (there are too many open ones to read at once: the ones that waited longest are listed)",
  haulier: "the hauliers",
  company: "the new companies of Company approval",
  buyPrice: "the buy prices",
  cover: "the goods above cover",
  exception: "the exceptions",
  managers: "which managers are at work today",
  answered: "the answers given",
} as const;

/** What the counts are made over besides the queues: one of them not read makes a count "at least" (countsAtLeast). */
const COUNTED_OVER: readonly string[] = [NOT_READ.consignments, NOT_READ.company, NOT_READ.claims, NOT_READ.invoicesCut];

/** Whether the counts are at least what they say: `nobody` is besides counted over who is at work today. */
export function countsAtLeast(queues: Record<string, unknown[] | null>, notKnown: readonly string[]): { yours: boolean; nobody: boolean } {
  const yours = Object.values(queues).includes(null) || notKnown.some((n) => COUNTED_OVER.includes(n));
  return { yours, nobody: yours || notKnown.includes(NOT_READ.managers) };
}

async function part<T>(name: string, notKnown: string[], read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    log.warn("trucking: managers approvals part not read", { part: name, error: err instanceof Error ? err.message : String(err) });
    notKnown.push(name);
    return null;
  }
}

const consignmentHref = (id: string) => `/trucking/consignments/${id}`;
/** A percentage past 100 either way says nothing the amount does not: the sell is next to nothing. */
const percentText = (p: number | null) => (p === null || Math.abs(p) > 100 ? "" : ` (${p} %)`);
const czk = (n: number) => `${Math.round(n).toLocaleString("en-GB")} CZK`;
const noteOf = (n: ApprovalNoteRecord | undefined): TruckingApprovalNote | undefined => n && { text: n.text, byName: n.byName, at: n.at.toISOString() };
/** The notes of the rows shown, by subject: notes are kept for good, so not every one the company wrote. */
const notesOf = async (companyId: string, queue: TruckingApprovalNoteQueue, subjectIds: readonly string[]): Promise<Map<string, ApprovalNoteRecord>> =>
  new Map((await approvalNoteRepository.listFor(companyId, queue, subjectIds)).map((n) => [n.subjectId, n]));
const names = (ids: readonly (string | null | undefined)[], nameOf: ReadonlyMap<string, string>) => [...new Set(ids.map((id) => (id && nameOf.get(id)) || "").filter(Boolean))].join(", ");

interface Days {
  today: string;
  next: string;
  holidays: string[];
}

interface NoteSubject {
  queue: TruckingApprovalNoteQueue;
  answeredAt: string | null;
  waits: () => Promise<{ since: Date; refusalFor: (person: Answerer) => string | null }>;
}

/** Why a person may not answer this margin: the own two checks of consignmentService.approveMargin and refuseMargin. */
function marginRefusalFor(c: TruckingConsignmentRecord, trip: TruckingTripRecord | null, events: Awaited<ReturnType<typeof priceEvents>>): (person: Answerer) => string | null {
  const priced = lastPricedBy(events, trip && !trip.cancelledAt ? trip.id : null);
  return (p) => (ownMargin(p.userId, c, trip) || priced.includes(p.userId) ? OWN_MARGIN : null);
}

/**
 * Every haulier waiting for its approval reads the whole Customer Database and every profile: shared for 5 minutes, as
 * the Cockpit's hauliers line is (managersCockpit.service haulierReads), not read on each minute's poll of the tab and
 * of every manager's bell. An approval, a block or another saved profile shows at once (the profiles' last change).
 */
const haulierQueueRead = new SharedReads<Awaited<ReturnType<typeof haulierService.waitingForApproval>>>(HAULIER_FIGURES_SHARED_SECONDS);
const haulierQueue = async (companyId: string, day: string, now: Date) =>
  (await haulierQueueRead.read(companyId, `${day} ${await haulierRepository.lastChange(companyId)}`, () => haulierService.waitingForApproval(companyId), now)).value;

/** For the tests. */
export const forgetHaulierQueue = (): void => haulierQueueRead.clear();

class TruckingManagersApprovalsService {
  async approvals(actor: Actor, now = new Date()): Promise<TruckingManagersApprovals> {
    const companyId = actor.companyID;
    const notKnown: string[] = [];
    const today = businessDay(now);
    const holidays = (await part(NOT_READ.holidays, notKnown, () => czHolidays(companyId, addDays(today, -21), addDays(today, 21), actor.userID))) ?? [];
    const days: Days = { today, next: addWorkingDays(today, 1, holidays), holidays };
    const people = await part(NOT_READ.managers, notKnown, () => this.people(actor, today));
    const nameOf = people?.nameOf ?? new Map<string, string>();

    // One after another, as the Cockpit's quiet lines: one manager must not hold the pool.
    const inWork = await part(NOT_READ.consignments, notKnown, () => sharedInWork(actor, undefined, now));
    const queues: Record<TruckingApprovalQueue, WaitingItem[] | null> = {
      margin: inWork && (await part(NOT_READ.margin, notKnown, () => this.margins(companyId, inWork, days, nameOf))),
      ...((inWork && (await part(NOT_READ.notice, notKnown, async () => this.notices(await this.noticesOf(companyId, inWork), inWork)))) ?? { notice: null, charges: null }),
      invoice: await part(NOT_READ.invoice, notKnown, () => this.invoices(actor, days, notKnown)),
      haulier: await part(NOT_READ.haulier, notKnown, () => this.hauliers(companyId, inWork, days, nameOf, now)),
      buyPrice: await part(NOT_READ.buyPrice, notKnown, () => this.buyPrices(companyId, days)),
      cover: inWork && (await part(NOT_READ.cover, notKnown, () => this.covers(companyId, inWork, days, nameOf))),
      exception: await part(NOT_READ.exception, notKnown, () => this.exceptions(actor, inWork)),
    };
    // A new haulier company waits for Company approval first; one decision, here or on Sales → Managers (D27).
    const companies = await part(NOT_READ.company, notKnown, () => this.companies());
    if (companies && queues.haulier) queues.haulier = [...companies, ...queues.haulier];
    const answered = await part(NOT_READ.answered, notKnown, () => this.answered(companyId, now));

    const reader: Answerer = { userId: actor.userID, role: actor.role };
    const shown = Object.fromEntries(
      Object.entries(queues).map(([queue, items]) => [queue, items && sortedRows(items.map((i) => approvalRow(i, reader, people?.present ?? null)))]),
    ) as Record<TruckingApprovalQueue, TruckingApprovalRow[] | null>;
    return { asOf: (inWork?.at ?? now).toISOString(), limits: managersLimits(), queues: shown, ...approvalCounts(shown), countsAtLeast: countsAtLeast(shown, notKnown), answered, notKnown };
  }

  /** The managers at work today (the reader among them) and everybody's name. */
  private async people(actor: Actor, today: string): Promise<{ present: Answerer[]; nameOf: Map<string, string> }> {
    const [users, { absences }] = await Promise.all([companyUsersWithRoles(), auth.absencesList({ since: today })]);
    const away = new Set(absences.filter((a) => a.fromDate <= today && a.toDate >= today).map((a) => a.userId));
    const present = users.filter((u) => isManager(u.role) && !away.has(u.id)).map((u) => ({ userId: u.id, role: u.role }));
    // Reading this, they are here: also a superadmin of another company, who is in no list of this one.
    if (isManager(actor.role) && !present.some((p) => p.userId === actor.userID)) present.push({ userId: actor.userID, role: actor.role });
    return { present, nameOf: new Map(users.map((u) => [u.id, u.displayName || u.email])) };
  }

  private async margins(companyId: string, { judged }: JudgedInWork, days: Days, nameOf: ReadonlyMap<string, string>): Promise<WaitingItem[]> {
    const waiting = judged.flatMap((j) => j.signals.filter((s) => s.kind === "margin_below_floor").map((s) => ({ item: j.item, urgent: s.urgent })));
    if (!waiting.length) return [];
    const items = waiting.map((w) => w.item);
    const ids = items.map((i) => i.id);
    const [stored, events, notes, { marginFloor }] = await Promise.all([
      consignmentRepository.findMany(companyId, ids),
      priceEvents(companyId, ids),
      notesOf(companyId, "margin", ids),
      settingsService.get(companyId),
    ]);
    const trips = await tripRepository.findMany(companyId, stored.map((c) => c.tripId).filter((id): id is string => !!id));
    return waiting.flatMap(({ item: i, urgent }): WaitingItem[] => {
      const c = stored.find((x) => x.id === i.id);
      if (!c) return [];
      const trip = trips.find((t) => t.id === c.tripId) ?? null;
      const own = events.filter((e) => e.consignmentId === c.id);
      const liveTrip = trip && !trip.cancelledAt ? trip : null;
      const refusalFor = marginRefusalFor(c, trip, own);
      const refused = c.marginRefusal;
      return [
        {
          id: `margin:${c.id}`,
          ref: c.ref,
          who: c.customerName,
          text: `Margin ${i.marginCzk === null ? "not known" : czk(i.marginCzk)}${percentText(i.marginPercent)}, below the floor · pick-up ${formatDay(i.pickupDate)}${refused ? ` · refused before by ${refused.byName || "a manager"}${refused.marginCzk === null ? "" : ` at ${czk(refused.marginCzk)}`}: “${refused.reason}”` : ""}`,
          by: names([c.createdByUserId, trip?.createdByUserId], nameOf),
          since: marginAskedAt(c, liveTrip, own).toISOString(),
          level: urgent ? "urgent" : "attention",
          note: noteFor(noteOf(notes.get(c.id)), marginAnsweredAt(c)),
          amount: null,
          href: consignmentHref(c.id),
          act: { kind: "margin", id: c.id, key: "" },
          margin: { sellCzk: i.sellCzk, buyCzk: i.buyCzk, buyReal: i.buyReal, marginCzk: i.marginCzk, marginPercent: i.marginPercent, floorCzk: marginFloorCzk(i.sellCzk, marginFloor), haulier: i.haulierName ?? "" },
          refusalFor,
        },
      ];
    });
  }

  private noticesOf(companyId: string, { judged }: JudgedInWork) {
    return consignmentRepository.findMany(companyId, judged.filter((j) => j.signals.some((s) => s.kind === "notice")).map((j) => j.item.id));
  }

  /** The notices only a manager clears, and apart from them those that ask for a cancelled or returned trip's charges. */
  private notices(stored: Awaited<ReturnType<TruckingManagersApprovalsService["noticesOf"]>>, { judged }: JudgedInWork): { notice: WaitingItem[]; charges: WaitingItem[] } {
    const all = stored.flatMap((c) =>
      (c.notices ?? []).map((n) => {
        const charges = CHARGES_NOTICES.includes(n.code);
        const tripId = n.key.startsWith("cancel-charges:") ? n.key.slice("cancel-charges:".length) : judged.find((j) => j.item.id === c.id)?.item.tripId;
        const item: WaitingItem = {
          id: `notice:${c.id}:${n.key}`,
          ref: c.ref,
          who: c.customerName,
          text: n.text,
          by: "",
          since: n.at,
          level: "attention",
          note: null,
          amount: null,
          href: charges && tripId ? `/trucking/trips/${tripId}` : consignmentHref(c.id),
          act: { kind: "notice", id: c.id, key: n.key },
        };
        return { charges, item };
      }),
    );
    return { notice: all.filter((x) => !x.charges).map((x) => x.item), charges: all.filter((x) => x.charges).map((x) => x.item) };
  }

  private async invoices(actor: Actor, days: Days, notKnown: string[]): Promise<WaitingItem[]> {
    const { waiting, claimsRead, cut } = await haulierInvoiceService.waitingForApproval(actor);
    if (!claimsRead) notKnown.push(NOT_READ.claims);
    if (cut) notKnown.push(NOT_READ.invoicesCut);
    return waiting.map(({ invoice: i, first, refusalFor }) => ({
      id: `invoice:${i.id}`,
      ref: i.invoiceNumber,
      who: i.haulierName,
      text: `${i.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice"}: ${invoiceAsks(i)}${i.dueDate ? ` · due ${formatDay(i.dueDate)}` : ""}`,
      by: i.createdBy,
      since: i.createdAt,
      level: invoiceApprovalLevel(i, days.today, days.holidays),
      note: null,
      // What is paid, as the Money tab has it: with VAT, a credit note taking off (Owl Council 4, F9).
      amount: { value: gross(i).amount, currency: i.currency, withVat: true },
      href: `/trucking/haulier-invoices/${i.id}`,
      first,
      refusalFor,
    }));
  }

  private async hauliers(companyId: string, inWork: JudgedInWork | null, days: Days, nameOf: ReadonlyMap<string, string>, now: Date): Promise<WaitingItem[]> {
    // On a truck that picks up by the next working day.
    const soon = new Set((inWork?.judged ?? []).filter((j) => BEFORE_PICKUP.includes(j.item.status) && j.item.pickupDate <= days.next).map((j) => inWork!.haulierOf.get(j.item.id)));
    return (await haulierQueue(companyId, days.today, now)).map((h) => ({
      id: `haulier:${h.customerId}`,
      ref: h.name,
      who: "",
      text: `${h.isNew ? "Never approved: kept off trips until it is" : `Changed since the approval: ${h.changed.join(", ")}`}${soon.has(h.customerId) ? " · on a trip picking up by the next working day" : ""}`,
      by: names(h.preparers, nameOf),
      since: h.since,
      level: soon.has(h.customerId) ? "urgent" : null,
      note: null,
      amount: null,
      href: `/trucking/hauliers/${h.customerId}`,
      first: h.missing,
      refusalFor: h.refusalFor,
    }));
  }

  private async companies(): Promise<WaitingItem[]> {
    return (await newHaulierCompanies()).map((a) => ({
        id: `company:${a.threadId}`,
        ref: a.companyName,
        who: "",
        text: "Company approval first: the same request as on Sales → Managers. Its haulier profile is approved after it",
        by: a.requestedBy,
        since: a.requestedAt || null,
        level: "attention",
        note: null,
        amount: null,
        href: "/sales/managers?tab=approvals",
        act: { kind: "company", id: a.threadId, key: "" },
      }),
    );
  }

  private async buyPrices(companyId: string, days: Days): Promise<WaitingItem[]> {
    const soon = addWorkingDays(days.today, PRICE_STARTS_WORKING_DAYS, days.holidays);
    return (await tariffService.buyRisesWaiting(companyId)).map((b) => ({
      id: `buyPrice:${b.versionId}`,
      ref: b.name,
      who: b.haulierName,
      text: `${b.rise.join("; ")} · valid from ${formatDay(b.validFrom)}`,
      by: b.createdBy,
      since: b.createdAt,
      level: b.validFrom < days.today ? "urgent" : b.validFrom <= soon ? "attention" : null,
      note: null,
      amount: null,
      href: `/trucking/tariffs/${b.tariffId}/versions/${b.versionId}#compare`,
      refusalFor: b.refusalFor,
    }));
  }

  private async covers(companyId: string, { judged }: JudgedInWork, days: Days, nameOf: ReadonlyMap<string, string>): Promise<WaitingItem[]> {
    const ftl = judged.filter((j) => j.item.scope === "FTL" && BEFORE_PICKUP.includes(j.item.status)).flatMap((j) => (j.item.tripId ? [j.item.tripId] : []));
    // Every truck an LTL consignment still has ahead of it: the list row names the first only.
    const legs = await legRepository.forConsignments(companyId, judged.filter((j) => j.item.scope === "LTL").map((j) => j.item.id));
    const tripIds = [...ftl, ...legs.flatMap((l) => (l.status === "PLANNED" && l.tripId ? [l.tripId] : []))];
    const waiting = await tripService.coverWaiting(companyId, tripIds);
    const notes = await notesOf(companyId, "cover", waiting.map((w) => w.trip.id));
    return waiting.map(({ trip, carried, cover }) => ({
      id: `cover:${trip.id}`,
      ref: trip.ref,
      who: trip.haulierName,
      text: `Goods of ${czk(cover.goodsCzk ?? 0)} against a cover of ${czk(cover.limitCzk ?? 0)}${cover.insuranceEnds ? ` (its insurance ends ${formatDay(cover.insuranceEnds)})` : ""}: the order is held · pick-up ${formatDay(trip.plannedPickupDate)}`,
      by: names([trip.createdByUserId, ...carried.map((c) => c.createdByUserId)], nameOf),
      since: trip.createdAt.toISOString(),
      level: trip.plannedPickupDate <= days.next ? "urgent" : "attention",
      note: noteFor(noteOf(notes.get(trip.id)), trip.coverRelease?.at),
      amount: null,
      href: `/trucking/trips/${trip.id}`,
      // releaseCover's own check.
      refusalFor: (p) => ownCoverRefusal(p.role, p.userId, trip, carried),
    }));
  }

  /**
   * Every open exception: to decide first, then the decided ones still to be closed. How urgent is the Cockpit's own
   * signal of that exception - not of another one on the same consignment.
   */
  private async exceptions(actor: Actor, inWork: JudgedInWork | null): Promise<WaitingItem[]> {
    const signalOf = new Map(
      (inWork?.judged ?? []).flatMap((j) => j.signals.flatMap((s) => ((s.kind === "failed_delivery" || s.kind === "exception_open") && s.exceptionId ? [[s.exceptionId, s] as const] : []))),
    );
    // With a change that waits for a second manager: also of an exception closed since (Owl Council 4, K21).
    const open = await exceptionService.list(actor, { open: true, orProposed: true });
    // Two alike on one consignment are told apart: the what, the cause and the decision the same (Owl Council 4, m12).
    const alike = (e: (typeof open)[number]) => open.filter((x) => x.consignmentId === e.consignmentId && x.kind === e.kind && x.cause === e.cause && x.decision === e.decision).sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // as the queue: the oldest first
    return open.map((e) => {
      const same = alike(e);
      const signal = signalOf.get(e.id);
      const { proposal } = e;
      const decided = e.decision !== "PENDING" && !proposal;
      return {
        id: `exception:${e.id}`,
        ref: e.consignmentRef,
        who: e.customerName,
        text: `${exceptionLineText(e)} · cause: ${CAUSE_TEXT[e.cause]}${proposal ? ` · ${proposal.by} decided: ${proposal.text} — a second manager confirms it` : decided ? ` · decided: ${DECISION_TEXT[e.decision]}, to be closed` : ""}${same.length > 1 ? ` · ${same.indexOf(e) + 1} of ${same.length} alike${e.description ? `: ${e.description.slice(0, 200)}` : ""}` : ""}`,
        by: proposal ? proposal.by : e.createdBy,
        since: proposal ? proposal.at : e.createdAt,
        level: signal?.urgent ? "urgent" : signal || proposal ? "attention" : null,
        note: null,
        amount: e.amount ? { value: e.amount, currency: e.currency } : null,
        href: consignmentHref(e.consignmentId),
        decided,
        refusalFor: (p) => proposal && proposalRefusal(p.role, p.userId, proposal),
      };
    });
  }

  private async answered(companyId: string, now: Date): Promise<TruckingApprovalAnswer[]> {
    const events = await answerEvents(companyId, new Date(now.getTime() - ANSWERED_SHOWN_DAYS * 86_400_000));
    return events.map((e) => ({
      id: e.id,
      title: e.payload.answer!.title,
      reason: e.payload.reason ?? "",
      byName: e.byName,
      at: e.at.toISOString(),
      href: e.payload.answer!.href,
      handlersNotTold: !!e.payload.answer!.handlersUnread,
    }));
  }

  // ---- the optional note (D15) -------------------------------------------------------------------

  /**
   * Any user of the company reads and writes it; the consignment or the trip has to be the company's own. With when the
   * last answer was given: a note written before it was for that one (noteFor).
   */
  private async subject(companyId: string, queue: unknown, id: string): Promise<NoteSubject> {
    if (queue === "margin") {
      const { c, trip } = await consignmentService.load(companyId, id);
      return {
        queue,
        answeredAt: marginAnsweredAt(c),
        waits: async () => {
          const own = await priceEvents(companyId, [c.id]);
          return { since: marginAskedAt(c, trip && !trip.cancelledAt ? trip : null, own), refusalFor: marginRefusalFor(c, trip, own) };
        },
      };
    }
    if (queue === "cover") {
      const trip = await tripService.load(companyId, id);
      return {
        queue,
        answeredAt: trip.coverRelease?.at ?? null,
        waits: async () => {
          const carried = await tripService.carriedBy(companyId, trip);
          return { since: trip.createdAt, refusalFor: (p) => ownCoverRefusal(p.role, p.userId, trip, carried) };
        },
      };
    }
    throw APIError.invalidArgument("A note is for a margin or for goods above the cover");
  }

  /** The note that stands, since when it waits and which managers at work today may answer it: what whoever booked it asks (Owl Council 4, step 4). */
  async noteView(actor: Actor, queue: unknown, id: string): Promise<TruckingApprovalNoteView> {
    const about = await this.subject(actor.companyID, queue, id);
    const [found, { since, refusalFor }, people] = await Promise.all([
      approvalNoteRepository.find(actor.companyID, about.queue, id),
      about.waits(),
      part(NOT_READ.managers, [], () => this.people(actor, businessDay(new Date()))),
    ]);
    const able = people && people.present.filter((p) => refusalFor(p) === null);
    return {
      note: noteFor(noteOf(found ?? undefined), about.answeredAt),
      standing: { since: since.toISOString(), canAnswer: able && able.map((p) => people.nameOf.get(p.userId) ?? "").filter(Boolean), nobodyHere: !!able && !able.length },
    };
  }

  /** The note that stands, as the Approvals tab shows it: null for one taken back or written before the last answer. */
  async note(actor: Actor, queue: unknown, id: string): Promise<TruckingApprovalNote | null> {
    const about = await this.subject(actor.companyID, queue, id);
    return noteFor(noteOf((await approvalNoteRepository.find(actor.companyID, about.queue, id)) ?? undefined), about.answeredAt);
  }

  async saveNote(actor: Actor, queue: unknown, id: string, text: unknown): Promise<TruckingApprovalNote | null> {
    const about = await this.subject(actor.companyID, queue, id);
    const value = typeof text === "string" ? text.trim() : "";
    if (value.length > MAX_NOTE) throw APIError.invalidArgument(`The note can be at most ${MAX_NOTE} characters long`);
    const note = { text: value, byUserId: actor.userID || null, byName: await userName(actor.userID) };
    // Written after a refusal, the note is the question asked again (Owl Council 4, F7): written in the same transaction
    // as the ask, so the margin is never back in the queue without the note that asked.
    const save = (tx: Tx) => approvalNoteRepository.save(actor.companyID, about.queue, id, note, tx);
    const asked = about.queue === "margin" && !!value && (await consignmentService.askMarginAgain(actor, id, value, save));
    if (!asked) await approvalNoteRepository.save(actor.companyID, about.queue, id, note);
    return this.note(actor, about.queue, id);
  }
}

const CAUSE_TEXT = { CUSTOMER: "the customer", HAULIER: "the haulier", US: "us", UNKNOWN: "not known" } as const;
const DECISION_TEXT = { CHARGE_CUSTOMER: "charged to the customer", CLAIM_HAULIER: "claimed from the haulier", ABSORB: "absorbed", PENDING: "" } as const;

export const truckingManagersApprovalsService = new TruckingManagersApprovalsService();
