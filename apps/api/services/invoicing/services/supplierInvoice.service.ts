import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, fx, shipments, trucking } from "~encore/clients";
import { addDays, businessDay, isRealYmd } from "../../../lib/businessDate";
import { companyUsersWithRoles, userEmailOf } from "../../../lib/companyUsers";
import type { Actor } from "../../../lib/rbac";
import { canDecideQuoteInquiry } from "../../../lib/salesPolicy";
import { isUniqueViolation } from "../../../lib/db/errors";
import { isUuid } from "../../../lib/uuid";
import { assertMaxChars } from "../../../lib/textLength";
import { toDecimal } from "../lib/amounts";
import { BILLED_LATE_DECIDED } from "../lib/billedLock";
import { isCreditNoteRow } from "../lib/invoiceLines";
import { dayText } from "../lib/issueWarnings";
import { INVOICED } from "../lib/shipmentStatus";
import { CANCELLED_STATUS } from "../lib/supplierCosts";
import {
  approvalProblem,
  claimsOf,
  creditNoteProblem,
  daysOverdue,
  detailMarksOf,
  dueDayOf,
  holdsPayment,
  lineAmount,
  marksOf,
  missingAmountProblem,
  mixedCurrencyProblem,
  invoiceNumberKey,
  payableAmounts,
  paymentProblem,
  otherLegalForm,
  recordNumberKey,
  sameNumberOf,
  sumByCurrency,
  sumPayable,
  supplierKeyOf,
  vatStopOf,
  type EarlierNumber,
  type SameNumberInvoice,
  type SupplierFactsLike,
  type SupplierOfLine,
} from "../lib/supplierInvoices";
import { supplierInvoiceRepository as repo, type SyncScope, type Tx } from "../repositories/supplierInvoice.repository";
import { supplierInvoicesLock } from "../repositories/billingCurrencyLock.repository";
import { invoiceRepository } from "../repositories/invoice.repository";
import { buyingLineText, masterJobLineText } from "../lib/costHistory";
import { tellCostHistory, tellMasterJobCostHistory } from "./costHistory.service";
import type { LineEditor } from "./lineEditor";
import { collectionOf, NOT_BILLED } from "./agentCollection";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import type { InvoiceCostRecord } from "../schemas/invoiceCost.schema";
import type { MasterJobCostRecord } from "../schemas/masterJobCost.schema";
import type { SupplierInvoiceRecord, SupplierInvoiceSource } from "../schemas/supplierInvoice.schema";
import type {
  PayableClaimItem,
  NotCollectedItem,
  PayableDetailResponse,
  PayableDocumentFile,
  PayableExpectedItem,
  PayableHaulierItem,
  PayableInvoiceItem,
  PayableLineItem,
  PayableNoticeItem,
  PayablesForMeResponse,
  PayablesResponse,
} from "../interfaces/interfaces";

// Finance → Accounts Payable (Council Outlay 9, D1–D20 as the chair recommended, 17 Nov 2026). One row per
// supplier invoice (schemas/supplierInvoice): booked when its first line is, approved or refused by a manager,
// paid as a note of what the accounting system paid. Everyone reads it; managers act (D5). The job's lines stay
// the truth for cost and profit; the record holds what belongs to the invoice as a whole.

const LIST_LIMIT = 2000;
const EXPECTED_LIMIT = 1000;
const PER_CALL = 500;
const CLAIM_IDS_PER_CALL = 2000;
const BELL_DAYS = 7;
const MIN_REASON = 3;
const DAY = 86_400_000;
const RATE_DAYS_AT_ONCE = 4;

/** An invoice waiting for approval again: its decision is gone. */
const NOT_DECIDED = { status: "booked" as const, decidedByUserId: null, decidedBy: "", decidedAt: null, decisionReason: "", selfDecision: false };

