import { APIError } from "encore.dev/api";
import { inTx, type Tx } from "../db/db";
import { exceptionRepository } from "../repositories/exception.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { legRepository } from "../repositories/leg.repository";
import { tripRepository } from "../repositories/trip.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import { appendEvent } from "../repositories/event.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { ClaimTargetKind, TruckingExceptionRecord } from "../schemas/avizace.schema";
import type { DeliveryException, DeliveryExceptionListItem, ExceptionKind } from "../interfaces/avizace.interfaces";
import type { TariffScope } from "../interfaces/interfaces";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import {
  aboveSecondLimit,
  cleanDecision,
  cleanNextStep,
  nextStepText,
  proposalRefusal,
  secondManagerAboveCzk,
  EXTRA_KINDS,
  cleanException,
  EXCEPTION_KINDS,
  EXCEPTION_LABEL,
  exceptionItem,
  exceptionLineText,
  freeMinutesFor,
  noShowChoiceNeeded,
  NO_SHOW_NOBODY,
  NO_SHOW_RECORDED,
  waitingCharge,
  type CleanDecision,
  type DecisionInput,
  type ExceptionProposal,
  type ExceptionInput,
} from "../lib/avizaceRules";
import { buyCosts, exceptionCosts } from "../lib/truckingLinks";
import { exceptionNoticeOf } from "../lib/exceptionNotice";
import type { TripExtra } from "../lib/tripCharges";
import { checkUpload } from "../lib/truckingFiles";
import { isManager } from "../lib/roles";
import { cleanPromiseCause, promiseIsFinal } from "../lib/consignmentRules";
import { userName } from "../lib/users";
import { businessDay } from "../../../lib/businessDate";
import { eurRate } from "./rate.service";
import { answerOf } from "../lib/managersApprovals";
import { consignmentService, owed } from "./consignment.service";
import { claimAgainst, noShowChoice } from "./exceptionTargets";
import { handlersOfJobs } from "./jobHandler";
import { lockJob } from "./lockOrder";
import { internalBillingService } from "./internalBilling.service";
import { settingsService } from "./settings.service";
import { insertDocument, storeFile } from "./truckingDocument.service";
import { deliverDue } from "./truckingOutbox.service";

// Delivery exceptions (Phase 6 A): recorded by anyone, decided (charging the customer, claiming
// from the haulier or absorbing a cost: a manager), then closed. An open exception keeps its
// consignment from becoming ready to bill; closing the last one settles the job's Billing again.
// CHARGE_CUSTOMER adds a selling line to the job — or, for a job of another department, an
// EXCEPTION row of the internal charge. CLAIM_HAULIER records what is claimed against the trip
// or the partner's delivery and files it in the job's claims file in Shipments (Owl Council 3, D15),
// where it is accepted, rejected or withdrawn: open, it holds the haulier's invoice; accepted, the
// invoice match takes it off the expected cost (or a credit note gives it back).

export const EXCEPTION_CONFLICT = "The exception was changed by someone else. Reload and try again.";

const MAX_NOTE = 2000;

const scopeOf = (c: TruckingConsignmentRecord): TariffScope => (c.scope === "LTL" ? "LTL" : "FTL");

class ExceptionService {
  private async load(companyId: string, id: string): Promise<TruckingExceptionRecord> {
    const e = isUuid(id) ? await exceptionRepository.find(companyId, id) : null;
    if (!e) throw APIError.notFound("Exception not found");
    return e;
  }

  /** Any user: the exceptions of all consignments, newest first, with the consignment's ref, customer and job. */
  async list(actor: Actor, q: { open?: boolean; orProposed?: boolean; kind?: string; consignmentId?: string }): Promise<DeliveryExceptionListItem[]> {
    if (q.kind && !EXCEPTION_KINDS.includes(q.kind as ExceptionKind)) throw APIError.invalidArgument("Unknown exception kind");
    if (q.consignmentId && !isUuid(q.consignmentId)) return [];
    const rows = await exceptionRepository.list(actor.companyID, { open: q.open, orProposed: q.orProposed, kind: q.kind as ExceptionKind | undefined, consignmentId: q.consignmentId });
    const consignments = await consignmentRepository.findMany(actor.companyID, [...new Set(rows.map((r) => r.consignmentId))]);
    const byId = new Map(consignments.map((c) => [c.id, c]));
    return rows.map((r) => {
      const c = byId.get(r.consignmentId);
      return { ...exceptionItem(r), consignmentRef: c?.ref ?? "", customerName: c?.customerName ?? "", jobNumber: c?.jobNumber ?? "" };
    });
  }

