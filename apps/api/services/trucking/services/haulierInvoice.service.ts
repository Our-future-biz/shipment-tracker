import { randomUUID } from "node:crypto";
import log from "encore.dev/log";
import { APIError, ErrCode } from "encore.dev/api";
import { customers, shipments } from "~encore/clients";
import { inTx, type Tx } from "../db/db";
import { haulierInvoiceRepository, type LineValues, type StoredInvoice } from "../repositories/haulierInvoice.repository";
import { haulierRepository } from "../repositories/haulier.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { truckingOutboxRepository, type TruckingOutboxInput } from "../repositories/truckingOutbox.repository";
import { appendEvent } from "../repositories/event.repository";
import { truckingDocumentBucket } from "../storage/documentBucket";
import type { TruckingHaulierInvoiceRecord, TruckingHaulierInvoiceLineRecord } from "../schemas/haulierInvoice.schema";
import type { TruckingEventKind } from "../schemas/truckingEvent.schema";
import type { FileDownload, HaulierProfile, PriceSnapshot } from "../interfaces/interfaces";
import type {
  HaulierInvoice,
  HaulierInvoiceCandidate,
  HaulierInvoiceCounts,
  HaulierInvoiceFact,
  HaulierInvoiceInput,
  HaulierInvoiceLineInput,
  HaulierInvoiceStatus,
  HaulierInvoiceTargetKind,
  UnpaidHaulierInvoice,
} from "../interfaces/haulierInvoice.interfaces";
import type { Actor } from "../../../lib/rbac";
import { isUuid } from "../../../lib/uuid";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { isUniqueViolation } from "../../../lib/db/errors";
import { servedFileType } from "../../../lib/fileType";
import {
  autoApprovalHolds,
  bankAccountCheck,
  cleanInvoiceInput,
  cleanReason,
  currentStatus,
  FIGURES_CHANGED,
  figuresChanged,
  FOUR_EYES,
  invoiceBlockReasons,
  matchInvoice,
  OPEN_STATUSES,
  approvalPapersRefusal,
  dueDateNote,
  paymentReasons,
  vatCheckRefusal,
  ourDueDate,
  paperHolds,
  podHolds,
  vatRegimeHolds,
  type CleanInvoice,
  type HaulierVatParty,
  type PodProof,
  type VatIdentity,
} from "../lib/haulierInvoiceRules";
import { realCosts, type RealTarget, type TargetJob } from "../lib/haulierInvoiceReal";
import { eurRate } from "./rate.service";
import { partnerLegRef } from "../lib/truckingLinks";
import { haulierClaims } from "../lib/haulierClaims";
import { isInternalDepartment } from "../lib/internalRules";
import { checkUpload, type CheckedFile } from "../lib/truckingFiles";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { toProfile } from "./haulier.service";
import { deliverDue } from "./truckingOutbox.service";

// Haulier invoices (Phase 6 B): entered against the haulier's done trips and partner deliveries,
// matched EXACTLY against what we expect to pay (the target's cost less claims) - an exact match
// is approved automatically, any difference waits for a manager's approval or rejection with a
// reason. Payment is never approved while the haulier fails the VAT bank-account check (ručení
// za DPH): BLOCKED, for everyone. On approval the real cost reaches the jobs: Road Department
// jobs' Trucking buying rows get it (outbox "real_costs"), internal jobs keep it in Trucking's
// ledger (the line's allocations).

export const INVOICE_CONFLICT = "The invoice was changed by someone else. Reload and try again.";
const EDITABLE = OPEN_STATUSES;
const APPROVABLE: HaulierInvoiceStatus[] = ["NEEDS_APPROVAL", "BLOCKED"];
const AUTO_APPROVER = "Exact match (automatic)";
const AUTO_REASON = "Every line and the net total match the expected cost exactly";

const bad = (message: string) => APIError.invalidArgument(message);