const notThere = () => APIError.notFound("This supplier invoice is not there");
const changedMeanwhile = () => APIError.aborted("This invoice changed meanwhile: open it again to see how it is now");
const managersOnly = () => APIError.permissionDenied("Only a manager approves, refuses and marks supplier invoices paid");

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
const sameEmail = (a: string, b: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

interface JobFacts {
  id: string;
  jobNumber: string;
  customer: string;
  status: string;
  invoicingStatus: string;
  personInCharge: string;
  holidayCover: string;
  createdOn?: string;
}

type SupplierFacts = SupplierFactsLike & { id: string; companyName: string };

/** What the rows need from the other services, read for a set of invoices and estimates at once. */
interface Context {
  jobs: Map<string, JobFacts>;
  masters: Map<string, { mczNumber: string; personInCharge: string; holidayCover: string; shipmentIds: string[] }>;
  facts: Map<string, SupplierFacts>;
  claims: PayableClaimFact[];
  /** Whether the claims could be read */
  claimsRead: boolean;
  /** The live invoices that have the number of one of these */
  sameNumber: (SameNumberInvoice & { numberKey: string })[];
  /** The numbers each invoice had before they were corrected, by its id */
  earlierNumbers: Map<string, EarlierNumber[]>;
  /** Whether the supplier facts could be read (an approval needs them) */
  factsRead: boolean;
  /** The day each job was first invoiced to the customer (an invoice that stands) */
  billedOn: Map<string, string>;
  /** The shipments that carry a share of a master job's line, by the line's id */
  shareShipments: Map<string, string[]>;
  /** The ČNB rates (CZK per 1 unit) of the days asked for: only of invoices in several currencies with no total entered */
  rates: Map<string, Map<string, number>>;
}

type PayableClaimFact = Awaited<ReturnType<typeof shipments._internalCostClaims>>["claims"][number];

async function jobsOf(ids: string[]): Promise<Map<string, JobFacts>> {
  if (!ids.length) return new Map();
  const answers = await Promise.all(chunks(ids, PER_CALL).map((batch) => shipments._internalShipmentBasics({ ids: batch })));
  return new Map(answers.flatMap((a) => a.shipments.map((j) => [j.id, j] as const)));
}

async function mastersOf(ids: string[]): Promise<Context["masters"]> {
  if (!ids.length) return new Map();
  const answers = await Promise.all(chunks(ids, PER_CALL).map((batch) => shipments._internalMasterJobBasics({ ids: batch })));
  return new Map(answers.flatMap((a) => a.masterJobs.map((j) => [j.id, j] as const)));
}

async function factsOf(ids: string[]): Promise<Map<string, SupplierFacts>> {
  if (!ids.length) return new Map();
  const answers = await Promise.all(chunks(ids, PER_CALL).map((batch) => customers._internalSupplierFacts({ ids: batch })));
  return new Map(answers.flatMap((a) => a.suppliers.map((f) => [f.id, f as SupplierFacts] as const)));
}

async function claimsFor(companyId: string, shipmentIds: string[], invoiceIds: string[]): Promise<PayableClaimFact[]> {
  if (!shipmentIds.length && !invoiceIds.length) return [];
  const calls = [
    ...chunks(shipmentIds, CLAIM_IDS_PER_CALL).map((ids) => shipments._internalCostClaims({ shipmentIds: ids })),
    ...chunks(invoiceIds, CLAIM_IDS_PER_CALL).map((ids) => shipments._internalCostClaims({ supplierInvoiceIds: ids })),
  ];
  const seen = new Map<string, PayableClaimFact>();
  for (const answer of await Promise.all(calls)) for (const c of answer.claims) seen.set(c.id, c);
  const claims = [...seen.values()];
  // A claim tied to an invoice record that was merged into another (the supplier linked, the number put right on every
  // line) disputes the one its lines are on now; tied to one gone otherwise, it disputes the invoice by its number on
  // the job, as one typed before it could be tied: it still holds the payment.
  const tied = [...new Set(claims.map((c) => c.supplierInvoiceId).filter((id): id is string => !!id))];
  const live = tied.length ? await repo.liveIds(companyId, tied) : new Set<string>();
  const dead = tied.filter((id) => !live.has(id));
  if (!dead.length) return claims;
  const successors = await repo.successorsOf(companyId, dead);
  const standing = successors.size ? await repo.liveIds(companyId, [...new Set(successors.values())]) : new Set<string>();
  return claims.map((c) => {
    if (!c.supplierInvoiceId || live.has(c.supplierInvoiceId)) return c;
    const into = successors.get(c.supplierInvoiceId);
    return { ...c, supplierInvoiceId: into && standing.has(into) ? into : null };
  });
}

/** The jobs and master jobs a refused invoice billed, as its kept lines say: none of them is on it any more. */
const refusedOwners = (h: SupplierInvoiceRecord, table: "invoice_cost" | "master_job_cost") =>
  h.status === "refused" ? h.refusedLines.filter((l) => l.table === table).map((l) => l.ownerId) : [];

const supplierIdOf = (h: Pick<SupplierInvoiceRecord, "supplierCustomerId" | "haulierId">) => h.supplierCustomerId ?? h.haulierId;

/**
 * The earliest day the invoice may be noted paid: the day it was received. Never stamped (gathered from older lines,
 * a master job's), it was paid before Accounts Payable existed, so any past day may be noted (null).
 */
const paidNotBefore = (h: Pick<SupplierInvoiceRecord, "receivedAt">) => (h.receivedAt ? businessDay(h.receivedAt) : null);

const costLineItem = (l: InvoiceCostRecord, jobs: Map<string, JobFacts>): PayableLineItem => {
  const job = jobs.get(l.shipmentId);
  const estimate = l.estAmount !== null ? lineAmount(l.estAmount, l.estQty) : null;
  const amount = l.realAmount !== null ? lineAmount(l.realAmount, l.realQty) : null;
  return {
    lineId: l.id,
    kind: "job",
    shipmentId: l.shipmentId,
    masterJobId: null,
    jobNumber: job?.jobNumber ?? "",
    customer: job?.customer ?? "",
    category: l.category,
    description: l.description,
    estimate,
    estCurrency: l.estCurrency,
    amount,
    currency: l.realCurrency,
    difference: estimate !== null && amount !== null && l.estCurrency === l.realCurrency ? Math.round((amount - estimate) * 100) / 100 : null,
    jobInvoicingStatus: job?.invoicingStatus ?? "",
  };
};

const masterLineItem = (l: MasterJobCostRecord, masters: Context["masters"]): PayableLineItem => {
  const estimate = l.estAmount !== null ? lineAmount(l.estAmount, l.estQty) : null;
  const amount = l.realAmount !== null ? lineAmount(l.realAmount, l.realQty) : null;
  return {
    lineId: l.id,
    kind: "master_job",
    shipmentId: null,
    masterJobId: l.masterJobId,
    jobNumber: masters.get(l.masterJobId)?.mczNumber ?? "",
    customer: "",
    category: l.category,
    description: l.description,
    estimate,
    estCurrency: l.estCurrency,
    amount,
    currency: l.realCurrency,
    difference: estimate !== null && amount !== null && l.estCurrency === l.realCurrency ? Math.round((amount - estimate) * 100) / 100 : null,
    jobInvoicingStatus: "",
  };
};

/** What an invoice's lines bill, per currency: a refused one's as they were when it was refused. */
const billedOf = (h: SupplierInvoiceRecord, lines: readonly Pick<InvoiceCostRecord, "realAmount" | "realQty" | "realCurrency">[]) =>
  sumByCurrency((h.status === "refused" ? h.refusedLines : lines.filter((l) => l.realAmount !== null)).map((l) => ({ amount: lineAmount(l.realAmount, l.realQty), currency: l.realCurrency })));

/** The day whose ČNB rate an invoice in several currencies is estimated at: its issue day, else the day it was booked. */
const rateDayOf = (h: SupplierInvoiceRecord): string => {
  const [day, today] = [h.issueDate ?? businessDay(h.receivedAt ?? h.createdAt), businessDay(new Date())];
  return day > today ? today : day;
};

/** The rates the estimates of these invoices need, by day, a few days at a time; a day not read is left out. */
async function ratesFor(headers: SupplierInvoiceRecord[], lines: readonly (InvoiceCostRecord | MasterJobCostRecord)[]): Promise<Context["rates"]> {
  const linesBy = new Map<string, (InvoiceCostRecord | MasterJobCostRecord)[]>();
  for (const l of lines) if (l.supplierInvoiceId) linesBy.set(l.supplierInvoiceId, [...(linesBy.get(l.supplierInvoiceId) ?? []), l]);
  const days = [...new Set(headers.filter((h) => mixedCurrencyProblem(h, billedOf(h, linesBy.get(h.id) ?? []))).map(rateDayOf))];
  const out: Context["rates"] = new Map();
  for (const some of chunks(days, RATE_DAYS_AT_ONCE)) {
    await Promise.all(
      some.map(async (date) => {
        try {
          out.set(date, new Map((await fx.fxRatesOn({ date })).rates.map((r) => [r.currency, r.rate])));
        } catch (err) {
          log.warn(err, "the ČNB rates could not be read for a supplier invoice in several currencies", { date });
        }
      }),
    );
  }
  return out;
}

/**
 * Why an invoice can't be approved or paid for its lines' amounts, or null (mock council M2: any line with no real
 * cost; lines in several currencies with no total of the document). The job numbers are read only when a line is empty, to name it; when they can't be read the line is named
 * without one - the refusal stands either way.
 */
async function missingAmountOf(h: SupplierInvoiceRecord, costLines: InvoiceCostRecord[], masterLines: MasterJobCostRecord[]): Promise<string | null> {
  const all = [...costLines, ...masterLines];
  // With every amount in, a credit note's must lower the cost, and there must be one amount to pay.
  if (all.length && all.every((l) => l.realAmount !== null)) {
    const amounts = billedOf(h, all);
    return creditNoteProblem(h.kind, amounts) ?? mixedCurrencyProblem(h, amounts);
  }
  // None with an amount reads "no amount yet", with no line to name.
  const toName = all.some((l) => l.realAmount !== null);
  const [jobs, masters] = toName
    ? await Promise.all([
        jobsOf([...new Set(costLines.filter((l) => l.realAmount === null).map((l) => l.shipmentId))]).catch(() => new Map<string, JobFacts>()),
        mastersOf([...new Set(masterLines.filter((l) => l.realAmount === null).map((l) => l.masterJobId))]).catch((): Context["masters"] => new Map()),
      ])
    : [new Map<string, JobFacts>(), new Map() as Context["masters"]];
  return missingAmountProblem([...costLines.map((l) => costLineItem(l, jobs)), ...masterLines.map((l) => masterLineItem(l, masters))]);
}

const notCollectedWords = (items: readonly NotCollectedItem[]): string => items.map((i) => `${i.jobNumber || "a job"} ${i.amount.toFixed(2)} ${i.currency}`).join(", ");

const claimItem = (c: PayableClaimFact, invoiceId: string): PayableClaimItem => ({
  id: c.id,
  shipmentId: c.shipmentId,
  status: c.status,
  reason: c.reason,
  claimAmount: c.claimAmount,
  claimCurrency: c.claimCurrency,
  amountText: c.amount,
  linked: c.supplierInvoiceId === invoiceId,
});

/** A cost is still expected on a job that is there and not cancelled. */
const isExpectedJob = (job: JobFacts | undefined): job is JobFacts => !!job && job.status !== CANCELLED_STATUS;

const isOpen = (h: Pick<PayableInvoiceItem, "status" | "paidOn">) => h.status !== "refused" && !h.paidOn;

// What a line bills: a change of any of these is a change of the invoice.
const BILLING_FIELDS = ["realAmount", "realQty", "realCurrency", "invoiceNumber", "vendor", "supplierCustomerId", "haulierId"];
const SUPPLIER_FIELDS = new Set(["vendor", "supplierCustomerId", "haulierId"]);
const NUMERIC_FIELDS = new Set(["realAmount", "realQty"]);
/** Whether a field keeps its value: amounts as numbers ("1000" is "1000.00"), the rest as text, null as "". */
function sameValue(field: string, a: unknown, b: unknown): boolean {
  const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  if (NUMERIC_FIELDS.has(field)) return Number(a) === Number(b);
  return String(a) === String(b);
}

class SupplierInvoiceService {
  canDecide = (actor: Actor) => canDecideQuoteInquiry(actor.role);

  private requireManager(actor: Actor) {
    if (!this.canDecide(actor)) throw managersOnly();
  }

  /** Reads what the rows of these invoices (and estimates) need from the other services, at once. */
  private async context(
    companyId: string,
    costLines: InvoiceCostRecord[],
    masterLines: MasterJobCostRecord[],
    headers: SupplierInvoiceRecord[],
    extra: { shipmentIds?: string[]; masterJobIds?: string[] } = {},
  ): Promise<Context> {
    const masterIds = [...new Set([...masterLines.map((l) => l.masterJobId), ...headers.flatMap((h) => refusedOwners(h, "master_job_cost")), ...(extra.masterJobIds ?? [])])];
    const [masters, shareShipments] = await Promise.all([mastersOf(masterIds), repo.shareShipmentsOf(companyId, masterLines)]);
    // A master job's invoice bills its shipments: they say whether the customer was billed, and a claim is raised on them.
    const houses = [...masters.values()].flatMap((m) => m.shipmentIds);
    const claimShipments = [...new Set([...costLines.map((l) => l.shipmentId), ...houses])];
    const shipmentIds = [...new Set([...claimShipments, ...headers.flatMap((h) => refusedOwners(h, "invoice_cost")), ...[...shareShipments.values()].flat(), ...(extra.shipmentIds ?? [])])];
    const supplierIds = [...new Set(headers.map(supplierIdOf).filter((id): id is string => !!id))];
    const [jobs, factsAnswer, claimsAnswer, billedOn, sameNumber, earlierNumbers, rates] = await Promise.all([
      jobsOf(shipmentIds),
      factsOf(supplierIds).then(
        (facts) => ({ facts, read: true }),
        (err) => {
          log.warn(err, "supplier facts could not be read for Accounts Payable");
          return { facts: new Map<string, SupplierFacts>(), read: false };
        },
      ),
      claimsFor(companyId, claimShipments, headers.map((h) => h.id)).then(
        (claims) => ({ claims, read: true }),
        (err) => {
          log.warn(err, "cost claims could not be read for Accounts Payable");
          return { claims: [] as PayableClaimFact[], read: false };
        },
      ),
      invoiceRepository.firstBilledOn(companyId, claimShipments),
      repo.withNumbers(companyId, headers.filter((h) => h.status !== "refused").map((h) => h.numberKey)),
      repo.earlierNumbers(companyId, headers.map((h) => h.id)),
      ratesFor(headers, [...costLines, ...masterLines]),
    ]);
    return { rates, jobs, masters, facts: factsAnswer.facts, factsRead: factsAnswer.read, claims: claimsAnswer.claims, claimsRead: claimsAnswer.read, billedOn, sameNumber, earlierNumbers, shareShipments };
  }

  /** The rows of these invoices as Accounts Payable shows them. */
  private async rows(actor: Actor, headers: SupplierInvoiceRecord[], today: string, email: string): Promise<{ rows: PayableInvoiceItem[]; factsRead: boolean; claimsRead: boolean }> {
    const ids = headers.map((h) => h.id);
    const [costLines, masterLines] = await Promise.all([repo.costLinesOf(actor.companyID, ids), repo.masterLinesOf(actor.companyID, ids)]);
    const ctx = await this.context(actor.companyID, costLines, masterLines, headers);
    return { rows: this.build(headers, costLines, masterLines, ctx, today, email), factsRead: ctx.factsRead, claimsRead: ctx.claimsRead };
  }

  private build(
    headers: SupplierInvoiceRecord[],
    costLines: InvoiceCostRecord[],
    masterLines: MasterJobCostRecord[],
    ctx: Context,
    today: string,
    email: string,
  ): PayableInvoiceItem[] {
    const costBy = new Map<string, InvoiceCostRecord[]>();
    for (const l of costLines) if (l.supplierInvoiceId) costBy.set(l.supplierInvoiceId, [...(costBy.get(l.supplierInvoiceId) ?? []), l]);
    const masterBy = new Map<string, MasterJobCostRecord[]>();
    for (const l of masterLines) if (l.supplierInvoiceId) masterBy.set(l.supplierInvoiceId, [...(masterBy.get(l.supplierInvoiceId) ?? []), l]);
    // The same number from more than one supplier among the live invoices: maybe one invoice booked twice.
    const byNumber = new Map<string, SameNumberInvoice[]>();
    for (const i of ctx.sameNumber) byNumber.set(i.numberKey, [...(byNumber.get(i.numberKey) ?? []), i]);
    const now = new Date();
    return headers.map((h) => {
      const own = costBy.get(h.id) ?? [];
      const masters = masterBy.get(h.id) ?? [];
      const lines = [...own.map((l) => costLineItem(l, ctx.jobs)), ...masters.map((l) => masterLineItem(l, ctx.masters))];
      const amounts = billedOf(h, [...own, ...masters]);
      const supplierId = supplierIdOf(h);
      const facts = supplierId ? (ctx.facts.get(supplierId) ?? null) : null;
      const bookedAt = h.receivedAt ?? h.createdAt;
      const { due, source } = dueDayOf({ dueDate: h.dueDate, receivedAt: bookedAt, kind: h.kind }, facts?.paymentDays ?? null);
      // Its own jobs (a refused one's as its kept lines say), its master jobs, and the shipments it bills through them.
      const ownJobIds = [...new Set([...own.map((l) => l.shipmentId), ...refusedOwners(h, "invoice_cost")])];
      const ownMasters = [...new Set([...masters.map((l) => l.masterJobId), ...refusedOwners(h, "master_job_cost")])].flatMap((id) => ctx.masters.get(id) ?? []);
      const shipmentIds = [...new Set([...own.map((l) => l.shipmentId), ...ownMasters.flatMap((m) => m.shipmentIds)])];
      const claims = claimsOf({ id: h.id, numberKey: h.numberKey, shipmentIds, earlierNumbers: ctx.earlierNumbers.get(h.id) }, ctx.claims);
      const payable = payableAmounts(h, amounts, ctx.rates.get(rateDayOf(h)));
      const jobs = [...new Set([...ownJobIds.map((id) => ctx.jobs.get(id)?.jobNumber ?? ""), ...ownMasters.map((m) => m.mczNumber)].filter(Boolean))].sort();
      const theirs = [...ownJobIds.flatMap((id) => ctx.jobs.get(id) ?? []), ...ownMasters];
      const mine = !!email && theirs.some((j) => sameEmail(j.personInCharge, email) || sameEmail(j.holidayCover, email));
      const billedJobs = shipmentIds.flatMap((id) => ctx.jobs.get(id) ?? []).filter((j) => j.invoicingStatus === INVOICED);
      const partlyBilled = shipmentIds.some((id) => ctx.billedOn.has(id) && ctx.jobs.get(id)?.invoicingStatus !== INVOICED);
      return {
        id: h.id,
        supplierCustomerId: h.supplierCustomerId,
        haulierId: h.haulierId,
        supplier: facts?.companyName || h.vendor,
        vendor: h.vendor,
        invoiceNumber: h.invoiceNumber,
        kind: h.kind,
        issueDate: h.issueDate,
        due,
        dueSource: source,
        // Overdue from the due day on, approved or not (the Accounts Payable council's rule): the supplier waits for its
        // money whoever holds the invoice up here, so one still waiting for approval ages too. ON PURPOSE not the rule of a
        // haulier's invoice (trucking haulierInvoice.service, Council Outlay 16, F7), overdue only once approved - until
        // then Trucking chases it as "to approve, due soon". Do not make the two alike without a decision.
        daysOverdue: h.status === "refused" || h.paidOn ? 0 : daysOverdue(due, today),
        bookedOn: businessDay(bookedAt),
        paidNotBefore: paidNotBefore(h),
        amounts,
        payable,
        totalNet: h.totalNet,
        vatAmount: h.vatAmount,
        totalGross: h.totalGross,
        currency: h.currency,
        status: h.status,
        paidOn: h.paidOn,
        paidBy: h.paidBy,
        decidedBy: h.decidedBy,
        decidedAt: h.decidedAt?.toISOString() ?? null,
        decisionReason: h.decisionReason,
        selfDecision: h.selfDecision,
        source: h.source,
        enteredBy: h.enteredBy,
        document:
          h.documentShipmentId && h.documentAttachmentId ? { shipmentId: h.documentShipmentId, attachmentId: h.documentAttachmentId, name: h.documentName } : null,
        lines,
        jobs,
        marks: [
          ...marksOf(h, facts, h.status === "refused" ? false : sameNumberOf(h, facts?.companyName ?? "", byNumber.get(h.numberKey) ?? []), now, ctx.factsRead),
          ...(h.status === "refused" ? [] : detailMarksOf(h, amounts, today)),
        ],
        claims: claims.map((c) => claimItem(c, h.id)),
        claimJobs: shipmentIds.flatMap((id) => ctx.jobs.get(id) ?? []).map((j) => ({ shipmentId: j.id, jobNumber: j.jobNumber })),
        shareJobs: [...new Set(masters.flatMap((l) => ctx.shareShipments.get(l.id) ?? []))]
          .filter((id) => !shipmentIds.includes(id))
          .flatMap((id) => ctx.jobs.get(id)?.jobNumber ?? [])
          .sort(),
        sharesSplit: masters.some((l) => ctx.shareShipments.has(l.id)),
        vatStop: vatStopOf(facts),
        supplierGone: !!supplierId && ctx.factsRead && !facts,
        claimed: holdsPayment(claims),
        mine,
        // Why Approve and Mark paid are refused for its amounts (mock council M2): a line with no real cost, or a credit note that adds cost.
        missingAmount: h.status === "refused" ? "" : (missingAmountProblem(lines) ?? creditNoteProblem(h.kind, amounts) ?? mixedCurrencyProblem(h, amounts) ?? ""),
        aboveEstimate: lines.some((l) => l.difference !== null && l.difference > 0.005),
        jobBilled: billedJobs.length > 0,
        jobPartlyBilled: partlyBilled,
        arrivedAfterBilling: shipmentIds.some((id) => {
          const billed = ctx.billedOn.get(id);
          return !!billed && businessDay(bookedAt) >= billed;
        }),
        version: h.version,
      };
    });
  }

  /** The e-mail of the signed-in user, or "" when it can't be read (only "mine" depends on it). */
  private async emailOrNothing(actor: Actor): Promise<string> {
    try {
      return await userEmailOf(actor.userID);
    } catch {
      return "";
    }
  }

  /**
   * The Accounts Payable page: every supplier invoice, the estimates still waiting for one, and for superadmins
   * Trucking's haulier invoices (D17). Lines entered before the record existed are gathered first (D7): the same
   * sync each cost write runs, over the whole company, so a line a write missed is caught here.
   */
  async payables(actor: Actor): Promise<PayablesResponse> {
    try {
      await repo.sync(actor.companyID, { all: true }, { source: "backfill" });
    } catch (err) {
      log.error(err, "supplier invoices could not be gathered from the lines");
    }
    const today = businessDay(new Date());
    const [headers, expectedLines, expectedMasterLines, expectedGroups, email] = await Promise.all([
      repo.list(actor.companyID, LIST_LIMIT + 1),
      repo.expectedLines(actor.companyID, EXPECTED_LIMIT),
      repo.expectedMasterLines(actor.companyID, EXPECTED_LIMIT),
      repo.expectedGroups(actor.companyID),
      this.emailOrNothing(actor),
    ]);
    const truncated = headers.length > LIST_LIMIT;
    const shown = headers.slice(0, LIST_LIMIT);
    const ids = shown.map((h) => h.id);
    const [costLines, masterLines] = await Promise.all([repo.costLinesOf(actor.companyID, ids), repo.masterLinesOf(actor.companyID, ids)]);
    const ctx = await this.context(actor.companyID, costLines, masterLines, shown, {
      shipmentIds: expectedGroups.jobs.map((g) => g.ownerId),
      masterJobIds: expectedGroups.masters.map((g) => g.ownerId),
    });
    const invoices = this.build(shown, costLines, masterLines, ctx, today, email);
    const expected = this.expected(expectedLines, expectedMasterLines, ctx, email);
    // Counted over every such line, not only the listed ones.
    const waiting = [...expectedGroups.jobs.filter((g) => isExpectedJob(ctx.jobs.get(g.ownerId))), ...expectedGroups.masters.filter((g) => ctx.masters.has(g.ownerId))];
    const expectedCount = waiting.reduce((n, g) => n + g.lines, 0);
    const haulier = await this.haulier();

    const open = invoices.filter(isOpen);
    const toPay = open.filter((i) => i.status === "approved" && i.kind === "invoice");
    const overdue = open.filter((i) => i.daysOverdue > 0);
    const weekEnd = addDays(today, 7);
    const flat = (rows: PayableInvoiceItem[]) => sumPayable(rows.flatMap((r) => r.payable));
    return {
      invoices,
      expected,
      truncated,
      expectedTruncated: expected.length < expectedCount,
      factsRead: ctx.factsRead,
      claimsRead: ctx.claimsRead,
      haulier,
      counts: {
        all: invoices.length,
        toPay: toPay.length,
        overdue: overdue.length,
        toApprove: invoices.filter((i) => i.status === "booked").length,
        refused: invoices.filter((i) => i.status === "refused").length,
        claimed: open.filter((i) => i.claimed).length,
        paid: invoices.filter((i) => !!i.paidOn).length,
        expected: expectedCount,
      },
      totals: {
        toPay: flat(toPay),
        overdue: flat(overdue),
        // Without Trucking's haulier rows (Test Council S11-03): they are accrued in Trucking → Reports → Month-end - its
        // full trucks, LTL pick-up runs, line hauls and delivery runs and partner deliveries - which knows the month and the
        // internal jobs. Counted here too, the two "to accrue" totals overlapped and were added twice.
        expected: sumByCurrency(waiting.filter((g) => !g.fromTrucking).map((g) => ({ amount: Number(g.amount), currency: g.currency }))),
      },
      dueThisWeek: open.filter((i) => i.kind === "invoice" && i.due !== null && i.due >= today && i.due <= weekEnd).length,
      dueThisWeekTrucking: haulier.invoices.filter((i) => i.kind === "INVOICE" && i.status === "APPROVED" && i.paymentTracked && !i.paidOn && !!i.dueDate && i.dueDate >= today && i.dueDate <= weekEnd).length,
      canDecide: this.canDecide(actor),
      today,
    };
  }

  /** Costs no invoice came for yet, on jobs that are not cancelled and on master jobs (what to accrue at month-end), the newest first. */
  private expected(lines: InvoiceCostRecord[], masterLines: MasterJobCostRecord[], ctx: Context, email: string): PayableExpectedItem[] {
    // A real cost typed with no invoice number is what is owed, not its estimate.
    const costOf = (l: InvoiceCostRecord | MasterJobCostRecord) =>
      l.realAmount !== null
        ? { realCostIn: true, estimate: lineAmount(l.realAmount, l.realQty), currency: l.realCurrency }
        : { realCostIn: false, estimate: lineAmount(l.estAmount, l.estQty), currency: l.estCurrency };
    const onMasters = masterLines.flatMap((l) => {
      const master = ctx.masters.get(l.masterJobId);
      if (!master) return [];
      const item: PayableExpectedItem = {
        lineId: l.id,
        shipmentId: "",
        masterJobId: l.masterJobId,
        masterShipmentJobs: master.shipmentIds.flatMap((id) => ctx.jobs.get(id)?.jobNumber ?? []),
        jobNumber: master.mczNumber,
        customer: "",
        category: l.category,
        description: l.description,
        vendor: l.vendor,
        supplierCustomerId: l.supplierCustomerId,
        ...costOf(l),
        jobStatus: "",
        createdOn: businessDay(l.createdAt),
        mine: sameEmail(master.personInCharge, email) || sameEmail(master.holidayCover, email),
        jobBilled: master.shipmentIds.some((id) => ctx.jobs.get(id)?.invoicingStatus === INVOICED),
        fromTrucking: false,
      };
      return [{ at: l.createdAt, item }];
    });
    const onJobs = lines.flatMap((l) => {
      const job = ctx.jobs.get(l.shipmentId);
      if (!isExpectedJob(job)) return [];
      const item: PayableExpectedItem = {
        lineId: l.id,
        shipmentId: l.shipmentId,
        masterJobId: null,
        jobNumber: job.jobNumber,
        customer: job.customer,
        category: l.category,
        description: l.description,
        vendor: l.vendor,
        supplierCustomerId: l.supplierCustomerId ?? l.haulierId,
        ...costOf(l),
        jobStatus: job.status,
        createdOn: businessDay(l.createdAt),
        mine: sameEmail(job.personInCharge, email) || sameEmail(job.holidayCover, email),
        jobBilled: job.invoicingStatus === INVOICED,
        // A haulier cost from Trucking: its invoice is entered there (Owl Council 3, F1 · M6).
        fromTrucking: !!l.sourceTruckingRef,
        ...(l.afterInvoicing ? { afterInvoicing: true } : {}),
      };
      return [{ at: l.createdAt, item }];
    });
    return [...onJobs, ...onMasters].sort((a, b) => b.at.getTime() - a.at.getTime()).map((r) => r.item);
  }

  /** Trucking's haulier invoices (D17): shown with a Trucking mark, acted on in Trucking. */
  private async haulier(): Promise<PayablesResponse["haulier"]> {
    try {
      const { invoices, truncated } = await trucking._internalHaulierInvoiceList({});
      return {
        status: "included",
        truncated,
        invoices: invoices.map(
          (i): PayableHaulierItem => ({
            id: i.id,
            haulierCustomerId: i.haulierCustomerId,
            haulierName: i.haulierName,
            invoiceNumber: i.invoiceNumber,
            issueDate: i.issueDate,
            dueDate: i.dueDate,
            currency: i.currency,
            net: i.net,
            vat: i.vat,
            gross: i.gross,
            status: i.status,
            paidOn: i.paidOn,
            claimed: i.claimed,
            refs: i.refs,
            // Trucking's own word (Council Outlay 16, F7): never of one not approved, a credit note, or one that may have been paid.
            daysOverdue: i.daysOverdue,
            paymentTracked: i.paymentTracked,
            payReasons: i.payReasons ?? [],
            kind: i.kind ?? "INVOICE",
            creditsInvoiceNumber: i.creditsInvoiceNumber ?? "",
          }),
        ),
      };
    } catch (err) {
      log.warn(err, "haulier invoices could not be read for Accounts Payable");
      return { status: "unavailable", invoices: [], truncated: false };
    }
  }

  private async header(actor: Actor, id: string): Promise<SupplierInvoiceRecord> {
    if (!isUuid(id)) throw notThere();
    const h = await repo.byId(actor.companyID, id);
    if (!h) throw notThere();
    return h;
  }

  private assertVersion(h: SupplierInvoiceRecord, version: number) {
    if (h.version !== version) throw changedMeanwhile();
  }

  /** One invoice with what happened to it. */
  async detail(actor: Actor, id: string): Promise<PayableDetailResponse> {
    const h = await this.header(actor, id);
    const [{ rows, factsRead, claimsRead }, events, document, notCollected] = await Promise.all([
      this.rows(actor, [h], businessDay(new Date()), await this.emailOrNothing(actor)),
      repo.events(actor.companyID, h.id),
      this.documentFile(h),
      h.paidOn || h.status === "refused" ? [] : repo.costLinesOf(actor.companyID, [h.id]).then((lines) => this.notCollected(actor.companyID, lines)),
    ]);
    return {
      invoice: rows[0]!,
      events: events.map((e) => ({
        id: e.id,
        action: e.action,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        by: e.by,
        reason: e.reason,
        payload: e.payload,
        at: e.createdAt.toISOString(),
      })),
      refusedLines: h.refusedLines.map((l) => ({
        kind: l.table === "invoice_cost" ? ("job" as const) : ("master_job" as const),
        ownerId: l.ownerId,
        category: l.category,
        description: l.description,
        amount: l.realAmount !== null ? lineAmount(l.realAmount, l.realQty) : null,
        currency: l.realCurrency,
      })),
      canDecide: this.canDecide(actor),
      factsRead,
      claimsRead,
      documentFile: document.file,
      documentGone: document.gone,
      notCollected,
    };
  }

  /** Of an invoice's job lines, those that pass on money the consignee has not paid yet. */
  private async notCollected(companyId: string, lines: InvoiceCostRecord[]): Promise<NotCollectedItem[]> {
    const owed = lines.filter((l) => l.collectedSellingId);
    if (!owed.length) return [];
    const [states, jobs] = await Promise.all([collectionOf(companyId, owed.map((l) => l.collectedSellingId!)), jobsOf([...new Set(owed.map((l) => l.shipmentId))])]);
    return owed.flatMap((l) => {
      const collected = states.get(l.collectedSellingId!) ?? NOT_BILLED;
      if (collected.state === "paid") return [];
      const real = l.realAmount !== null;
      return [{ ...collected, lineId: l.id, jobNumber: jobs.get(l.shipmentId)?.jobNumber ?? "", description: l.description, amount: lineAmount(real ? l.realAmount! : (l.estAmount ?? "0"), real ? l.realQty : l.estQty), currency: real ? l.realCurrency : l.estCurrency }];
    });
  }

  /**
   * The read document's file with its link, from the shipment that keeps it, so the drawer opens it without asking for
   * the job's documents itself. A lookup that fails leaves the link out (the drawer says so), not the invoice.
   */
  private async documentFile(h: SupplierInvoiceRecord): Promise<{ file: PayableDocumentFile | null; gone: boolean }> {
    if (!h.documentShipmentId || !h.documentAttachmentId) return { file: null, gone: false };
    try {
      const { file } = await shipments._internalAttachmentLink({ shipmentId: h.documentShipmentId, attachmentId: h.documentAttachmentId });
      return { file, gone: !file };
    } catch (err) {
      log.warn(err, "a supplier invoice's document could not be looked up", { invoiceId: h.id, shipmentId: h.documentShipmentId });
      return { file: null, gone: false };
    }
  }

  /**
   * A manager approves it (D8, D9, D13, D14): its supplier linked, a Czech VAT payer neither unreliable nor with an
   * unpublished account, and not the manager who entered it while another manager can approve it.
   */
  async approve(actor: Actor, id: string, version: number): Promise<PayableDetailResponse> {
    this.requireManager(actor);
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    const supplierId = supplierIdOf(h);
    let facts: SupplierFacts | null = null;
    if (supplierId) {
      try {
        facts = (await factsOf([supplierId])).get(supplierId) ?? null;
      } catch (err) {
        log.warn(err, "supplier facts could not be read for an approval");
        throw APIError.unavailable("The supplier's VAT checks could not be read just now: try again in a moment");
      }
    }
    const users = await companyUsersWithRoles();
    const anotherManager = users.some((u) => canDecideQuoteInquiry(u.role) && u.id !== actor.userID);
    // A line with no real cost: nothing to approve yet (User Council A1; any line, mock council M2).
    const [costLines, masterLines] = await Promise.all([repo.costLinesOf(actor.companyID, [h.id]), repo.masterLinesOf(actor.companyID, [h.id])]);
    const { problem, selfDecision } = approvalProblem({
      status: h.status,
      missingAmount: await missingAmountOf(h, costLines, masterLines),
      // Linked: to a company the Customer Database still has.
      linked: !!supplierId && facts !== null,
      supplierGone: !!supplierId && facts === null,
      facts,
      enteredByUserId: h.enteredByUserId,
      approverUserId: actor.userID,
      anotherManager,
    });
    if (problem) throw APIError.failedPrecondition(problem);
    const by = await userEmailOf(actor.userID);
    const row = await repo.decide(
      actor.companyID,
      h,
      { status: "approved", decidedByUserId: actor.userID, decidedBy: by, decidedAt: new Date(), decisionReason: "", selfDecision },
      { action: "approved", fromStatus: h.status, toStatus: "approved", byUserId: actor.userID, by, payload: selfDecision ? { selfDecision: true } : {} },
    );
    if (!row) throw changedMeanwhile();
    return this.detail(actor, id);
  }

  /**
   * A manager refuses it with a reason (D8, D12): its lines are taken off the jobs - an estimate goes back to
   * what it was, any other line goes - and kept on the invoice; its number is free for the corrected invoice.
   */
  async refuse(actor: Actor, id: string, version: number, reason: string): Promise<PayableDetailResponse> {
    assertMaxChars(reason, 1000, "The reason");
    this.requireManager(actor);
    const why = reason.trim();
    if (why.length < MIN_REASON) throw APIError.invalidArgument("Say why it is refused: the reason is kept with the invoice");
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    if (h.status === "refused") throw APIError.failedPrecondition("This invoice is refused already");
    if (h.paidOn) throw APIError.failedPrecondition(`This invoice is marked paid (${dayText(h.paidOn)}): take the payment back first`);
    const by = await userEmailOf(actor.userID);
    let jobLines: { before: InvoiceCostRecord; after: InvoiceCostRecord | null }[] = [];
    let masterLines: MasterJobCostRecord[] = [];
    const row = await repo.decide(
      actor.companyID,
      h,
      { status: "refused", decidedByUserId: actor.userID, decidedBy: by, decidedAt: new Date(), decisionReason: why, selfDecision: false },
      { action: "refused", fromStatus: h.status, toStatus: "refused", byUserId: actor.userID, by, reason: why },
      async (tx) => {
        const taken = await repo.takeLinesOff(tx, actor.companyID, h.id);
        ({ jobLines, masterLines } = taken);
        await repo.storeRefusedLines(tx, actor.companyID, h.id, taken.kept);
      },
    );
    if (!row) throw changedMeanwhile();
    for (const shipmentId of new Set(jobLines.map((l) => l.before.shipmentId))) {
      const own = jobLines.filter((l) => l.before.shipmentId === shipmentId);
      await tellCostHistory(actor.companyID, shipmentId, own.map((l) => ({ what: "buying", before: buyingLineText(l.before), after: l.after ? buyingLineText(l.after) : "" })));
    }
    for (const line of masterLines) {
      // The shipments left out of its split stay as they were, so they are not named.
      const was = { ...line, excludedShipmentIds: [] };
      const after = line.estAmount === null ? "" : masterJobLineText({ ...was, realAmount: null, realQty: null, invoiceNumber: "" });
      await tellMasterJobCostHistory(actor.companyID, line.masterJobId, [{ what: "line", before: masterJobLineText(was), after }]);
    }
    return this.detail(actor, id);
  }

  /** A manager takes an approval back while it is not paid: it waits for approval again. */
  async takeBackApproval(actor: Actor, id: string, version: number, reason: string): Promise<PayableDetailResponse> {
    assertMaxChars(reason, 1000, "The reason");
    this.requireManager(actor);
    const why = reason.trim();
    if (why.length < MIN_REASON) throw APIError.invalidArgument("Say why the approval is taken back");
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    if (h.status !== "approved") throw APIError.failedPrecondition("This invoice is not approved");
    if (h.paidOn) throw APIError.failedPrecondition(`This invoice is marked paid (${dayText(h.paidOn)}): take the payment back first`);
    const by = await userEmailOf(actor.userID);
    const row = await repo.decide(
      actor.companyID,
      h,
      NOT_DECIDED,
      { action: "approval_taken_back", fromStatus: "approved", toStatus: "booked", byUserId: actor.userID, by, reason: why },
    );
    if (!row) throw changedMeanwhile();
    return this.detail(actor, id);
  }

  /**
   * A manager notes the day it was paid (D11), once for the whole invoice, only once approved and with no claim
   * open on it (D15) and its supplier's VAT checks good, asked again now (a supplier can become an unreliable VAT
   * payer after the approval, and the company would be liable for its VAT; owner's decision, 23 Dec 2026). Its job lines say the same, so the job's Costs and the supplier's What we owe follow.
   */
  async markPaid(actor: Actor, id: string, version: number, day: string, uncollected = false): Promise<PayableDetailResponse> {
    this.requireManager(actor);
    const paidOn = day.trim();
    if (!isRealYmd(paidOn)) throw APIError.invalidArgument("The day it was paid must be a date (yyyy-mm-dd)");
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    const [costLines, masterLines] = await Promise.all([repo.costLinesOf(actor.companyID, [h.id]), repo.masterLinesOf(actor.companyID, [h.id])]);
    const supplierId = supplierIdOf(h);
    let facts: SupplierFacts | null = null;
    if (supplierId) {
      try {
        facts = (await factsOf([supplierId])).get(supplierId) ?? null;
      } catch (err) {
        log.warn(err, "supplier facts could not be read before a payment");
        throw APIError.unavailable("The supplier's VAT checks could not be read just now: try again in a moment");
      }
    }
    let claims: PayableClaimFact[];
    let shipmentIds: string[];
    let earlier: Map<string, EarlierNumber[]>;
    try {
      // A claim on a master job's invoice is raised on one of its shipments.
      const masters = await mastersOf([...new Set(masterLines.map((l) => l.masterJobId))]);
      shipmentIds = [...new Set([...costLines.map((l) => l.shipmentId), ...[...masters.values()].flatMap((m) => m.shipmentIds)])];
      [claims, earlier] = await Promise.all([claimsFor(actor.companyID, shipmentIds, [h.id]), repo.earlierNumbers(actor.companyID, [h.id])]);
    } catch (err) {
      log.warn(err, "cost claims could not be read before a payment");
      throw APIError.unavailable("Whether a claim holds this invoice could not be read just now: try again in a moment");
    }
    const open = holdsPayment(claimsOf({ id: h.id, numberKey: h.numberKey, shipmentIds, earlierNumbers: earlier.get(h.id) }, claims));
    const problem = paymentProblem({
      status: h.status,
      paidOn: h.paidOn,
      day: paidOn,
      today: businessDay(new Date()),
      bookedOn: paidNotBefore(h),
      openClaim: open,
      // A line with no real cost: nothing to pay yet (User Council A1; any line, mock council M2).
      missingAmount: await missingAmountOf(h, costLines, masterLines),
      vatStop: vatStopOf(facts),
      supplierGone: !!supplierId && facts === null,
    });
    if (problem) throw APIError.failedPrecondition(problem);
    // Money collected for the agent is passed on once the consignee paid it (owner's answer, 31 Dec 2026): a manager may go on.
    const waiting = await this.notCollected(actor.companyID, costLines);
    if (waiting.length && !uncollected) throw APIError.failedPrecondition(`The consignee has not paid yet what this invoice passes on to the agent (${notCollectedWords(waiting)}): confirm that it is paid all the same`);
    const by = await userEmailOf(actor.userID);
    const paidAt = new Date();
    const row = await repo.decide(
      actor.companyID,
      h,
      { paidOn, paidAt, paidByUserId: actor.userID, paidBy: by },
      { action: "paid", fromStatus: h.status, toStatus: h.status, byUserId: actor.userID, by, payload: { paidOn, ...(waiting.length ? { notCollected: notCollectedWords(waiting) } : {}) } },
      (tx) => repo.setLinesPaid(tx, actor.companyID, h.id, { pay: { paidOn, paidAt, paidByUserId: actor.userID, paidBy: by } }),
    );
    if (!row) throw changedMeanwhile();
    return this.detail(actor, id);
  }

  /**
   * A manager takes a payment back with a reason (noted by mistake): the lines are unpaid again. An invoice no manager
   * approved (taken as paid from its lines, from before Accounts Payable existed) waits for approval then.
   */
  async takeBackPayment(actor: Actor, id: string, version: number, reason: string): Promise<PayableDetailResponse> {
    assertMaxChars(reason, 1000, "The reason");
    this.requireManager(actor);
    const why = reason.trim();
    if (why.length < MIN_REASON) throw APIError.invalidArgument("Say why the payment is taken back");
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    if (!h.paidOn) throw APIError.failedPrecondition("This invoice is not marked paid");
    const paidOn = h.paidOn;
    const neverApproved = h.status === "approved" && !h.decidedByUserId;
    const by = await userEmailOf(actor.userID);
    const row = await repo.decide(
      actor.companyID,
      h,
      { paidOn: null, paidAt: null, paidByUserId: null, paidBy: "", ...(neverApproved ? NOT_DECIDED : {}) },
      { action: "payment_taken_back", fromStatus: h.status, toStatus: neverApproved ? "booked" : h.status, byUserId: actor.userID, by, reason: why, payload: { paidOn: h.paidOn } },
      // Its lines as they were before it: a manager's payment unstamps what it stamped; one taken from the lines
      // (paid before Accounts Payable existed, no manager noted it) was theirs, so all of them.
      (tx) => repo.setLinesPaid(tx, actor.companyID, h.id, { takeBack: { paidOn, paidAt: h.paidAt, fromLines: !h.paidByUserId } }),
    );
    if (!row) throw changedMeanwhile();
    return this.detail(actor, id);
  }

  /** A manager links the supplier of a booked invoice to a company of the Customer Database (D13). */
  async linkSupplier(actor: Actor, id: string, version: number, supplierCustomerId: string, assertSupplier: (id: string) => Promise<void>): Promise<PayableDetailResponse> {
    this.requireManager(actor);
    if (!isUuid(supplierCustomerId)) throw APIError.invalidArgument("Pick the supplier from the Customer Database");
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    if (h.status !== "booked") throw APIError.failedPrecondition("Only an invoice waiting for approval is linked to its supplier");
    await assertSupplier(supplierCustomerId);
    const supplier = (await factsOf([supplierCustomerId])).get(supplierCustomerId);
    // As the list to pick from offers only approved ones.
    if (supplier?.approvalStatus === "pending") throw APIError.failedPrecondition("This supplier waits for a manager's approval in the Customer Database: approve it there first");
    if (supplier?.approvalStatus === "declined") throw APIError.failedPrecondition("This supplier was declined in the Customer Database: an invoice can't be linked to it");
    const name = supplier?.companyName ?? "";
    const by = await userEmailOf(actor.userID);
    const row = await repo.linkSupplier(
      actor.companyID,
      h,
      { id: supplierCustomerId, name },
      { action: "details_changed", fromStatus: h.status, toStatus: h.status, byUserId: actor.userID, by, payload: { supplierCustomerId, from: supplierIdOf(h) ?? h.vendor } },
    );
    if (row === "paid") throw APIError.failedPrecondition("The supplier's invoice of this number is marked paid already: these lines can't join it");
    if (!row) throw changedMeanwhile();
    return this.detail(actor, row.id);
  }

  /**
   * The invoice's own details as on the document (dates, totals, credit note): anyone while it waits for approval,
   * a manager once approved too; never once paid or refused. Its totals are what is paid (payableAmounts), so an
   * approved invoice whose total, currency or kind changes is approved again (D8).
   */
  async setDetails(
    actor: Actor,
    id: string,
    version: number,
    input: { issueDate?: string; dueDate?: string; totalNet?: string; vatAmount?: string; totalGross?: string; currency?: string; kind?: "invoice" | "credit_note" },
  ): Promise<PayableDetailResponse> {
    const h = await this.header(actor, id);
    this.assertVersion(h, version);
    if (h.status === "refused") throw APIError.failedPrecondition("This invoice was refused: it stays as it was");
    if (h.paidOn) throw APIError.failedPrecondition(`This invoice is marked paid (${dayText(h.paidOn)}): it stays as it was paid`);
    if (h.status === "approved" && !this.canDecide(actor)) throw APIError.permissionDenied("This invoice is approved: only a manager changes it now");
    const day = (v: string | undefined, label: string) => {
      if (v === undefined) return undefined;
      const s = v.trim();
      if (!s) return null;
      if (!isRealYmd(s)) throw APIError.invalidArgument(`${label} must be a date (yyyy-mm-dd)`);
      return s;
    };
    const money = (v: string | undefined, label: string) => (v === undefined ? undefined : v.trim() ? toDecimal(v.trim(), label) : null);
    const values = {
      issueDate: day(input.issueDate, "The issue day"),
      dueDate: day(input.dueDate, "The due day"),
      totalNet: money(input.totalNet, "The total without VAT"),
      vatAmount: money(input.vatAmount, "The VAT"),
      totalGross: money(input.totalGross, "The total with VAT"),
      currency: input.currency === undefined ? undefined : input.currency.trim().toUpperCase(),
      kind: input.kind,
    };
    if (values.currency !== undefined && values.currency !== "" && !/^[A-Z]{3}$/.test(values.currency)) throw APIError.invalidArgument("The currency must be 3 letters");
    const set = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
    if (!Object.keys(set).length) return this.detail(actor, id);
    const by = await userEmailOf(actor.userID);
    const owed = (v: unknown) => (typeof v === "string" && v !== "" && Number.isFinite(Number(v)) ? Number(v) : (v ?? ""));
    const again = h.status === "approved" && (["totalNet", "vatAmount", "totalGross", "currency", "kind"] as const).some((k) => k in set && owed(set[k]) !== owed(h[k]));
    // Turned into a credit note, or back into an invoice, it is kept as that kind of the number: beside the other one, not over it.
    const written = set.kind !== undefined && set.kind !== h.kind ? { ...set, numberKey: recordNumberKey(h.numberKey, set.kind as SupplierInvoiceRecord["kind"]) } : set;
    let row: SupplierInvoiceRecord | null;
    try {
      row = await repo.decide(actor.companyID, h, again ? { ...written, ...NOT_DECIDED } : written, {
        action: "details_changed",
        fromStatus: h.status,
        toStatus: again ? "booked" : h.status,
        byUserId: actor.userID,
        by,
        payload: Object.fromEntries(Object.keys(set).map((k) => [k, { from: (h as unknown as Record<string, unknown>)[k] ?? null, to: set[k] }])),
      });
    } catch (err) {
      if (written === set || !isUniqueViolation(err)) throw err;
      throw APIError.failedPrecondition(`This supplier has ${set.kind === "credit_note" ? "a credit note" : "an invoice"} with the number ${h.invoiceNumber} already`);
    }
    if (!row) throw changedMeanwhile();
    return this.detail(actor, id);
  }

  /**
   * A document read for a master job and posted onto one of its lines: the invoice that line is on is linked to the
   * supplier picked, when it was booked by the typed name, and takes what was read of the
   * document as a whole. Answers the invoice the line is on then. Never fails the post, which is written: an invoice left
   * unlinked says so on Accounts Payable.
   */
  async keepReadOfMasterLine(
    actor: Pick<Actor, "userID" | "companyID">,
    supplierInvoiceId: string,
    supplier: { id: string; name: string } | null,
    read: Parameters<typeof repo.fillFromReading>[2],
  ): Promise<string> {
    let id = supplierInvoiceId;
    try {
      if (supplier) id = await this.linkRead(actor, id, supplier);
      await repo.fillFromReading(actor.companyID, id, read);
    } catch (err) {
      log.warn(err, "a read master job invoice could not be linked to its supplier, or its details kept", { invoiceId: id });
    }
    return id;
  }

  private async linkRead(actor: Pick<Actor, "userID" | "companyID">, id: string, supplier: { id: string; name: string }): Promise<string> {
    const by = actor.userID ? await userEmailOf(actor.userID).catch(() => "") : "";
    // Changed at the same moment: read once more.
    for (let i = 0; i < 2; i++) {
      const h = await repo.byId(actor.companyID, id);
      if (!h || !h.supplierKey.startsWith("n:") || h.status !== "booked" || h.paidOn) return id;
      const row = await repo.linkSupplier(actor.companyID, h, supplier, {
        action: "details_changed",
        fromStatus: h.status,
        toStatus: h.status,
        byUserId: actor.userID || null,
        by,
        payload: { supplierCustomerId: supplier.id, from: h.vendor },
      });
      if (row === "paid") return id;
      if (row) return row.id;
    }
    return id;
  }

  /** The read document, kept as an attachment of a shipment (D18). */
  async attachDocument(actor: Actor, id: string, doc: { shipmentId: string; attachmentId: string; name: string }): Promise<void> {
    if (!isUuid(doc.shipmentId) || !isUuid(doc.attachmentId)) throw APIError.invalidArgument("The document must be given by its shipment and attachment ids");
    // As its details: never once paid or refused, it stays as it was decided - checked in the write too, so a payment
    // noted meanwhile is seen.
    const refusal = (h: SupplierInvoiceRecord) =>
      h.paidOn
        ? APIError.failedPrecondition(`This invoice is marked paid (${dayText(h.paidOn)}): it stays as it was paid`)
        : h.status === "refused"
          ? APIError.failedPrecondition("This invoice was refused: the corrected invoice is booked as a new one")
          : null;
    // Another file in the place of one: its history says so.
    const replacesIn = (x: SupplierInvoiceRecord) => !!x.documentAttachmentId && x.documentAttachmentId.toLowerCase() !== doc.attachmentId.toLowerCase();
    // As its details, once approved only a manager puts another file in its place: the approved file is kept on the
    // job, and a swap would free it to be deleted. The first file of an approved invoice is anyone's to keep.
    const swapRefused = (x: SupplierInvoiceRecord) =>
      x.status === "approved" && !this.canDecide(actor) && replacesIn(x) ? APIError.permissionDenied("This invoice is approved: only a manager changes it now") : null;
    const h = await this.header(actor, id);
    const before = refusal(h) ?? swapRefused(h);
    if (before) throw before;
    const replaces = replacesIn(h);
    let file: PayableDocumentFile | null;
    try {
      file = (await shipments._internalAttachmentLink({ shipmentId: doc.shipmentId, attachmentId: doc.attachmentId })).file;
    } catch (err) {
      log.warn(err, "a document could not be looked up before it was kept with a supplier invoice", { invoiceId: h.id });
      throw APIError.unavailable("The document could not be looked up just now: try again in a moment");
    }
    if (!file) throw APIError.invalidArgument("This file is not among the shipment's documents");
    const documentName = doc.name.trim().slice(0, 300);
    // Written only while it has the status and the file checked above: approved, or given another file, meanwhile, it
    // is answered as it is now.
    const kept = await repo.setDocument(
      actor.companyID,
      h.id,
      { documentShipmentId: doc.shipmentId, documentAttachmentId: doc.attachmentId, documentName },
      { status: h.status, documentAttachmentId: h.documentAttachmentId },
      replaces
        ? { action: "details_changed", fromStatus: h.status, toStatus: h.status, byUserId: actor.userID, by: await this.emailOrNothing(actor), payload: { document: { from: h.documentName, to: documentName } } }
        : null,
    );
    if (kept) return;
    const now = await repo.byId(actor.companyID, h.id);
    if (!now) throw notThere();
    throw refusal(now) ?? swapRefused(now) ?? changedMeanwhile();
  }

  /**
   * The bell (D10): a manager is told how many invoices wait for approval; anyone, of an invoice booked in the
   * last week on a job they are Person in Charge or Holiday Cover of, by someone else, until they open it.
   */
  async forMe(actor: Actor): Promise<PayablesForMeResponse> {
    const toApprove = this.canDecide(actor) ? await repo.countByStatus(actor.companyID, "booked") : 0;
    const email = await this.emailOrNothing(actor);
    if (!email) return { toApprove, booked: [] };
    const recent = (await repo.bookedSince(actor.companyID, new Date(Date.now() - BELL_DAYS * DAY))).filter(
      (h) => h.source !== "backfill" && h.status !== "refused" && h.enteredByUserId !== actor.userID,
    );
    if (!recent.length) return { toApprove, booked: [] };
    const seen = await repo.seenIds(actor.companyID, actor.userID, recent.map((h) => h.id));
    const unseen = recent.filter((h) => !seen.has(h.id));
    if (!unseen.length) return { toApprove, booked: [] };
    const { rows } = await this.rows(actor, unseen, businessDay(new Date()), email);
    const createdAt = new Map(unseen.map((h) => [h.id, h.createdAt]));
    const booked = rows
      .filter((r) => r.mine)
      .map(
        (r): PayableNoticeItem => ({
          invoiceId: r.id,
          supplier: r.supplier,
          invoiceNumber: r.invoiceNumber,
          jobs: r.jobs,
          // What is owed, as the page shows it, not only what the jobs are billed.
          amounts: r.payable,
          aboveEstimate: r.aboveEstimate,
          jobBilled: r.jobBilled,
          bookedAt: createdAt.get(r.id)!.toISOString(),
        }),
      );
    return { toApprove, booked };
  }

  async seen(actor: Actor, ids: string[]): Promise<void> {
    await repo.markSeen(actor.companyID, actor.userID, [...new Set(ids.filter(isUuid))]);
  }

  // ── Hooks of the cost writes (invoicing service, master job costs) ──

  /**
   * Before a line of an invoice changes or goes: a paid invoice's lines stay as paid; Paid itself is noted on
   * Accounts Payable for the whole invoice (D11); a change of what an approved invoice bills sends it back to be
   * approved again - before the write, so a write that then fails leaves it waiting, never approved unseen. One still
   * waiting for approval goes up a version, so a manager who has it open looks again before approving.
   * A payment is noted on Accounts Payable only, so on a line with no invoice yet it is refused too: the invoice made
   * for it later would be approved and paid by no manager.
   * `creditNote`: the new line is a credit note's, which is a record of its own beside the invoice of its number.
   * `checkOnly`: only refuses what would be refused and takes no approval back, for several lines written together.
   * `tx`: the line write's own transaction, which has written nothing yet - everything is read in it and the approval is
   * taken back in it, so a write then refused (changed meanwhile, its line gone) or failing keeps it, and one that commits
   * takes it back with it. It takes the company's supplier-invoice lock there, after the write's other locks and before its first row (the one
   * lock order: repositories/billingCurrencyLock).
   */
  async beforeLineChange(
    actor: LineEditor,
    line: { supplierInvoiceId: string | null } & Record<string, unknown>,
    changes: Record<string, unknown> | "delete",
    opts: { keepDecided?: boolean; creditNote?: boolean; checkOnly?: boolean } = {},
    tx?: Tx,
  ): Promise<void> {
    if (line.supplierInvoiceId) await this.beforeLeaving(actor, line as { supplierInvoiceId: string } & Record<string, unknown>, changes, opts, tx);
    if (changes === "delete") return;
    // Undo of a deleted line brings it back as it was, a payment noted long ago with it.
    if (changes.paidOn && !changes.deletedAt && changes.paidOn !== (line.paidOn ?? null)) {
      throw APIError.failedPrecondition("A payment is noted for the whole invoice on Finance → Accounts Payable: type the supplier's invoice number on the line first");
    }
    await this.beforeJoining(actor, line, changes, opts, tx);
  }

  /**
   * The invoice the line is on: kept as paid once paid, approved again when what it bills changes. `keepDecided`: a
   * billed job's late real cost put right while its invoice waited for approval - approved meanwhile, it stays approved
   * and the change is refused (lib/billedLock, system-21 mock council review).
   */
  private async beforeLeaving(
    actor: LineEditor,
    line: { supplierInvoiceId: string } & Record<string, unknown>,
    changes: Record<string, unknown> | "delete",
    opts: { keepDecided?: boolean; creditNote?: boolean; checkOnly?: boolean } = {},
    tx?: Tx,
  ) {
    if (changes !== "delete" && changes.paidOn !== undefined && (changes.paidOn ?? null) !== (line.paidOn ?? null)) {
      throw APIError.failedPrecondition("This line is on a supplier invoice: its payment is noted for the whole invoice on Finance → Accounts Payable");
    }
    const changed = changes === "delete" ? ["deleted"] : BILLING_FIELDS.filter((k) => changes[k] !== undefined && !sameValue(k, changes[k], line[k]));
    // Unticking Received takes a payment back with it: not on a paid invoice either.
    const unreceived = changes !== "delete" && changes.received === false && line.received === true;
    if (!changed.length && !unreceived) return;
    // Judged as it is once whoever decides or pays it, or takes another line off it, is done.
    if (tx) await supplierInvoicesLock(tx, actor.companyID);
    let h = await repo.byId(actor.companyID, line.supplierInvoiceId, tx);
    // An invoice a manager approved does not vanish with its last line - deleted, given another number, or gone to
    // another invoice of its new supplier - nor once a change of a line undid the approval, until a manager has
    // decided again (owner's decision, 23 Dec 2026).
    const lineId = (line as { id?: string }).id ?? null;
    const lastLeaves = async (): Promise<boolean> => {
      const leaves =
        changes === "delete" ||
        (changes.invoiceNumber !== undefined && invoiceNumberKey(String(changes.invoiceNumber ?? "")) !== invoiceNumberKey(String(line.invoiceNumber ?? ""))) ||
        (changed.some((k) => SUPPLIER_FIELDS.has(k)) && !!(await this.invoiceItJoins(actor.companyID, line, changes, opts, tx)));
      return leaves && !!lineId && !(await repo.otherLines(actor.companyID, line.supplierInvoiceId, lineId, tx));
    };
    if (h?.status === "booked" && !h.paidOn && changed.length && (await repo.approvalUndone(actor.companyID, h.id, tx)) && (await lastLeaves())) {
      throw APIError.failedPrecondition(
        `This is the only cost line of supplier invoice ${h.invoiceNumber}, which a manager approved before a line of it changed: a manager refuses the invoice on Finance → Accounts Payable first, or approves it again and takes the approval back`,
      );
    }
    if (h?.status === "booked" && !h.paidOn && changed.length && !opts.checkOnly) {
      if (await repo.touchBooked(actor.companyID, h.id, tx)) return;
      // Decided meanwhile: as it is now.
      h = await repo.byId(actor.companyID, h.id, tx);
    }
    if (!h || h.status === "refused") return;
    if (h.paidOn) {
      throw APIError.failedPrecondition(`Supplier invoice ${h.invoiceNumber} is marked paid (${dayText(h.paidOn)}): its lines stay as paid. Take the payment back on Finance → Accounts Payable first`);
    }
    if (h.status !== "approved" || !changed.length) return;
    if (opts.keepDecided) throw APIError.failedPrecondition(BILLED_LATE_DECIDED);
    if (await lastLeaves()) {
      throw APIError.failedPrecondition(
        `This is the only cost line of supplier invoice ${h.invoiceNumber}, which a manager approved: a manager takes the approval back or refuses the invoice on Finance → Accounts Payable first`,
      );
    }
    if (opts.checkOnly) return;
    await this.backToBooked(actor, h, { line: lineId, changed }, tx);
  }

  /** The live invoice, other than its own, a new or changed line comes to, as the sync matches it; null when it stays or comes to none yet. */
  private async invoiceItJoins(companyId: string, line: { supplierInvoiceId: string | null } & Record<string, unknown>, changes: Record<string, unknown>, opts: { creditNote?: boolean } = {}, tx?: Tx): Promise<string | null> {
    const next = { ...line, ...changes } as Record<string, unknown>;
    const numberKey = invoiceNumberKey(String(next.invoiceNumber ?? ""));
    if (!numberKey) return null;
    const isCost = "shipmentId" in next;
    const supplierOf = (l: Record<string, unknown>): SupplierOfLine => ({
      supplierCustomerId: (l.supplierCustomerId as string | null) ?? null,
      haulierId: isCost ? ((l.haulierId as string | null) ?? null) : null,
      vendor: String(l.vendor ?? ""),
      ownerId: (next[isCost ? "shipmentId" : "masterJobId"] as string | null | undefined) ?? null,
    });
    const [was, will] = [supplierOf(line), supplierOf(next)];
    const sameSupplier = supplierKeyOf(was) === supplierKeyOf(will) && (!supplierKeyOf(will).startsWith("n:") || !otherLegalForm(was.vendor, will.vendor));
    const sameNumber = invoiceNumberKey(String(line.invoiceNumber ?? "")) === numberKey;
    // A line keeps its invoice while its number and its supplier stay: nothing joins anything then. A master job's line
    // that names its supplier by text only stays on an invoice linked to one, whatever the text says.
    if (line.supplierInvoiceId && sameNumber) {
      if (sameSupplier) return null;
      if (!isCost && !will.supplierCustomerId && !(await repo.byId(companyId, line.supplierInvoiceId, tx))?.supplierKey.startsWith("n:")) return null;
    }
    // A master job's line with a typed supplier joins the linked invoice its siblings are on first, as the sync matches it.
    const masterJobId = !isCost && !will.supplierCustomerId && typeof next.masterJobId === "string" ? next.masterJobId : "";
    const idOfKind = async (kind: "invoice" | "credit_note") =>
      (masterJobId ? await repo.idOfMasterSibling(companyId, masterJobId, String(next.vendor ?? ""), numberKey, kind, tx) : null) ??
      (await repo.idOf(companyId, will, numberKey, kind, tx));
    // As the sync matches it (lib/supplierInvoices joinsCreditNote): a credit note's row, or a minus, comes to the
    // credit note of the number - a minus with none, or posted from an invoice's lines, is a line of the invoice.
    const creditRow = opts.creditNote === true || isCreditNoteRow({ postedFromLines: next.postedFromLines === true, realAmount: (next.realAmount as string | null) ?? null, description: String(next.description ?? "") });
    const id = creditRow ? await idOfKind("credit_note") : ((Number(next.realAmount ?? 0) < 0 && next.postedFromLines !== true ? await idOfKind("credit_note") : null) ?? (await idOfKind("invoice")));
    return id && id !== line.supplierInvoiceId ? id : null;
  }

  /**
   * The invoice a new or renumbered line comes to: a paid one takes no more lines (it would bill more than was
   * paid), an approved one is approved again before the line joins it (D8, D11).
   */
  private async beforeJoining(
    actor: LineEditor,
    line: { supplierInvoiceId: string | null } & Record<string, unknown>,
    changes: Record<string, unknown>,
    opts: { creditNote?: boolean; checkOnly?: boolean } = {},
    tx?: Tx,
  ) {
    const id = await this.invoiceItJoins(actor.companyID, line, changes, opts, tx);
    if (!id) return;
    if (tx) await supplierInvoicesLock(tx, actor.companyID);
    const h = await repo.byId(actor.companyID, id, tx);
    if (!h || h.status === "refused") return;
    if (h.paidOn) {
      throw APIError.failedPrecondition(`Supplier invoice ${h.invoiceNumber} is marked paid already (${dayText(h.paidOn)}): a line can't join it. Take the payment back on Finance → Accounts Payable first`);
    }
    if (h.status === "approved" && !opts.checkOnly) await this.backToBooked(actor, h, { line: (line as { id?: string }).id ?? null, changed: ["line added"] }, tx);
  }

  /** The live supplier invoices (not refused) that bill a line of this job. */
  private async invoicesOfShipment(companyId: string, shipmentId: string): Promise<SupplierInvoiceRecord[]> {
    const lines = await invoiceCostRepository.listByShipmentId(shipmentId, companyId);
    const ids = [...new Set(lines.map((l) => l.supplierInvoiceId).filter((id): id is string => !!id))];
    const headers = await Promise.all(ids.map((id) => repo.byId(companyId, id)));
    return headers.filter((h): h is SupplierInvoiceRecord => !!h && h.status !== "refused");
  }

  /**
   * Of these open claims on costs of a job, tied to no invoice: those whose number is that of an unpaid supplier invoice
   * of the job or of its Master Job, with that invoice - they hold its payment (claimsOf, as markPaid reads it).
   */
  async claimedByNumber(companyId: string, shipmentId: string, masterJobId: string | null, claims: { id: string; invoiceNumber: string; createdAt: string }[]): Promise<{ claimId: string; supplierInvoiceId: string }[]> {
    if (!isUuid(shipmentId) || !claims.length) return [];
    const [own, onMaster] = await Promise.all([this.invoicesOfShipment(companyId, shipmentId), masterJobId && isUuid(masterJobId) ? repo.idsOnMasterJob(companyId, masterJobId) : []]);
    const shared = await Promise.all(onMaster.filter((id) => !own.some((h) => h.id === id)).map((id) => repo.byId(companyId, id)));
    const unpaid = [...own, ...shared].filter((h): h is SupplierInvoiceRecord => !!h && h.status !== "refused" && !h.paidOn);
    if (!unpaid.length) return [];
    const earlier = await repo.earlierNumbers(companyId, unpaid.map((h) => h.id));
    const asked = claims.map((c) => ({ ...c, shipmentId, supplierInvoiceId: null, status: "open" }));
    const held = new Map<string, string>();
    for (const h of unpaid) {
      for (const c of claimsOf({ id: h.id, numberKey: h.numberKey, shipmentIds: [shipmentId], earlierNumbers: earlier.get(h.id) }, asked)) if (!held.has(c.id)) held.set(c.id, h.id);
    }
    return [...held].map(([claimId, supplierInvoiceId]) => ({ claimId, supplierInvoiceId }));
  }

  /**
   * The numbers of the supplier invoices marked paid, and of those approved and not paid yet, that bill a line of this
   * job. The job can't be deleted while one does (shipments asks before a delete): a paid invoice's lines stay as
   * paid, and an approved one is about to be paid as it was approved (owner's decision, 24 Dec 2026).
   */
  async decidedInvoicesOfShipment(companyId: string, shipmentId: string): Promise<{ paid: string[]; approved: string[] }> {
    const decided = isUuid(shipmentId) ? await this.invoicesOfShipment(companyId, shipmentId) : [];
    return {
      paid: decided.filter((h) => !!h.paidOn).map((h) => h.invoiceNumber),
      approved: decided.filter((h) => !h.paidOn && h.status === "approved").map((h) => h.invoiceNumber),
    };
  }

  /** The approved supplier invoice (paid ones too) whose document is this attachment, or null: the job keeps its file. */
  async approvedInvoiceOfDocument(companyId: string, attachmentId: string): Promise<{ invoiceNumber: string; paid: boolean } | null> {
    if (!isUuid(attachmentId)) return null;
    const row = await repo.approvedWithDocument(companyId, attachmentId);
    return row ? { invoiceNumber: row.invoiceNumber, paid: !!row.paidOn } : null;
  }

  /** How many supplier invoices of this company are still to be approved or paid: it is not deleted from the Customer Database while one is. */
  async openCountOfSupplier(companyId: string, customerId: string): Promise<number> {
    if (!isUuid(customerId)) return 0;
    return repo.openCountOfSupplier(companyId, customerId);
  }

  /** Of these ids, those of the company's live supplier invoices (lower case): a claim on costs names one of them (SHP-2375). */
  async liveInvoiceIds(companyId: string, ids: string[]): Promise<string[]> {
    const wanted = [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];
    return [...(await repo.liveIds(companyId, wanted))].map((id) => id.toLowerCase());
  }

  /**
   * Before a deleted job's lines go (the shipment-deleted subscription): they leave their invoices as deleted lines
   * do, so an approved invoice that now bills less waits to be approved again. The delete is refused while an
   * invoice is approved or paid (decidedInvoicesOfShipment), so this is for one approved at the same moment; one paid
   * after the delete but before this ran keeps its state and the job's lines it was paid for (the lines' delete
   * leaves them, retireShipment). A failure throws, so the subscription tries again.
   */
  async beforeShipmentRetired(companyId: string, shipmentId: string): Promise<void> {
    const actor: LineEditor = { companyID: companyId, userID: "", email: "" };
    for (const h of await this.invoicesOfShipment(companyId, shipmentId)) {
      if (h.paidOn) {
        log.warn("a deleted job's lines leave a supplier invoice marked paid", { companyId, shipmentId, invoiceId: h.id });
        continue;
      }
      if (h.status === "approved") await this.backToBooked(actor, h, { changed: ["job deleted"], shipmentId });
    }
  }

  /**
   * Sends an approved invoice back to be approved; refused (to be tried again) when it changed meanwhile and still is
   * approved. `tx`: the line write's transaction it is sent back in (beforeLineChange).
   */
  private async backToBooked(actor: LineEditor, h: SupplierInvoiceRecord, payload: Record<string, unknown>, tx?: Tx): Promise<void> {
    const event = { action: "line_changed" as const, fromStatus: "approved", toStatus: "booked", byUserId: actor.userID || null, by: actor.email, reason: "A line changed after approval", payload };
    if (await repo.decide(actor.companyID, h, NOT_DECIDED, event, undefined, tx)) return;
    // Changed meanwhile: as it is now.
    const now = await repo.byId(actor.companyID, h.id, tx);
    if (!now || now.status !== "approved") return;
    if (now.paidOn) throw APIError.failedPrecondition(`Supplier invoice ${now.invoiceNumber} was marked paid meanwhile: its lines stay as paid`);
    if (!(await repo.decide(actor.companyID, now, NOT_DECIDED, event, undefined, tx))) throw changedMeanwhile();
  }

  /**
   * After a cost write: its lines are matched to their invoices again (a new one booked for a new number). A line
   * that came onto an approved, unpaid invoice sends it back to be approved. Never fails the write: what it
   * misses is gathered when Accounts Payable is opened.
   */
  async afterLineWrite(actor: LineEditor, scope: SyncScope, source: SupplierInvoiceSource): Promise<string[]> {
    try {
      const { touched, gained } = await repo.sync(actor.companyID, scope, {
        source,
        userId: actor.userID || null,
        userEmail: actor.email,
        // Nobody's write on a job: its lines went with it (beforeShipmentRetired).
        ...(!actor.userID && "shipmentIds" in scope ? { jobDeleted: true } : {}),
      });
      for (const id of gained) {
        const h = await repo.byId(actor.companyID, id);
        if (h && h.status === "approved" && !h.paidOn) {
          await this.backToBooked(actor, h, { changed: ["line added"] });
        }
      }
      return touched;
    } catch (err) {
      log.error(err, "supplier invoices could not be matched after a cost write");
      return [];
    }
  }
}

export const supplierInvoiceService = new SupplierInvoiceService();