  /**
   * Any user. A failed delivery is refused once the delivery is stamped (void that stamp first: the
   * goods were not delivered). Waiting time without an amount is priced from the tariff's
   * WAITING_TIME surcharge when it has one (the customer's sell tariff; the Internal tariff for a
   * job billed internally).
   */
  async create(actor: Actor, consignmentId: string, input: ExceptionInput): Promise<DeliveryException> {
    const companyId = actor.companyID;
    const { c } = await consignmentService.load(companyId, consignmentId);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    const x = cleanException(input);
    if (x.legId) {
      const leg = await legRepository.find(companyId, x.legId);
      if (!leg || leg.consignmentId !== c.id || leg.kind === "DIRECT") throw APIError.invalidArgument("The leg is not one of this consignment's");
    }
    if (x.kind === "FAILED_DELIVERY" && c.deliveredAt) {
      throw APIError.failedPrecondition("The delivery is stamped: a manager voids the delivery stamp first (a failed delivery is not delivered)");
    }
    // A no-show names the trip and haulier that did not come (M4 · H10): the one on order, or one taken off before (Test Council S9-04).
    const noShow = x.kind === "NO_SHOW" ? await this.noShowTrip(companyId, c, input.tripId ?? null) : null;
    let { amount, currency } = x;
    if (x.kind === "WAITING_TIME" && amount === null) {
      const priced = await this.waitingFromTariff(companyId, c, x.waitingMinutes!);
      if (priced) ({ amount, currency } = priced);
    }
    const by = await userName(actor.userID);
    const row = await inTx((tx) => this.insertInTx(tx, actor, c, { ...x, amount, currency }, noShow, by));
    await deliverDue(c.id);
    return exceptionItem(row);
  }