/** A line's target as resolved against the trips and legs. */
interface ResolvedLine {
  input: HaulierInvoiceLineInput;
  ref: string;
  cost: number;
  claimed: number;
  expected: number;
  currency: "CZK" | "EUR";
  /** The cost matched against (buy total), to see it did not change before the save */
  buyTotal: number;
  /** A manager changed the price after the order went out (owner decision 7) */
  repriced: boolean;
  /** What the line's payment waits for (Owl Council 3, D12): a trip's kind, a partner delivery's consignment */
  proof: { tripKind: string } | { consignmentId: string };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A haulier with a VAT id is a VAT payer; one whose VAT details could not be read is taken as one (its DUZP is asked). */
const vatPayer = (party: HaulierVatParty | null): boolean => (party ? !!party.dic.trim() : true);

/** The VAT id and country an invoice was saved with; null when not known (one saved before migration 0019). */
const identityOf = (r: { haulierVatId?: string | null; haulierCountry?: string | null }): VatIdentity | null =>
  r.haulierVatId || r.haulierCountry ? { dic: r.haulierVatId ?? "", country: r.haulierCountry ?? "" } : null;

/** The VAT id and country to keep on the invoice from the Customer Database's answer ("" when it gave none). */
const identityValues = (party: HaulierVatParty | null) => ({ haulierVatId: party?.dic.trim() ?? "", haulierCountry: party?.country.trim().toUpperCase() ?? "" });

/** The invoice's gross total in CZK: an EUR one at the ČNB rate of its DUZP (or issue day); null when the rate could not be read. */
async function grossCzk(clean: CleanInvoice): Promise<number | null> {
  if (clean.currency === "CZK") return clean.totalGross;
  const rate = await eurRate(clean.duzp ?? clean.issueDate).catch(() => null);
  return rate ? round2(clean.totalGross * rate.rate) : null;
}

/**
 * The invoice's due dates as saved (Owl Council 3, D12): ours - the day we received it plus the
 * haulier's agreed payment days - and the one printed on it. Without known payment days ours is the
 * printed one.
 */
const dueDates = (clean: CleanInvoice, profile: HaulierProfile | null) => ({
  dueDate: ourDueDate(clean.receivedOn, profile?.paymentDays) ?? clean.dueDate,
  statedDueDate: clean.dueDate,
  receivedOn: clean.receivedOn,
});

const INVOICE_STATUSES: HaulierInvoiceStatus[] = ["DRAFT", "MATCHED", "NEEDS_APPROVAL", "APPROVED", "BLOCKED", "REJECTED"];

/** At most this many of a haulier's unpaid invoices are handed to What we owe at once. */
const MAX_UNPAID = 10_000;

/**
 * Whether an invoice's payment is noted here (Council Review 5, K2): one approved before payments were noted in
 * this system and not marked paid since may have been paid already.
 */
const paymentTracked = (r: Pick<TruckingHaulierInvoiceRecord, "paidOn" | "approvedAt">, since: Date | null) =>
  !!r.paidOn || !r.approvedAt || !since || r.approvedAt >= since;

const targetKey = (kind: HaulierInvoiceTargetKind, id: string) => `${kind}:${id}`;

export const TARGETS_CHANGED = "A trip or delivery of the invoice changed while it was being approved. Reload and try again.";

/** Whether the targets read again are the ones the real cost was planned on (the jobs in any order). */
function sameRealTargets(planned: (RealTarget | null)[], now: (RealTarget | null)[]): boolean {
  const key = (t: RealTarget | null) =>
    t ? JSON.stringify({ ...t, jobs: [...t.jobs].sort((a, b) => a.shipmentId.localeCompare(b.shipmentId) || a.consignmentId.localeCompare(b.consignmentId)) }) : "none";
  return planned.length === now.length && planned.every((t, i) => key(t) === key(now[i]!));
}

/** The invoice as shown: an open one with its status and block reasons worked out against the haulier's profile now. */
function toInvoice({ invoice: r, lines }: StoredInvoice, profile: HaulierProfile | null, trackingSince: Date | null): HaulierInvoice {
  const open = OPEN_STATUSES.includes(r.status);
  const party = identityOf(r);
  const blockReasons = open ? invoiceBlockReasons(profile, r.bankAccount, party) : r.blockReasons;
  const status = currentStatus(r.status, r.totalNet, lines, blockReasons);
  return {
    id: r.id,
    haulierCustomerId: r.haulierCustomerId,
    haulierName: r.haulierName,
    invoiceNumber: r.invoiceNumber,
    issueDate: r.issueDate,
    dueDate: r.dueDate,
    receivedOn: r.receivedOn ?? null,
    statedDueDate: r.statedDueDate ?? null,
    dueDateNote: dueDateNote(r.statedDueDate ?? null, r.dueDate, r.receivedOn ?? null),
    duzp: r.duzp,
    currency: r.currency,
    totalNet: r.totalNet,
    vatAmount: r.vatAmount,
    totalGross: r.totalGross,
    bankAccount: r.bankAccount,
    bankAccountCheck: bankAccountCheck(profile, r.bankAccount),
    lines: lines.map((l) => ({
      id: l.id,
      target: { kind: l.targetKind, id: l.targetId, ref: l.targetRef },
      expected: l.expected,
      claimed: l.claimed,
      invoiced: l.invoiced,
      difference: round2(l.invoiced - l.expected),
      currency: l.currency,
      note: l.note,
    })),
    difference: r.difference,
    status,
    blockReasons,
    holdReasons: open || r.status === "APPROVED" ? (r.holdReasons ?? []) : [],
    payReasons: r.status === "APPROVED" && !r.paidOn ? paymentReasons(profile, r.bankAccount, party, businessDay(new Date())) : [],
    approval: r.approvedAt ? { byName: r.approvedBy ?? "", at: r.approvedAt.toISOString(), reason: r.approvalReason ?? "" } : null,
    rejection: r.rejectedAt ? { byName: r.rejectedBy ?? "", at: r.rejectedAt.toISOString(), reason: r.rejectReason ?? "" } : null,
    payment: r.paidOn ? { paidOn: r.paidOn, byName: r.paidBy ?? "", at: r.paidAt ? r.paidAt.toISOString() : "" } : null,
    paymentTracked: paymentTracked(r, trackingSince),
    fileName: r.fileName,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    version: r.version,
  };
}

/** At most this many invoices are handed to Accounts Payable at once (and handed when it does not say). */
const MAX_FACTS = 1000;
/** At most this many open invoices are read to work their status out when only some open statuses are asked for. */
const MAX_OPEN_READ = 10_000;
/** What a partner delivery's line ref adds to the consignment ref ("TCZ… partner delivery"). */
const PARTNER_SUFFIX = partnerLegRef("");

/** A whole number from `min` to `max`; `fallback` when not given. */
function wholeIn(value: unknown, min: number, max: number, fallback: number, what: string): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw bad(`${what} must be a whole number from ${min} to ${max}`);
  return value;
}

/** The invoice as Accounts Payable reads it: what it owes and where it stands, its lines only added up. */
function toFact(inv: HaulierInvoice): HaulierInvoiceFact {
  // The bare trip / consignment refs (LCZ…, TCZ…), each once, so Finance can find them in Trucking.
  const refs = [...new Set(inv.lines.map((l) => (l.target.ref.endsWith(PARTNER_SUFFIX) ? l.target.ref.slice(0, -PARTNER_SUFFIX.length) : l.target.ref)).filter(Boolean))];
  return {
    id: inv.id,
    haulierCustomerId: inv.haulierCustomerId,
    haulierName: inv.haulierName,
    invoiceNumber: inv.invoiceNumber,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    duzp: inv.duzp,
    currency: inv.currency,
    net: inv.totalNet,
    vat: inv.vatAmount,
    gross: inv.totalGross,
    status: inv.status,
    blockReasons: inv.blockReasons,
    payReasons: inv.payReasons,
    approvedAt: inv.approval?.at ?? null,
    approvedBy: inv.approval?.byName ?? "",
    rejectedAt: inv.rejection?.at ?? null,
    rejectReason: inv.rejection?.reason ?? "",
    paidOn: inv.payment?.paidOn ?? null,
    paidBy: inv.payment?.byName ?? "",
    claimed: round2(inv.lines.reduce((sum, l) => sum + l.claimed, 0)),
    refs,
    createdAt: inv.createdAt,
  };
}

/** The day an invoice was paid as sent: a real calendar date, YYYY-MM-DD. */
function paidOnDay(value: unknown): string {
  const day = typeof value === "string" ? value.trim() : "";
  if (!isRealYmd(day)) throw APIError.invalidArgument("The day it was paid must be a date (YYYY-MM-DD)");
  return day;
}

/** Who entered or saved the invoice (and `also`, saving it now): none of them may approve its payment. */
const savers = (inv: Pick<TruckingHaulierInvoiceRecord, "createdByUserId" | "enteredByUserIds">, also?: string): string[] =>
  [...new Set([inv.createdByUserId, ...inv.enteredByUserIds, also].filter((id): id is string => !!id))];

class HaulierInvoiceService {
  /** The haulier's name in the Customer Database; not found when it is not a live haulier there. */
  /** The haulier's name and VAT party; notFound when the customer is not a live haulier. */
  private async haulier(customerId: string): Promise<{ name: string; party: HaulierVatParty }> {
    if (typeof customerId !== "string" || !isUuid(customerId)) throw APIError.notFound("Haulier not found");
    const { hauliers } = await customers._internalHaulierList({ ids: [customerId] });
    const found = hauliers.find((h) => h.id === customerId);
    if (!found) throw APIError.notFound("Haulier not found");
    return { name: found.companyName, party: { dic: found.dic, country: found.country } };
  }

  /**
   * The haulier's VAT party for a later save. Null - held for a manager, never approved by itself -
   * when the haulier is no longer in the Customer Database; a Customer Database that does not answer
   * refuses the save, as on create, rather than skip the VAT check.
   */
  private async vatParty(customerId: string): Promise<HaulierVatParty | null> {
    try {
      return (await this.haulier(customerId)).party;
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      log.warn(err, "trucking: haulier VAT party not read", { customerId });
      throw APIError.unavailable("The haulier's VAT details could not be read from the Customer Database: try again in a moment");
    }
  }

  private async profile(companyId: string, customerId: string): Promise<HaulierProfile | null> {
    const stored = await haulierRepository.find(companyId, customerId);
    return stored ? toProfile(stored) : null;
  }

  async load(companyId: string, id: string): Promise<StoredInvoice> {
    const found = typeof id === "string" && isUuid(id) ? await haulierInvoiceRepository.find(companyId, id) : null;
    if (!found) throw APIError.notFound("Haulier invoice not found");
    return found;
  }

  // ---- targets ----------------------------------------------------------------------------------

  /** Each line's trip or partner delivery: the haulier's, done, priced in the invoice's currency; expected = cost − claims. */
  private async resolve(companyId: string, haulierId: string, currency: "CZK" | "EUR", lines: HaulierInvoiceLineInput[]): Promise<ResolvedLine[]> {
    const tripIds = lines.filter((l) => l.targetKind === "TRIP").map((l) => l.targetId);
    const legIds = lines.filter((l) => l.targetKind === "PARTNER_LEG").map((l) => l.targetId);
    const [trips, legs] = await Promise.all([tripRepository.findMany(companyId, tripIds), legRepository.findMany(companyId, legIds)]);
    const consignments = await consignmentRepository.findMany(companyId, [...new Set(legs.map((l) => l.consignmentId))]);
    const tripOf = new Map(trips.map((t) => [t.id, t]));
    const legOf = new Map(legs.map((l) => [l.id, l]));
    const consignmentOf = new Map(consignments.map((c) => [c.id, c]));
    const claims = await haulierClaims.claimedFor(companyId, lines.map((l) => ({ kind: l.targetKind, id: l.targetId })));

    return lines.map((input, i) => {
      const n = i + 1;
      let ref: string;
      let buy: PriceSnapshot | null;
      let repriced: boolean;
      let proof: ResolvedLine["proof"];
      if (input.targetKind === "TRIP") {
        const t = tripOf.get(input.targetId);
        if (!t) throw bad(`Line ${n}: trip not found`);
        ref = t.ref;
        if (t.haulierCustomerId !== haulierId) throw bad(`Line ${n}: trip ${ref} was run by another haulier`);
        if (t.cancelledAt || t.status !== "DONE") throw bad(`Line ${n}: trip ${ref} is not done`);
        buy = t.buy;
        repriced = !!t.buyRepricedAt;
        proof = { tripKind: t.kind };
      } else {
        const l = legOf.get(input.targetId);
        const c = l ? consignmentOf.get(l.consignmentId) : undefined;
        if (!l || !c || l.kind !== "DELIVERY" || l.tripId) throw bad(`Line ${n}: partner delivery not found`);
        ref = `${c.ref} partner delivery`;
        if (l.haulierCustomerId !== haulierId) throw bad(`Line ${n}: ${ref} was made by another haulier`);
        if (c.cancelledAt || l.status !== "DONE") throw bad(`Line ${n}: ${ref} is not delivered`);
        buy = l.buy;
        repriced = !!l.buyRepricedAt;
        proof = { consignmentId: c.id };
      }
      if (!buy) throw bad(`Line ${n}: ${ref} has no price to match against`);
      if (buy.currency !== currency) throw bad(`Line ${n}: ${ref} is priced in ${buy.currency}; enter it on a ${buy.currency} invoice`);
      const claimed = round2(claims.get(input.targetId) ?? 0);
      return { input, ref, cost: buy.total, claimed, expected: round2(buy.total - claimed), currency: buy.currency, buyTotal: buy.total, repriced, proof };
    });
  }

  /**
   * What the lines' payment waits for (Owl Council 3, D12): the POD of each consignment a line's
   * target delivered - an FTL trip's one, an LTL delivery run's, a partner delivery's - in and checked
   * by our team, and none of their delivery exceptions open. A pick-up run or a line haul ends at our
   * warehouse: its gate-in is the proof, and it waits for nothing here.
   */
  private async proofHolds(companyId: string, resolved: ResolvedLine[]): Promise<string[]> {
    const trips = resolved.filter((r) => r.input.targetKind === "TRIP" && "tripKind" in r.proof);
    const ftl = trips.filter((r) => "tripKind" in r.proof && r.proof.tripKind === "FTL").map((r) => r.input.targetId);
    const deliveryRuns = trips.filter((r) => "tripKind" in r.proof && r.proof.tripKind === "DELIVERY_RUN").map((r) => r.input.targetId);
    const [ftlConsignments, runLegs] = await Promise.all([
      consignmentRepository.findByTrips(companyId, ftl),
      deliveryRuns.length ? legRepository.forTrips(companyId, deliveryRuns) : Promise.resolve([]),
    ]);
    const others = new Set([
      ...resolved.flatMap((r) => ("consignmentId" in r.proof ? [r.proof.consignmentId] : [])),
      ...runLegs.filter((l) => l.kind === "DELIVERY").map((l) => l.consignmentId),
    ]);
    for (const c of ftlConsignments) others.delete(c.id);
    const consignments = [...ftlConsignments, ...(others.size ? await consignmentRepository.findMany(companyId, [...others]) : [])].filter((c) => !c.cancelledAt);
    if (!consignments.length) return [];
    const open = await exceptionRepository.openCounts(companyId, consignments.map((c) => c.id));
    const proofs: PodProof[] = consignments.map((c) => ({ ref: c.ref, podReceivedAt: c.podReceivedAt, podCheckedAt: c.podCheckedAt, openExceptions: open.get(c.id) ?? 0 }));
    return podHolds(proofs);
  }

  /** The jobs sharing a target's cost and its price (for the real cost on approval). */
  private async realTarget(companyId: string, kind: HaulierInvoiceTargetKind, id: string): Promise<RealTarget | null> {
    if (kind === "PARTNER_LEG") {
      const leg = await legRepository.find(companyId, id);
      if (!leg?.buy) return null;
      const [c] = await consignmentRepository.findMany(companyId, [leg.consignmentId]);
      return { kind, id, tripKind: null, ref: partnerLegRef(c?.ref ?? ""), buy: leg.buy, jobs: c ? [{ shipmentId: c.shipmentId, consignmentId: c.id, weight: 1, internal: c.internal }] : [] };
    }
    const trip = await tripRepository.find(companyId, id);
    if (!trip?.buy) return null;
    if (trip.kind === "FTL") {
      const c = await consignmentRepository.findByTrip(companyId, trip.id);
      return { kind, id, tripKind: "FTL", ref: trip.ref, buy: trip.buy, jobs: c ? [{ shipmentId: c.shipmentId, consignmentId: c.id, weight: 1, internal: c.internal }] : [] };
    }
    // LTL: each job weighs its part of the estimate (Σ its legs' cost shares).
    const legs = await legRepository.forTrips(companyId, [trip.id]);
    const consignments = await consignmentRepository.findMany(companyId, [...new Set(legs.map((l) => l.consignmentId))]);
    const byId = new Map(consignments.filter((c) => !c.cancelledAt).map((c) => [c.id, c]));
    const jobs = new Map<string, TargetJob>();
    for (const l of legs) {
      const c = byId.get(l.consignmentId);
      if (!c) continue;
      const job = jobs.get(c.shipmentId) ?? { shipmentId: c.shipmentId, consignmentId: c.id, weight: 0, internal: c.internal };
      job.weight = round2(job.weight + (l.costShareCzk ?? 0));
      jobs.set(c.shipmentId, job);
    }
    return { kind, id, tripKind: trip.kind, ref: trip.ref, buy: trip.buy, jobs: [...jobs.values()] };
  }