  // The exception's row, its line in the history and what the job is told, in the caller's transaction.
  private async insertInTx(
    tx: Tx,
    actor: Pick<Actor, "userID" | "role" | "companyID">,
    c: TruckingConsignmentRecord,
    x: ReturnType<typeof cleanException>,
    noShow: TruckingTripRecord | null,
    by: string,
  ): Promise<TruckingExceptionRecord> {
    const companyId = actor.companyID;
    const { amount, currency } = x;
    const created = await exceptionRepository.insert(tx, {
      companyId,
      consignmentId: c.id,
      legId: x.legId,
      kind: x.kind,
      failedReason: x.failedReason,
      cause: x.cause,
      amount,
      currency,
      description: x.description,
      pieces: x.pieces,
      waitingMinutes: x.waitingMinutes,
      tripId: noShow?.id ?? null,
      haulierCustomerId: noShow?.haulierCustomerId ?? null,
      createdByUserId: actor.userID || null,
      createdBy: by,
    });
    await appendEvent(tx, companyId, {
      kind: "exception_created",
      consignmentId: c.id,
      byUserId: actor.userID || null,
      byName: by,
      payload: {
        changes: {},
        summary: `${exceptionLineText(created)}${noShow ? ` (${noShow.haulierName}, ${noShow.ref})` : ""} recorded${amount !== null ? `, ${amount} ${currency}` : ""}${x.description ? `: ${x.description.slice(0, 200)}` : ""}`,
        facts: { exceptionId: created.id, kind: x.kind, failedReason: x.failedReason, cause: x.cause },
      },
    });
    // The job is told, with this change (S5): its chat, and a damage or shortage its claims file.
    await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "exception_notice", exceptionNoticeOf(created, c.ref))]);
    return created;
  }

  /**
   * "The haulier did not come", recorded with the swap or cancel of its trip, in that transaction (Test Council
   * S9-04): on the trip being taken off - the haulier that did not come - never on the one that replaces it.
   * `c` is the consignment the trip carried; the caller checked the order was sent.
   */
  async recordNoShowInTx(tx: Tx, actor: Pick<Actor, "userID" | "role" | "companyID">, c: TruckingConsignmentRecord, trip: TruckingTripRecord, by: string, description: string): Promise<void> {
    const x = cleanException({ kind: "NO_SHOW", failedReason: null, cause: "HAULIER", description, pieces: null, waitingMinutes: null, amount: null, currency: null, legId: null });
    await this.insertInTx(tx, actor, c, x, trip, by);
  }

  /** Whether the trip already has a "did not come" for the consignment: one per truck (Test Council S9-08). */
  async hasNoShow(companyId: string, consignmentId: string, tripId: string): Promise<boolean> {
    return (await exceptionRepository.forConsignments(companyId, [consignmentId])).some((e) => e.kind === "NO_SHOW" && e.tripId === tripId);
  }

  /**
   * The trip a no-show is of: the one named, else the only haulier it can be; refused when nobody was ordered,
   * when the only one ordered loaded the goods (it came), or when there are two and none was named.
   */
  private async noShowTrip(companyId: string, c: TruckingConsignmentRecord, tripId: string | null): Promise<TruckingTripRecord> {
    const { trips, refusal } = await noShowChoice(companyId, c);
    if (refusal) throw APIError.failedPrecondition(refusal);
    const chosen = tripId ? trips.find((t) => t.tripId === tripId) : trips.length === 1 ? trips[0] : null;
    if (tripId && !chosen) throw APIError.failedPrecondition(NO_SHOW_RECORDED.replace("The haulier that did not come", "That haulier's no-show") + ", or it was not ordered to come for it");
    if (!chosen) throw APIError.invalidArgument(noShowChoiceNeeded(trips));
    const trip = await tripRepository.find(companyId, chosen.tripId);
    if (!trip) throw APIError.failedPrecondition(NO_SHOW_NOBODY);
    return trip;
  }

  // The waiting charge from the tariff's WAITING_TIME surcharge; null when it cannot be worked out.
  private async waitingFromTariff(companyId: string, c: TruckingConsignmentRecord, minutes: number): Promise<{ amount: number; currency: "CZK" | "EUR" } | null> {
    const scope = scopeOf(c);
    let versionId: string | null = null;
    if (c.internal) {
      const tariffs = await tariffRepository.list(companyId, { side: "INTERNAL", scope });
      versionId = (await tariffRepository.bindingOn(companyId, tariffs.map((t) => t.id), c.pickupDate))[0]?.id ?? null;
    } else {
      versionId = c.sell?.tariffVersionId ?? null;
    }
    const version = versionId ? await tariffRepository.findVersion(companyId, versionId) : null;
    if (!version) return null;
    const tariff = await tariffRepository.find(companyId, version.tariffId);
    if (!tariff) return null;
    const { waitingFreeTime } = await settingsService.get(companyId);
    const surcharge = version.input.surcharges.find((s) => s.code === "WAITING_TIME") ?? null;
    const amount = waitingCharge(surcharge, minutes, freeMinutesFor(scope, waitingFreeTime), version.input.rounding.moneyStep);
    return amount === null ? null : { amount, currency: tariff.currency };
  }

  /**
   * The trip an extra for the haulier goes on (Owl Council 3, R8): the consignment's live full-truck
   * trip, priced, not on an approved haulier invoice; refused otherwise.
   */
  private async extraTrip(companyId: string, c: TruckingConsignmentRecord, kind: ExceptionKind): Promise<TruckingTripRecord> {
    if (!EXTRA_KINDS.includes(kind)) throw APIError.invalidArgument("The haulier is paid extra for waiting, a redelivery, a failed delivery or another job it did for us");
    const trip = c.tripId ? await tripRepository.find(companyId, c.tripId) : null;
    if (!trip || trip.cancelledAt || trip.kind !== "FTL") throw APIError.failedPrecondition("Paying the haulier extra is for a full truck on a trip");
    if (!trip.buy) throw APIError.failedPrecondition(`${trip.ref} has no price to add the extra to`);
    const approved = await approvedUse(companyId, { kind: "TRIP", id: trip.id });
    if (approved) throw APIError.failedPrecondition(`${trip.ref} is on approved haulier invoice ${approved.invoiceNumber}: the extra can no longer be added to it`);
    return trip;
  }

  /**
   * Decides a pending exception once (a manager for CHARGE_CUSTOMER, CLAIM_HAULIER or absorbing
   * an amount above 0). Charging an internal job needs CZK; a claim needs a trip or a partner's
   * delivery to claim against. A cost absorbed or an extra for the haulier above the limit waits for a
   * second manager (Owl Council 4, K21): nothing is booked until confirm(). Deciding again replaces it.
   */
  async decide(actor: Actor, id: string, input: DecisionInput): Promise<DeliveryException> {
    const e = await this.load(actor.companyID, id);
    if (e.proposal && !isManager(actor.role)) throw APIError.permissionDenied(`${e.proposal.by} decided it already: a second manager confirms it`);
    return this.settle(actor, e, cleanDecision(input, e, isManager(actor.role)), null);
  }

  /** Another manager confirms what the first one decided above the limit, as it was read (`at`); every check of the decision is made again. */
  async confirm(actor: Actor, id: string, at: unknown): Promise<DeliveryException> {
    const e = await this.load(actor.companyID, id);
    const first = e.proposal;
    if (!first) throw APIError.failedPrecondition("Nothing waits for a second manager on this exception");
    const refusal = proposalRefusal(actor.role, actor.userID, first);
    if (refusal) throw APIError.permissionDenied(refusal);
    if (at !== first.at) throw APIError.aborted(EXCEPTION_CONFLICT);
    if (first.decision) return this.settle(actor, e, first.decision, first);
    return this.settleExtra(actor, e, first.extra ?? 0, first.reason, first);
  }

  /** Whether one of the amounts is above what one manager decides alone (secondManagerAboveCzk: a superadmin decides any alone). */
  private async needsSecond(actor: Actor, amounts: { amount: number; currency: "CZK" | "EUR" }[]): Promise<boolean> {
    if (secondManagerAboveCzk(actor.role) === null) return false;
    const rate = amounts.some((x) => x.currency === "EUR") ? await eurRate(businessDay(new Date())).then((r) => r?.rate ?? null, () => null) : null;
    return amounts.some((x) => aboveSecondLimit(x.amount, x.currency, rate));
  }

  /** Keeps the first manager's decision for a second one; the exception stays as it was. */
  private async propose(actor: Actor, e: TruckingExceptionRecord, c: TruckingConsignmentRecord, proposal: Omit<ExceptionProposal, "at" | "by" | "byUserId">): Promise<DeliveryException> {
    const by = await userName(actor.userID);
    const row = await inTx(async (tx) => {
      const kept = await exceptionRepository.update(tx, actor.companyID, e.id, { proposal: { ...proposal, at: new Date().toISOString(), by, byUserId: actor.userID } }, { version: e.version });
      if (!kept) throw APIError.aborted(EXCEPTION_CONFLICT);
      await appendEvent(tx, actor.companyID, {
        kind: "exception_proposed",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, reason: proposal.reason, summary: `${exceptionLineText(e)}: ${proposal.text}, waits for a second manager: ${proposal.reason}`, facts: { exceptionId: e.id } },
      });
      return kept;
    });
    return exceptionItem(row);
  }

  // Makes the decision `d`; `first`: what a first manager decided and this one confirms.
  private async settle(actor: Actor, e: TruckingExceptionRecord, d: CleanDecision, first: ExceptionProposal | null): Promise<DeliveryException> {
    const companyId = actor.companyID;
    if (e.closedAt) throw APIError.failedPrecondition("The exception is closed");
    if (e.decision !== "PENDING") throw APIError.failedPrecondition("The exception is already decided");
    const loaded = await consignmentService.load(companyId, e.consignmentId);
    // Who pays follows the job's department as it is now (before the POD; frozen after it).
    const refreshed = await consignmentService.refreshDepartments(actor, [loaded.c], { warn: false });
    const { c } = refreshed ? await consignmentService.load(companyId, e.consignmentId) : loaded;
    if (d.decision === "CHARGE_CUSTOMER" && c.internal && d.currency !== "CZK") {
      throw APIError.invalidArgument("The job is billed internally: give the amount in CZK");
    }
    const against = d.decision === "CLAIM_HAULIER" ? await claimAgainst(companyId, c, e) : null;
    if (against?.refusal) throw APIError.failedPrecondition(against.refusal);
    const claim = against?.target ?? null;
    // A claim is taken off the haulier's price: it must be in that price's currency (C15).
    if (claim && !claim.currency) throw APIError.failedPrecondition(`${claim.ref} has no price to claim against`);
    if (claim && claim.currency !== d.currency) throw APIError.invalidArgument(`${claim.ref} is priced in ${claim.currency}: give the claim in ${claim.currency}`);
    // Paying the haulier extra (Owl Council 3, R8): on the full truck's trip, in its currency, while its invoice is not approved.
    const extraTrip = d.haulierExtra ? await this.extraTrip(companyId, c, e.kind) : null;
    const costs = [
      ...(d.decision === "ABSORB" && d.amount ? [{ amount: d.amount, currency: d.currency }] : []),
      ...(extraTrip ? [{ amount: d.haulierExtra!, currency: extraTrip.buy!.currency }] : []),
    ];
    if (!first && costs.length && (await this.needsSecond(actor, costs))) {
      const what = `${DECISION_TEXT[d.decision as keyof typeof DECISION_TEXT]}${d.amount ? ` ${d.amount} ${d.currency}` : ""}${extraTrip ? `, the haulier paid ${d.haulierExtra} ${extraTrip.buy!.currency} extra` : ""}`;
      return this.propose(actor, e, c, { text: what, reason: d.reason, decision: d });
    }
    const confirmedBy = await userName(actor.userID);
    const by = first ? `${first.by}, confirmed by ${confirmedBy}` : confirmedBy;
    const text = exceptionLineText(e);
    const handlers = isManager(actor.role) ? await handlersOfJobs([c.shipmentId]) : [];
    const row = await inTx(async (tx) => {
      // The haulier's invoice lock first (step 0 of the one lock order, services/lockOrder.ts), as an invoice's save and
      // its approval take it: whether the trip's invoice is approved is read under it, so an approval that came after
      // the check above is seen - the extra is then refused, and a claim asks for the haulier's credit note.
      const haulierId = extraTrip?.haulierCustomerId ?? claim?.haulierCustomerId ?? null;
      if (haulierId) await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
      // The job's consignments next (Test Council S13-01): the decision may write the trip (the haulier's extra) and
      // then the consignment (an internal charge, a credit notice).
      await lockJob(tx, companyId, c.shipmentId);
      const invoicedExtra = extraTrip ? await approvedUse(companyId, { kind: "TRIP", id: extraTrip.id }, tx) : undefined;
      if (extraTrip && invoicedExtra) {
        throw APIError.failedPrecondition(`${extraTrip.ref} is on approved haulier invoice ${invoicedExtra.invoiceNumber}: the extra can no longer be added to it`);
      }
      // Decided after the haulier's invoice was approved: the real cost is booked already - a credit note is needed.
      const approved = claim ? await approvedUse(companyId, { kind: claim.kind, id: claim.id }, tx) : undefined;
      const decided = await exceptionRepository.update(
        tx,
        companyId,
        e.id,
        {
          decision: d.decision,
          cause: d.cause,
          amount: d.amount,
          currency: d.currency,
          decidedAt: new Date(),
          decidedBy: by,
          decisionReason: d.reason,
          haulierExtra: extraTrip ? d.haulierExtra : null,
          haulierExtraCurrency: extraTrip ? extraTrip.buy!.currency : null,
          haulierExtraTripId: extraTrip?.id ?? null,
          claimTargetKind: claim?.kind ?? null,
          claimTargetId: claim?.id ?? null,
          claimHaulierCustomerId: claim?.haulierCustomerId ?? null,
          claimFiled: !!claim,
          proposal: null,
        },
        { version: e.version, pending: true, open: true },
      );
      if (!decided) throw APIError.aborted(EXCEPTION_CONFLICT);
      if (extraTrip) {
        const extra: TripExtra = {
          exceptionId: e.id,
          code: e.kind === "WAITING_TIME" ? "WAITING_TIME" : e.kind === "REDELIVERY" || e.kind === "FAILED_DELIVERY" ? "REDELIVERY" : "OTHER",
          label: text,
          amount: d.haulierExtra!,
          currency: extraTrip.buy!.currency,
          by,
          at: new Date().toISOString(),
        };
        // On the trip as it was read (Test Council S11-05): two extras decided in the same moment each wrote "the old list +
        // mine" and one was lost, while its exception still said "paid extra". The second now gets a conflict and is tried again.
        const trip = await tripRepository.update(tx, companyId, extraTrip.id, { extras: [...(extraTrip.extras ?? []), extra] }, { live: true, version: extraTrip.version });
        if (!trip) throw APIError.aborted("The trip was changed meanwhile. Reload and try again.");
        // The job's buying row follows (a job billed internally keeps it in Trucking's ledger).
        if (!c.internal) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "costs", buyCosts(trip))]);
      }
      if (d.decision === "CHARGE_CUSTOMER") {
        if (c.internal) await internalBillingService.chargeException(tx, actor, c, decided, d.amount!, `${c.ref} ${text}`, by);
        else await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "costs", exceptionCosts(decided, c.ref, text, d.amount!, d.currency))]);
      }
      // The claim goes to the job's claims file (D15), sent with this decision: one claims file for every claim.
      if (claim) {
        await truckingOutboxRepository.enqueue(tx, companyId, [
          owed(actor, c, "claim", {
            truckingExceptionId: e.id,
            haulierCustomerId: claim.haulierCustomerId,
            supplier: claim.haulierName,
            reason: `${text} (${c.ref}, ${claim.ref}): ${d.reason}`,
            amount: d.amount!,
            currency: d.currency,
          }),
        ]);
      }
      await appendEvent(tx, companyId, {
        kind: "exception_decided",
        consignmentId: c.id,
        tripId: claim?.kind === "TRIP" ? claim.id : null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { decision: { before: "PENDING", after: d.decision } },
          reason: d.reason,
          summary: `${text}: ${DECISION_TEXT[d.decision as keyof typeof DECISION_TEXT]}${d.amount ? ` ${d.amount} ${d.currency}` : ""}${c.internal && d.decision === "CHARGE_CUSTOMER" ? " (internal charge)" : ""}${extraTrip ? `; the haulier is paid ${d.haulierExtra} ${extraTrip.buy!.currency} extra on ${extraTrip.ref}` : ""}${first ? ` (decided by ${first.by}, confirmed by ${confirmedBy})` : ""}: ${d.reason}`,
          facts: { exceptionId: e.id, decision: d.decision, amount: d.amount, ...(extraTrip ? { haulierExtra: { amount: d.haulierExtra, currency: extraTrip.buy!.currency } } : {}), ...(first ? { firstByUserId: first.byUserId } : {}), claimTarget: claim && { kind: claim.kind, id: claim.id, haulierCustomerId: claim.haulierCustomerId } },
          // A dispatcher absorbing one that costs nothing is no manager's answer.
          ...(isManager(actor.role) ? { answer: answerOf(`${text} decided: ${DECISION_TEXT[d.decision as keyof typeof DECISION_TEXT]} · ${c.ref}`, `/trucking/consignments/${c.id}`, [e.createdByUserId, first?.byUserId, ...handlers], actor.userID) } : {}),
        },
      });
      if (claim && approved) {
        const what = `${d.amount} ${d.currency} on ${claim.ref}`;
        await consignmentService.addNotice(
          tx,
          c,
          {
            key: `claim:${e.id}`,
            code: "HAULIER_CREDIT",
            text: `Credit from haulier: claim of ${what} decided after invoice ${approved.invoiceNumber} was approved — once the haulier accepts it, enter its credit note`,
            at: new Date().toISOString(),
          },
          {
            kind: "haulier_credit_needed",
            by,
            summary: `Claim of ${what} decided after the haulier's invoice ${approved.invoiceNumber} was approved: the real cost is booked already — ask the haulier for a credit note, and enter it against invoice ${approved.invoiceNumber} once the claim is accepted in the job's claims file`,
            facts: { exceptionId: e.id, invoiceId: approved.invoiceId, amount: d.amount, currency: d.currency },
          },
        );
      }
      return decided;
    });
    await deliverDue(c.id);
    return exceptionItem(row);
  }

  /**
   * Manager, with a reason (Test Council S11-06): the extra a decided exception pays the haulier is put right or taken
   * back (`amount` null or 0) - 10,000 typed for 1,000 used to stay on the trip's price, the job's buying estimate, the
   * month-end accrual and the invoice's expected cost, since a decided exception cannot be decided again. Only while the
   * trip's haulier invoice is not approved (after that the money is settled by the haulier's credit note). The job's
   * buying row follows, as with the decision.
   */
  async changeHaulierExtra(actor: Actor, id: string, input: { amount?: unknown; reason?: unknown }): Promise<DeliveryException> {
    if (!isManager(actor.role)) throw APIError.permissionDenied("Only a manager changes what the haulier is paid extra");
    const companyId = actor.companyID;
    const why = typeof input.reason === "string" ? input.reason.trim() : "";
    if (why.length < 3 || why.length > 500) throw APIError.invalidArgument("Give a reason for the change (3 to 500 characters)");
    const raw = input.amount === null || input.amount === undefined ? 0 : input.amount;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw >= 1e9) throw APIError.invalidArgument("The haulier's extra must be an amount of 0 or more");
    const amount = Math.round(raw * 100) / 100;
    const e = await this.load(companyId, id);
    // The amount as it is takes back a raise that waits for a second manager.
    if (e.proposal && amount === e.haulierExtra) {
      const row = await inTx((tx) => exceptionRepository.update(tx, companyId, e.id, { proposal: null }, { version: e.version }));
      if (!row) throw APIError.aborted(EXCEPTION_CONFLICT);
      return exceptionItem(row);
    }
    return this.settleExtra(actor, e, amount, why, null);
  }

  // Sets the extra to `amount`; `first`: the raise above the limit a first manager decided and this one confirms (Owl Council 4, K21).
  private async settleExtra(actor: Actor, e: TruckingExceptionRecord, amount: number, why: string, first: ExceptionProposal | null): Promise<DeliveryException> {
    const companyId = actor.companyID;
    if (!e.haulierExtraTripId || !e.haulierExtra) throw APIError.failedPrecondition("No haulier extra is paid on this exception");
    if (amount === e.haulierExtra) throw APIError.failedPrecondition("The haulier's extra is this amount already");
    const trip = await tripRepository.find(companyId, e.haulierExtraTripId);
    if (!trip || trip.cancelledAt) throw APIError.failedPrecondition("The trip the extra was added to is cancelled");
    const assertNotApproved = async (reader?: Tx) => {
      const approved = await approvedUse(companyId, { kind: "TRIP", id: trip.id }, reader);
      if (approved) {
        throw APIError.failedPrecondition(`${trip.ref} is on approved haulier invoice ${approved.invoiceNumber}: the extra can no longer change — what was paid too much comes back by the haulier's credit note`);
      }
    };
    await assertNotApproved();
    const { c } = await consignmentService.load(companyId, e.consignmentId);
    const currency = e.haulierExtraCurrency ?? trip.buy?.currency ?? "CZK";
    if (!first && amount > e.haulierExtra && (await this.needsSecond(actor, [{ amount, currency }]))) {
      return this.propose(actor, e, c, { text: `the haulier's extra raised from ${e.haulierExtra} to ${amount} ${currency}`, reason: why, extra: amount });
    }
    const confirmedBy = await userName(actor.userID);
    const by = first ? `${first.by}, confirmed by ${confirmedBy}` : confirmedBy;
    const text = exceptionLineText(e);
    const row = await inTx(async (tx) => {
      // The haulier's invoice lock first (step 0 of the one lock order, services/lockOrder.ts), as an invoice's approval
      // takes it: an approval that came after the check above is seen here, and the extra is left as it is.
      await haulierInvoiceRepository.lockHaulier(tx, companyId, trip.haulierCustomerId);
      await assertNotApproved(tx);
      // The job's consignments next, as the decision that added the extra takes them: the exception's row and then the
      // trip are written under the job's lock.
      await lockJob(tx, companyId, c.shipmentId);
      const changed = await exceptionRepository.update(
        tx,
        companyId,
        e.id,
        amount > 0 ? { haulierExtra: amount, proposal: null } : { haulierExtra: null, haulierExtraCurrency: null, haulierExtraTripId: null, proposal: null },
        { version: e.version },
      );
      if (!changed) throw APIError.aborted(EXCEPTION_CONFLICT);
      const others = (trip.extras ?? []).filter((x) => x.exceptionId !== e.id);
      const old = (trip.extras ?? []).find((x) => x.exceptionId === e.id);
      const extras: TripExtra[] = amount > 0 && old ? [...others, { ...old, amount, by, at: new Date().toISOString() }] : others;
      // On the trip as it was read, as the decision writes it (Test Council S11-05).
      const saved = await tripRepository.update(tx, companyId, trip.id, { extras }, { live: true, version: trip.version });
      if (!saved) throw APIError.aborted("The trip was changed meanwhile. Reload and try again.");
      if (!c.internal) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "costs", buyCosts(saved))]);
      await appendEvent(tx, companyId, {
        kind: "exception_decided",
        consignmentId: c.id,
        tripId: trip.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { haulierExtra: { before: e.haulierExtra, after: amount > 0 ? amount : null } },
          reason: why,
          summary: `${text}: the haulier's extra on ${trip.ref} ${amount > 0 ? `changed from ${e.haulierExtra} to ${amount} ${currency}` : `of ${e.haulierExtra} ${currency} taken back`}: ${why}`,
          facts: { exceptionId: e.id, haulierExtraChanged: true },
        },
      });
      return changed;
    });
    await deliverDue(c.id);
    return exceptionItem(row);
  }

  /**
   * Any user: what happens to the goods after a failed delivery (Owl Council 4, step 8; D31), one choice instead of three
   * places. Redeliver on a day: the promised day moves with it when it is later, so the first promise is kept, the job
   * learns the day and the customer is to be told. Back to the sender: a full truck is turned round at once
   * (returnToSender); LTL goods are only noted, as Trucking plans no run back. Store at our warehouse: noted. Said again,
   * it replaces the last one, which stays in the history. While a full truck is turned round only RETURN may be said
   * again: any other step is refused until a manager undoes the return (consignmentService.undoReturn), which clears the step.
   */
  async setNextStep(actor: Actor, id: string, input: { step?: unknown; day?: unknown; note?: unknown; cause?: unknown }): Promise<DeliveryException> {
    const companyId = actor.companyID;
    const now = new Date();
    const x = cleanNextStep(input, businessDay(now));
    const cause = cleanPromiseCause(input.cause);
    const e = await this.load(companyId, id);
    if (e.kind !== "FAILED_DELIVERY") throw APIError.failedPrecondition("Only a failed delivery is asked what happens next");
    if (e.closedAt) throw APIError.failedPrecondition("The exception is closed");
    const { c } = await consignmentService.load(companyId, e.consignmentId);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (c.deliveredAt) throw APIError.failedPrecondition("The goods are delivered");
    if (c.returned && x.step !== "RETURN") throw APIError.failedPrecondition("The goods are on their way back to the sender: a manager undoes the return first");
    const write = async (tx: Tx, by: string) => {
      const nextStep = { ...x, at: now.toISOString(), by };
      const row = await exceptionRepository.update(tx, companyId, e.id, { nextStep }, { version: e.version, open: true });
      if (!row) throw APIError.aborted(EXCEPTION_CONFLICT);
      await appendEvent(tx, companyId, {
        kind: "exception_next_step",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { nextStep: { before: e.nextStep ?? null, after: nextStep } },
          summary: `${exceptionLineText(e)}, what next: ${nextStepText(x)}${x.note ? `: ${x.note}` : ""}`,
          facts: { exceptionId: e.id, step: x.step, day: x.day },
        },
      });
    };
    if (x.step === "RETURN" && c.scope === "FTL" && !c.returned) {
      await consignmentService.returnToSender(actor, c.id, x.note, write);
    } else {
      const by = await userName(actor.userID);
      await inTx(async (tx) => {
        // The job's consignments before the exception, as every write of both.
        await lockJob(tx, companyId, c.shipmentId);
        // An estimate (LTL before its gate-in) follows the booking and is not moved.
        const later = !!x.day && !!c.promisedDate && x.day > c.promisedDate && promiseIsFinal(c.scope, c.serviceLevel, c.promisedFinal, c.promisedDate);
        if (later) await consignmentService.movePromiseInTx(tx, actor, c, x.day!, x.note.length >= 3 ? x.note : "The delivery failed, it is delivered again", cause, by);
        await write(tx, by);
      });
      await deliverDue(c.id);
    }
    return exceptionItem(await this.load(companyId, id));
  }

  /** Any user, once decided. The job's Billing is settled again (this may have been the last open exception). */
  async close(actor: Actor, id: string, note: unknown): Promise<DeliveryException> {
    const companyId = actor.companyID;
    const e = await this.load(companyId, id);
    if (e.closedAt) throw APIError.failedPrecondition("The exception is already closed");
    if (e.decision === "PENDING") throw APIError.failedPrecondition(e.proposal ? "A second manager confirms the decision before it is closed" : "Decide the exception before closing it");
    const text = typeof note === "string" ? note.trim() : "";
    if (text.length > MAX_NOTE) throw APIError.invalidArgument(`The note can be at most ${MAX_NOTE} characters long`);
    const { c } = await consignmentService.load(companyId, e.consignmentId);
    const by = await userName(actor.userID);
    const row = await inTx(async (tx) => {
      // The job first, as every transaction that settles its Billing (consignmentService.lockJob) - always, as whether
      // this closing settles it is read from the consignment as the lock returns it: a POD stamped while this waited
      // found this exception still open and left Billing to it.
      const held = (await lockJob(tx, companyId, c.shipmentId)).find((x) => x.id === c.id) ?? c;
      const closed = await exceptionRepository.update(tx, companyId, e.id, { closedAt: new Date(), closedBy: by, closeNote: text }, { version: e.version, open: true });
      if (!closed) throw APIError.aborted(EXCEPTION_CONFLICT);
      await appendEvent(tx, companyId, {
        kind: "exception_closed",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `${exceptionLineText(e)} closed${text ? `: ${text.slice(0, 200)}` : ""}`, facts: { exceptionId: e.id } },
      });
      if (held.podReceivedAt && !held.cancelledAt) await consignmentService.settleBilling(tx, actor, c.shipmentId, c.id, by);
      return closed;
    });
    await deliverDue(c.id);
    return exceptionItem(row);
  }

  /** Any user: a photo or PDF (10 MB, the type from the bytes), kept with the consignment's documents. */
  async addPhoto(actor: Actor, id: string, input: { fileName: unknown; fileBase64: unknown }): Promise<DeliveryException> {
    const companyId = actor.companyID;
    const e = await this.load(companyId, id);
    // As the page has it: a closed exception takes no more photos (a close in between changes its version: conflict).
    if (e.closedAt) throw APIError.failedPrecondition("The exception is closed");
    const file = checkUpload(input.fileName, input.fileBase64, true);
    const by = await userName(actor.userID);
    const key = await storeFile(companyId, e.consignmentId, file);
    const row = await inTx(async (tx) => {
      const doc = await insertDocument(tx, companyId, e.consignmentId, file, key, { kind: "OTHER", source: "USER", userId: actor.userID || null, name: by });
      const updated = await exceptionRepository.update(tx, companyId, e.id, { photos: [...e.photos, { id: doc.id, fileName: doc.fileName }] }, { version: e.version });
      if (!updated) throw APIError.aborted(EXCEPTION_CONFLICT);
      await appendEvent(tx, companyId, {
        kind: "exception_photo_added",
        consignmentId: e.consignmentId,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `Photo added to the ${EXCEPTION_LABEL[e.kind].toLowerCase()} exception: ${file.fileName}`, facts: { exceptionId: e.id, documentId: doc.id } },
      });
      return updated;
    });
    return exceptionItem(row);
  }
}

const DECISION_TEXT = { CHARGE_CUSTOMER: "charged to the customer", CLAIM_HAULIER: "claimed from the haulier", ABSORB: "absorbed" } as const;

/** The approved haulier invoice a trip or a partner's delivery is on, if any; `reader`: under the haulier's invoice lock. */
async function approvedUse(companyId: string, target: { kind: ClaimTargetKind; id: string }, reader?: Tx) {
  return (await haulierInvoiceRepository.targetUses(companyId, [target], undefined, reader)).find((u) => u.status === "APPROVED");
}

export const exceptionService = new ExceptionService();