  /** Each line's target as the real cost is planned on it (null when it has no price). */
  private realTargets(companyId: string, lines: Pick<TruckingHaulierInvoiceLineRecord, "targetKind" | "targetId">[]): Promise<(RealTarget | null)[]> {
    return Promise.all(lines.map((l) => this.realTarget(companyId, l.targetKind, l.targetId)));
  }

  /**
   * The real cost of an approved invoice's lines: per line, the allocations (written on the line)
   * and the outbox rows owed to Road Department jobs. The jobs' departments are read first (from
   * Shipments: call it before the transaction). `known`: the lines' targets when already read.
   */
  private async planReal(
    companyId: string,
    invoice: Pick<TruckingHaulierInvoiceRecord, "currency" | "invoiceNumber">,
    lines: Pick<TruckingHaulierInvoiceLineRecord, "id" | "targetKind" | "targetId" | "invoiced">[],
    actor: Actor,
    known?: (RealTarget | null)[],
  ) {
    const targets = known ?? (await this.realTargets(companyId, lines));
    const shipmentIds = [...new Set(targets.flatMap((t) => t?.jobs.map((j) => j.shipmentId) ?? []))];
    const { shipments: jobs } = shipmentIds.length ? await shipments._internalShipmentBasics({ ids: shipmentIds }) : { shipments: [] };
    const departmentOf = new Map(jobs.map((j) => [j.id, j.department]));
    // Each job's side as its consignment froze it at the POD (decision 8): the estimate's side too, so
    // the real cost replaces the estimate where it is - not wherever the job's department is today.
    const internalOf = new Map(targets.flatMap((t) => t?.jobs.filter((j) => j.internal !== undefined).map((j) => [j.shipmentId, j.internal!] as const) ?? []));
    const plans = lines.map((line, n) => {
      const t = targets[n];
      if (!t) return { lineId: line.id, allocations: [], owed: [] as TruckingOutboxInput[] };
      const { allocations, pushes } = realCosts(
        t,
        line.invoiced,
        invoice.currency,
        invoice.invoiceNumber,
        (shipmentId) => internalOf.get(shipmentId) ?? isInternalDepartment(departmentOf.get(shipmentId)),
        (shipmentId) => departmentOf.has(shipmentId),
      );
      const owed = pushes.map(
        (p): TruckingOutboxInput => ({
          consignmentId: p.consignmentId,
          shipmentId: p.shipmentId,
          kind: "real_costs",
          payload: p.payload,
          actingUserId: actor.userID,
          actingRole: actor.role,
        }),
      );
      return { lineId: line.id, allocations, owed };
    });
    return plans;
  }

  /** Writes the real cost of an approved invoice in its transaction; answers the consignments owed a delivery. */
  private async writeReal(tx: Tx, companyId: string, plans: Awaited<ReturnType<HaulierInvoiceService["planReal"]>>, lines: TruckingHaulierInvoiceLineRecord[]): Promise<string[]> {
    const owed: TruckingOutboxInput[] = [];
    for (const [n, plan] of plans.entries()) {
      const line = lines[n];
      if (!line) continue;
      await haulierInvoiceRepository.setAllocations(tx, companyId, line.id, plan.allocations);
      owed.push(...plan.owed);
    }
    await truckingOutboxRepository.enqueue(tx, companyId, owed);
    return [...new Set(owed.map((o) => o.consignmentId))];
  }

  private async deliver(consignmentIds: string[]): Promise<void> {
    for (const id of consignmentIds) await deliverDue(id);
  }

  // ---- saving -----------------------------------------------------------------------------------

  /**
   * The checks a save must pass in its transaction (haulier locked - a manager's reprice takes the
   * same lock): no duplicate number, no target on another live invoice, no target repriced since
   * it was read.
   */
  private async assertFree(tx: Tx, companyId: string, haulierId: string, clean: CleanInvoice, resolved: ResolvedLine[], exceptId?: string): Promise<void> {
    await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
    const [trips, legs] = await Promise.all([
      tripRepository.findMany(companyId, resolved.filter((r) => r.input.targetKind === "TRIP").map((r) => r.input.targetId), tx),
      legRepository.findMany(companyId, resolved.filter((r) => r.input.targetKind === "PARTNER_LEG").map((r) => r.input.targetId), tx),
    ]);
    const buyNow = new Map([...trips, ...legs].map((x) => [x.id, x.buy?.total ?? null]));
    const moved = resolved.find((r) => buyNow.get(r.input.targetId) !== r.buyTotal);
    if (moved) throw APIError.aborted(`The price of ${moved.ref} was changed meanwhile. Reload and try again.`);
    const dup = await haulierInvoiceRepository.findByNumber(tx, companyId, haulierId, clean.invoiceNumberKey, exceptId);
    if (dup) throw APIError.alreadyExists(`Invoice ${dup.invoiceNumber} of this haulier is already entered`);
    const uses = await haulierInvoiceRepository.targetUses(
      companyId,
      clean.lines.map((l) => ({ kind: l.targetKind, id: l.targetId })),
      exceptId,
      tx,
    );
    if (uses.length) {
      const refOf = new Map(resolved.map((r) => [targetKey(r.input.targetKind, r.input.targetId), r.ref]));
      const u = uses[0]!;
      throw APIError.alreadyExists(`${refOf.get(targetKey(u.targetKind, u.targetId)) ?? "A trip"} is already on invoice ${u.invoiceNumber}`);
    }
  }

  private lineValues(resolved: ResolvedLine[]): LineValues[] {
    return resolved.map((r) => ({
      targetKind: r.input.targetKind,
      targetId: r.input.targetId,
      targetRef: r.ref,
      expected: r.expected,
      claimed: r.claimed,
      invoiced: r.input.invoiced,
      currency: r.currency,
      note: r.input.note,
      live: true,
      allocations: [],
    }));
  }

  /** Stores an uploaded copy of the invoice (PDF or photo, 10 MB) in the trucking documents bucket. */
  private async storeFile(companyId: string, fileName: unknown, fileBase64: unknown): Promise<{ file: CheckedFile; key: string } | null> {
    if (fileBase64 === undefined || fileBase64 === null || fileBase64 === "") return null;
    const file = checkUpload(fileName, fileBase64, true);
    const key = `${companyId}/haulier-invoices/${randomUUID()}`;
    await truckingDocumentBucket.upload(key, file.bytes, { contentType: file.contentType });
    return { file, key };
  }

  /** Removes a stored copy whose save failed (best effort: a leftover is only logged). */
  private async dropFile(stored: { key: string } | null): Promise<void> {
    if (!stored) return;
    await truckingDocumentBucket.remove(stored.key).catch((err: unknown) => log.warn(err, "trucking: an unsaved haulier invoice copy was not removed", { key: stored.key }));
  }

  /** Runs a save; the copy stored for it is removed when the save fails. */
  private async keepingFile<T>(stored: { key: string } | null, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      await this.dropFile(stored);
      throw err;
    }
  }

  private fileValues(stored: { file: CheckedFile; key: string } | null) {
    if (!stored) return {};
    return {
      fileName: stored.file.fileName,
      fileContentType: stored.file.contentType,
      fileSizeBytes: stored.file.bytes.length,
      fileSha256: stored.file.sha256,
      fileStorageKey: stored.key,
    };
  }

  private async event(tx: Tx, companyId: string, actor: Actor, by: string, kind: TruckingEventKind, invoice: TruckingHaulierInvoiceRecord, summary: string, reason?: string) {
    await appendEvent(tx, companyId, {
      kind,
      customerId: invoice.haulierCustomerId,
      byUserId: actor.userID || null,
      byName: by,
      payload: {
        changes: {},
        reason,
        summary,
        facts: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status, difference: invoice.difference },
      },
    });
  }

  /**
   * The status and figures of a save, worked out against the haulier's profile now. `enteredBy`:
   * the users entering or saving it (an exact match they could have arranged waits for a manager).
   */
  private assess(
    profile: HaulierProfile | null,
    clean: CleanInvoice,
    resolved: ResolvedLine[],
    enteredBy: (string | null)[],
    party: HaulierVatParty | null,
    proofHolds: string[],
  ) {
    const blockReasons = invoiceBlockReasons(profile, clean.bankAccount, party);
    const vatCheck = vatCheckRefusal(profile?.vatCheckedAt ?? null, clean.duzp, businessDay(new Date()), party);
    const holdReasons = [
      ...(vatCheck ? [vatCheck] : []),
      ...autoApprovalHolds(profile, enteredBy, new Date(), resolved.filter((r) => r.repriced).map((r) => r.ref)),
      ...vatRegimeHolds(party, clean.vatAmount, clean.totalNet, clean.currency),
      ...proofHolds,
    ];
    const match = matchInvoice(
      clean.totalNet,
      resolved.map((r) => ({ expected: r.expected, invoiced: r.input.invoiced })),
      blockReasons,
      holdReasons,
    );
    return { blockReasons, holdReasons, match, published: profile ? bankAccountCheck(profile, clean.bankAccount).published : null };
  }

  private autoApproval(status: HaulierInvoiceStatus, actor: Actor) {
    if (status !== "APPROVED") return { approvedAt: null, approvedByUserId: null, approvedBy: null, approvalReason: null };
    return { approvedAt: new Date(), approvedByUserId: actor.userID || null, approvedBy: AUTO_APPROVER, approvalReason: AUTO_REASON };
  }

  /** Any user. Enters a haulier invoice; an exact match not blocked and not held (autoApprovalHolds) is approved at once. */
  async create(actor: Actor, input: HaulierInvoiceInput): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const haulierId = input.haulierCustomerId;
    const { name: haulierName, party } = await this.haulier(haulierId);
    const clean = cleanInvoiceInput(input);
    const profile = await this.profile(companyId, haulierId);
    const resolved = await this.resolve(companyId, haulierId, clean.currency, clean.lines);
    const papers = paperHolds({ hasCopy: !!(input.fileName && input.fileBase64), duzp: clean.duzp, vatPayer: vatPayer(party), grossCzk: await grossCzk(clean) });
    const { blockReasons, holdReasons, match, published } = this.assess(profile, clean, resolved, [actor.userID || null], party, [
      ...(await this.proofHolds(companyId, resolved)),
      ...papers,
    ]);
    const by = await userName(actor.userID);
    const approved = match.status === "APPROVED";
    const plans = approved
      ? await this.planReal(companyId, clean, resolved.map((r, n) => ({ id: String(n), targetKind: r.input.targetKind, targetId: r.input.targetId, invoiced: r.input.invoiced })), actor)
      : [];
    const file = await this.storeFile(companyId, input.fileName, input.fileBase64);

    const { saved, owed } = await this.keepingFile(file, () => this.guardUnique(() =>
      inTx(async (tx) => {
        await this.assertFree(tx, companyId, haulierId, clean, resolved);
        const { lines: _lines, ...header } = clean;
        const saved = await haulierInvoiceRepository.insert(
          tx,
          {
            companyId,
            haulierCustomerId: haulierId,
            haulierName,
            ...header,
            ...dueDates(clean, profile),
            ...identityValues(party),
            bankAccountPublished: published,
            status: match.status,
            blockReasons,
            holdReasons,
            difference: match.difference,
            ...this.autoApproval(match.status, actor),
            ...this.fileValues(file),
            createdByUserId: actor.userID || null,
            createdBy: by,
            enteredByUserIds: actor.userID ? [actor.userID] : [],
            version: 1,
          },
          this.lineValues(resolved),
        );
        await this.event(tx, companyId, actor, by, "haulier_invoice_entered", saved.invoice, `Haulier invoice ${saved.invoice.invoiceNumber} entered: ${statusText(saved.invoice)}`);
        const owed = approved ? await this.writeReal(tx, companyId, plans, saved.lines) : [];
        if (approved) await this.event(tx, companyId, actor, by, "haulier_invoice_approved", saved.invoice, `Haulier invoice ${saved.invoice.invoiceNumber} approved automatically (exact match)`, AUTO_REASON);
        return { saved, owed };
      }),
    ));
    await this.deliver(owed);
    return toInvoice(await this.load(companyId, saved.invoice.id), profile, await haulierInvoiceRepository.paymentTrackingSince());
  }

  /** Any user. Saves the whole invoice again (DRAFT, NEEDS_APPROVAL or BLOCKED) with the version read; the status is worked out again. */
  async update(actor: Actor, id: string, input: HaulierInvoiceInput & { version: number }): Promise<HaulierInvoice> {
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (!Number.isInteger(input.version) || input.version < 1) throw bad("version must be the version you read");
    if (input.haulierCustomerId !== cur.invoice.haulierCustomerId) throw bad("The haulier of an invoice cannot be changed: reject it and enter a new one");
    if (!EDITABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition(`An invoice that is ${cur.invoice.status.toLowerCase().replace("_", " ")} cannot be changed`);
    if (cur.invoice.version !== input.version) throw APIError.aborted(INVOICE_CONFLICT);
    const haulierId = cur.invoice.haulierCustomerId;
    const clean = cleanInvoiceInput(input);
    const profile = await this.profile(companyId, haulierId);
    const resolved = await this.resolve(companyId, haulierId, clean.currency, clean.lines);
    const party = await this.vatParty(haulierId);
    const papers = paperHolds({
      hasCopy: !!(input.fileName && input.fileBase64) || !!cur.invoice.fileStorageKey,
      duzp: clean.duzp,
      vatPayer: vatPayer(party),
      grossCzk: await grossCzk(clean),
    });
    const { blockReasons, holdReasons, match, published } = this.assess(
      profile,
      clean,
      resolved,
      [actor.userID || null, cur.invoice.createdByUserId, ...cur.invoice.enteredByUserIds],
      party,
      [...(await this.proofHolds(companyId, resolved)), ...papers],
    );
    const by = await userName(actor.userID);
    const approved = match.status === "APPROVED";
    const plans = approved
      ? await this.planReal(companyId, clean, resolved.map((r, n) => ({ id: String(n), targetKind: r.input.targetKind, targetId: r.input.targetId, invoiced: r.input.invoiced })), actor)
      : [];
    const file = await this.storeFile(companyId, input.fileName, input.fileBase64);

    const owed = await this.keepingFile(file, () => this.guardUnique(() =>
      inTx(async (tx) => {
        await this.assertFree(tx, companyId, haulierId, clean, resolved, cur.invoice.id);
        const { lines: _lines, ...header } = clean;
        const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, input.version, EDITABLE, {
          ...header,
          ...dueDates(clean, profile),
          ...identityValues(party),
          bankAccountPublished: published,
          status: match.status,
          blockReasons,
          holdReasons,
          difference: match.difference,
          ...this.autoApproval(match.status, actor),
          ...this.fileValues(file),
          // Whoever saves it is one of those who entered it (the version read keeps two saves apart).
          enteredByUserIds: savers(cur.invoice, actor.userID),
        });
        if (!row) throw APIError.aborted(INVOICE_CONFLICT);
        const lines = await haulierInvoiceRepository.replaceLines(tx, companyId, row.id, this.lineValues(resolved));
        await this.event(tx, companyId, actor, by, "haulier_invoice_updated", row, `Haulier invoice ${row.invoiceNumber} changed: ${statusText(row)}`);
        if (!approved) return [];
        const owed = await this.writeReal(tx, companyId, plans, lines);
        await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Haulier invoice ${row.invoiceNumber} approved automatically (exact match)`, AUTO_REASON);
        return owed;
      }),
    ));
    await this.deliver(owed);
    return toInvoice(await this.load(companyId, cur.invoice.id), profile, await haulierInvoiceRepository.paymentTrackingSince());
  }

  /**
   * Manager only, with a reason. Approves payment of an invoice with a difference. Refused - for
   * everyone - while the haulier fails the VAT bank-account check (worked out again now).
   */
  async approve(actor: Actor, id: string, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "approve a haulier invoice");
    const why = cleanReason(reason, "approval");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (cur.invoice.status === "APPROVED") throw APIError.failedPrecondition("The invoice is already approved");
    if (!APPROVABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition(`An invoice that is ${cur.invoice.status.toLowerCase().replace("_", " ")} cannot be approved`);
    if (!cur.lines.length) throw APIError.failedPrecondition("The invoice has no lines");
    const haulierId = cur.invoice.haulierCustomerId;
    // No payment without the invoice's copy and - from a VAT payer - its DUZP (Owl Council 3, F7).
    const party = await this.vatParty(haulierId);
    const papers = approvalPapersRefusal({ hasCopy: !!cur.invoice.fileStorageKey, duzp: cur.invoice.duzp, vatPayer: vatPayer(party) });
    if (papers) throw APIError.failedPrecondition(papers);
    const by = await userName(actor.userID);
    // The real cost is planned before the transaction: the plan asks Shipments for the jobs'
    // departments, and the haulier's lock is not held while another service answers. What it is
    // planned on here - each line's target, its price and the jobs sharing it - is read again under
    // the lock below, so a change in between is refused rather than sent as a stale real cost.
    const targets = await this.realTargets(companyId, cur.lines);
    const plans = await this.planReal(companyId, cur.invoice, cur.lines, actor, targets);
    let profile: HaulierProfile | null = null;
    const owed = await inTx(async (tx) => {
      await haulierInvoiceRepository.lockHaulier(tx, companyId, haulierId);
      // Worked out again under the haulier's lock: a claim decided, a price changed or the VAT
      // profile fixed (or broken) since the save counts - the payment is approved on today's figures.
      profile = await this.profile(companyId, haulierId);
      const blockReasons = invoiceBlockReasons(profile, cur.invoice.bankAccount, party);
      if (blockReasons.length) {
        throw APIError.failedPrecondition(`Payment cannot be approved (Czech VAT joint liability): ${blockReasons.join("; ")}`).withDetails({ blockReasons });
      }
      // The VAT register checked on or after the DUZP and within 7 days (Owl Council 3, D14 (a)).
      const vatCheck = vatCheckRefusal(profile?.vatCheckedAt ?? null, cur.invoice.duzp, businessDay(new Date()), party);
      if (vatCheck) throw APIError.failedPrecondition(vatCheck);
      // Four eyes: who entered the invoice, or last changed the haulier's bank accounts, can't approve its payment.
      if (actor.userID && (savers(cur.invoice).includes(actor.userID) || actor.userID === profile?.bankAccountsChangedByUserId)) {
        throw APIError.permissionDenied(FOUR_EYES);
      }
      const now = await this.resolve(
        companyId,
        haulierId,
        cur.invoice.currency,
        cur.lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, invoiced: l.invoiced, note: l.note })),
      );
      if (figuresChanged(cur.lines, now)) throw APIError.failedPrecondition(FIGURES_CHANGED);
      // The jobs' departments came from Shipments before the lock and are not read again (another
      // service's data is never locked here); the targets are ours, and must still be as planned.
      if (!sameRealTargets(targets, await this.realTargets(companyId, cur.lines))) throw APIError.aborted(TARGETS_CHANGED);
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, APPROVABLE, {
        status: "APPROVED",
        blockReasons: [],
        ...identityValues(party),
        bankAccountPublished: bankAccountCheck(profile, cur.invoice.bankAccount).published,
        approvedAt: new Date(),
        approvedByUserId: actor.userID || null,
        approvedBy: by,
        approvalReason: why,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      const owed = await this.writeReal(tx, companyId, plans, cur.lines);
      await this.event(tx, companyId, actor, by, "haulier_invoice_approved", row, `Haulier invoice ${row.invoiceNumber} approved with a difference of ${row.difference.toFixed(2)} ${row.currency}`, why);
      return owed;
    });
    await this.deliver(owed);
    return toInvoice(await this.load(companyId, cur.invoice.id), profile, await haulierInvoiceRepository.paymentTrackingSince());
  }

  /**
   * Manager only. Notes that an approved invoice was paid, on `paidOn` (a day not after today nor before the
   * invoice's issue day; today when not given). There is no accounting link yet: this is what "paid" means
   * (Council Outlay 7, step 6b, E7).
   */
  async markPaid(actor: Actor, id: string, paidOn: unknown, reason?: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "note a haulier invoice as paid");
    const companyId = actor.companyID;
    const today = businessDay(new Date());
    const day = paidOn === undefined || paidOn === null || paidOn === "" ? today : paidOnDay(paidOn);
    if (day > today) throw APIError.invalidArgument("The day it was paid cannot be after today");
    const cur = await this.load(companyId, id);
    if (cur.invoice.status !== "APPROVED") throw APIError.failedPrecondition("Only an approved invoice can be paid");
    if (cur.invoice.paidOn) throw APIError.failedPrecondition(`The invoice was already noted as paid on ${cur.invoice.paidOn}`);
    if (day < cur.invoice.issueDate) throw APIError.invalidArgument(`The day it was paid cannot be before the invoice was issued (${cur.invoice.issueDate})`);
    // Checked again on the day paid (Owl Council 3, D14 (a), H1): the haulier's VAT status and account as
    // they are now, and a VAT register check of the last 7 days. A payment made already despite them is
    // noted with the manager's reason, which the history keeps.
    const reasons = paymentReasons(await this.profile(companyId, cur.invoice.haulierCustomerId), cur.invoice.bankAccount, identityOf(cur.invoice), day);
    const why = reasons.length && typeof reason === "string" && reason.trim() ? cleanReason(reason, "payment") : null;
    if (reasons.length && !why) {
      throw APIError.failedPrecondition(`Before noting the payment: ${reasons.join("; ")}. If it was paid already, note it with the reason`).withDetails({ payReasons: reasons });
    }
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, ["APPROVED"], {
        paidOn: day,
        paidAt: new Date(),
        paidByUserId: actor.userID || null,
        paidBy: by,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      await this.event(
        tx,
        companyId,
        actor,
        by,
        "haulier_invoice_paid",
        row,
        `Haulier invoice ${row.invoiceNumber} paid on ${day}: ${row.totalGross.toFixed(2)} ${row.currency}${why ? ` - although: ${reasons.join("; ")}` : ""}`,
        why ?? undefined,
      );
    });
    return this.get(actor, id);
  }

  /** Manager only, with a reason: takes back a payment noted by mistake. */
  async markUnpaid(actor: Actor, id: string, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "take back a haulier invoice's payment");
    const why = cleanReason(reason, "taking the payment back");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (!cur.invoice.paidOn) throw APIError.failedPrecondition("The invoice is not noted as paid");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, ["APPROVED"], { paidOn: null, paidAt: null, paidByUserId: null, paidBy: null });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      await this.event(tx, companyId, actor, by, "haulier_invoice_unpaid", row, `Haulier invoice ${row.invoiceNumber}: the payment of ${cur.invoice.paidOn} taken back`, why);
    });
    return this.get(actor, id);
  }

  /** Manager only, with a reason. The invoice is not paid; its trips and deliveries may go on another invoice. */
  async reject(actor: Actor, id: string, reason: unknown): Promise<HaulierInvoice> {
    requireManager(actor.role, "reject a haulier invoice");
    const why = cleanReason(reason, "rejection");
    const companyId = actor.companyID;
    const cur = await this.load(companyId, id);
    if (cur.invoice.status === "REJECTED") throw APIError.failedPrecondition("The invoice is already rejected");
    if (!EDITABLE.includes(cur.invoice.status)) throw APIError.failedPrecondition("An approved invoice cannot be rejected");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      const row = await haulierInvoiceRepository.update(tx, companyId, cur.invoice.id, cur.invoice.version, EDITABLE, {
        status: "REJECTED",
        rejectedAt: new Date(),
        rejectedByUserId: actor.userID || null,
        rejectedBy: by,
        rejectReason: why,
      });
      if (!row) throw APIError.aborted(INVOICE_CONFLICT);
      await haulierInvoiceRepository.releaseLines(tx, companyId, row.id);
      await this.event(tx, companyId, actor, by, "haulier_invoice_rejected", row, `Haulier invoice ${row.invoiceNumber} rejected`, why);
    });
    const profile = await this.profile(companyId, cur.invoice.haulierCustomerId);
    return toInvoice(await this.load(companyId, cur.invoice.id), profile, await haulierInvoiceRepository.paymentTrackingSince());
  }

  // A unique index refused the write (a save at the same moment got there first).
  private async guardUnique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (isUniqueViolation(err)) throw APIError.alreadyExists("This invoice number or one of its trips is already on another invoice of the haulier");
      throw err;
    }
  }

  // ---- reading ----------------------------------------------------------------------------------

  async get(actor: Actor, id: string): Promise<HaulierInvoice> {
    const stored = await this.load(actor.companyID, id);
    return toInvoice(stored, await this.profile(actor.companyID, stored.invoice.haulierCustomerId), await haulierInvoiceRepository.paymentTrackingSince());
  }

  /**
   * The newest invoices (at most 1000) of the status and haulier; with how many there are in all and
   * every status counted over all of them (the open ones read to work their status out), so a cut
   * list is said and never counted from.
   */
  async list(
    actor: Actor,
    filter: { status?: HaulierInvoiceStatus; haulierCustomerId?: string },
  ): Promise<{ invoices: HaulierInvoice[]; listed: number; total: number; truncated: boolean; counts: HaulierInvoiceCounts }> {
    const status = filter.status || undefined;
    if (status && !INVOICE_STATUSES.includes(status)) throw bad("Unknown status");
    const haulierCustomerId = filter.haulierCustomerId || undefined;
    if (haulierCustomerId && !isUuid(haulierCustomerId)) throw bad("Unknown haulier");
    const companyId = actor.companyID;
    // An open invoice's status is worked out on reading: it is filtered by that, not the stored one.
    const statuses = !status ? undefined : OPEN_STATUSES.includes(status) ? OPEN_STATUSES : [status];
    const [stored, byStored, openRead, since] = await Promise.all([
      haulierInvoiceRepository.list(companyId, { statuses, haulierCustomerId }),
      haulierInvoiceRepository.statusCounts(companyId, haulierCustomerId),
      statuses === OPEN_STATUSES ? Promise.resolve(null) : haulierInvoiceRepository.list(companyId, { statuses: OPEN_STATUSES, haulierCustomerId }),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const open = openRead ?? stored;
    const profiles = await haulierRepository.findMany(companyId, [...new Set([...stored, ...open].map((s) => s.invoice.haulierCustomerId))]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    const shown = (s: StoredInvoice) => toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, since);
    const invoices = stored.map(shown);
    const counts: HaulierInvoiceCounts = { DRAFT: 0, MATCHED: 0, NEEDS_APPROVAL: 0, APPROVED: 0, BLOCKED: 0, REJECTED: 0 };
    for (const r of byStored) if (!OPEN_STATUSES.includes(r.status)) counts[r.status] += r.n;
    for (const i of open.map(shown)) counts[i.status] += 1;
    // What the list's own read matches in all: more than it read is a cut list.
    const matching = byStored.reduce((n, r) => n + (!statuses || statuses.includes(r.status) ? r.n : 0), 0);
    return {
      invoices: status ? invoices.filter((i) => i.status === status) : invoices,
      listed: stored.length,
      total: status ? counts[status] : matching,
      truncated: matching > stored.length,
      counts,
    };
  }

  /**
   * A haulier's approved invoices not noted as paid, for the Customer Database's What we owe (Council Review 5,
   * C-1): every one of them up to 10,000 (the soonest due first), without lines, each saying whether its
   * payment is noted here.
   */
  async unpaidOf(companyId: string, haulierCustomerId: string): Promise<{ invoices: UnpaidHaulierInvoice[]; truncated: boolean }> {
    if (typeof haulierCustomerId !== "string" || !isUuid(haulierCustomerId)) throw bad("Unknown haulier");
    const [rows, since] = await Promise.all([
      haulierInvoiceRepository.unpaidApproved(companyId, haulierCustomerId, MAX_UNPAID + 1),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const invoices = rows.slice(0, MAX_UNPAID).map((r) => ({
      id: r.id,
      invoiceNumber: r.invoiceNumber,
      issueDate: r.issueDate,
      dueDate: r.dueDate,
      totalGross: r.totalGross,
      currency: r.currency,
      paymentTracked: paymentTracked({ paidOn: null, approvedAt: r.approvedAt }, since),
    }));
    return { invoices, truncated: rows.length > MAX_UNPAID };
  }

  /** Stored invoices as Trucking shows them: an open one's status and block reasons worked out against its haulier's profile now. */
  private async shownAll(companyId: string, stored: StoredInvoice[]): Promise<HaulierInvoice[]> {
    if (!stored.length) return [];
    const [profiles, since] = await Promise.all([
      haulierRepository.findMany(companyId, [...new Set(stored.map((s) => s.invoice.haulierCustomerId))]),
      haulierInvoiceRepository.paymentTrackingSince(),
    ]);
    const profileOf = new Map(profiles.map((p) => [p.profile.customerId, toProfile(p)]));
    return stored.map((s) => toInvoice(s, profileOf.get(s.invoice.haulierCustomerId) ?? null, since));
  }

  /**
   * The company's live invoices for Finance → Accounts Payable (read only), newest issued first: a page of them,
   * how many match in all, and whether that is more than handed. Filtered by the status Trucking shows, so an
   * open invoice is matched on its status worked out now, never the stored one. No statuses = every invoice.
   */
  async factsOf(
    companyId: string,
    req: { statuses?: unknown; limit?: unknown; offset?: unknown },
  ): Promise<{ invoices: HaulierInvoiceFact[]; total: number; truncated: boolean }> {
    if (req.statuses !== undefined && req.statuses !== null && !Array.isArray(req.statuses)) throw bad("Unknown status");
    const asked = (req.statuses ?? []) as unknown[];
    if (asked.some((s) => !INVOICE_STATUSES.includes(s as HaulierInvoiceStatus))) throw bad("Unknown status");
    const wanted = asked.length ? [...new Set(asked as HaulierInvoiceStatus[])] : null;
    const limit = wholeIn(req.limit, 1, MAX_FACTS, MAX_FACTS, "limit");
    const offset = wholeIn(req.offset, 0, Number.MAX_SAFE_INTEGER, 0, "offset");

    // An open invoice stays open when its status is worked out again (DRAFT, NEEDS_APPROVAL or BLOCKED among
    // themselves), so the stored status filters exactly unless only some open statuses are asked for: then the
    // open invoices are worked out first and the ones now in an asked status are matched by id.
    let filter: { statuses?: HaulierInvoiceStatus[]; ids?: string[] } = wanted ? { statuses: wanted } : {};
    let openCut = false;
    const openWanted = (wanted ?? []).filter((s) => OPEN_STATUSES.includes(s));
    if (openWanted.length && openWanted.length < OPEN_STATUSES.length) {
      const open = await haulierInvoiceRepository.page(companyId, { statuses: OPEN_STATUSES }, MAX_OPEN_READ, 0);
      openCut = open.total > open.stored.length;
      const ids = (await this.shownAll(companyId, open.stored)).filter((inv) => openWanted.includes(inv.status)).map((inv) => inv.id);
      filter = { statuses: wanted!.filter((s) => !OPEN_STATUSES.includes(s)), ids };
    }
    const { stored, total } = await haulierInvoiceRepository.page(companyId, filter, limit, offset);
    // Worked out again for the page: one whose haulier changed between the two reads is left out, never mis-labelled.
    const invoices = (await this.shownAll(companyId, stored)).filter((inv) => !wanted || wanted.includes(inv.status)).map(toFact);
    return { invoices, total, truncated: openCut || offset + stored.length < total };
  }

  /**
   * The haulier's done trips and partner deliveries not yet on an approved invoice (those on an
   * invoice still open are marked alreadyInvoiced), oldest first; expected = cost − claims.
   */
  async candidates(actor: Actor, haulierCustomerId: string): Promise<HaulierInvoiceCandidate[]> {
    const companyId = actor.companyID;
    if (typeof haulierCustomerId !== "string" || !isUuid(haulierCustomerId)) throw bad("Choose a haulier");
    const [trips, legs] = await Promise.all([
      haulierInvoiceRepository.doneTrips(companyId, haulierCustomerId),
      haulierInvoiceRepository.donePartnerLegs(companyId, haulierCustomerId),
    ]);
    const all: (Omit<HaulierInvoiceCandidate, "claimed" | "expected" | "alreadyInvoiced"> & { cost: number })[] = [
      ...trips.map((t) => ({ kind: "TRIP" as const, id: t.id, ref: t.ref, date: t.plannedPickupDate, cost: t.buy!.total, currency: t.buy!.currency })),
      ...legs.map(({ leg, consignment: c }) => ({
        kind: "PARTNER_LEG" as const,
        id: leg.id,
        ref: `${c.ref} partner delivery`,
        date: c.deliveredAt ? businessDay(c.deliveredAt) : c.pickupDate,
        cost: leg.buy!.total,
        currency: leg.buy!.currency,
      })),
    ];
    if (!all.length) return [];
    const targets = all.map((x) => ({ kind: x.kind, id: x.id }));
    const [uses, claims] = await Promise.all([haulierInvoiceRepository.targetUses(companyId, targets), haulierClaims.claimedFor(companyId, targets)]);
    const approved = new Set(uses.filter((u) => u.status === "APPROVED").map((u) => targetKey(u.targetKind, u.targetId)));
    const open = new Set(uses.filter((u) => u.status !== "APPROVED").map((u) => targetKey(u.targetKind, u.targetId)));
    return all
      .filter((x) => !approved.has(targetKey(x.kind, x.id)))
      .map(({ cost, ...x }) => {
        const claimed = round2(claims.get(x.id) ?? 0);
        return { ...x, expected: round2(cost - claimed), claimed, alreadyInvoiced: open.has(targetKey(x.kind, x.id)) };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  }

  /** The uploaded copy of the invoice. */
  async file(actor: Actor, id: string): Promise<FileDownload> {
    const { invoice } = await this.load(actor.companyID, id);
    if (!invoice.fileStorageKey || !invoice.fileName) throw APIError.notFound("No file was uploaded with this invoice");
    const bytes = await truckingDocumentBucket.download(invoice.fileStorageKey);
    return { fileName: invoice.fileName, fileBase64: bytes.toString("base64"), contentType: servedFileType(invoice.fileContentType ?? "") };
  }
}

/** The status in words for the history. */
function statusText(r: Pick<TruckingHaulierInvoiceRecord, "status" | "difference" | "currency" | "blockReasons" | "holdReasons">): string {
  switch (r.status) {
    case "APPROVED":
      return "exact match";
    case "BLOCKED":
      return `blocked - ${r.blockReasons.join("; ")}`;
    case "NEEDS_APPROVAL":
      if (r.difference === 0 && r.holdReasons?.length) return `exact match held for a manager's approval - ${r.holdReasons.join("; ")}`;
      return `difference ${r.difference.toFixed(2)} ${r.currency}, needs a manager's approval${r.holdReasons?.length ? ` (also: ${r.holdReasons.join("; ")})` : ""}`;
    default:
      return r.status.toLowerCase();
  }
}

export const haulierInvoiceService = new HaulierInvoiceService();
