import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { fx, shipments } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import { masterJobCostRepository, type SplitRowValues } from "../repositories/masterJobCost.repository";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { truckingLinesRepository } from "../repositories/truckingLines.repository";
import { sameCostCodes } from "../utils/truckingLines.utils";
import { assertNotKeptByTrucking, buyingChanges } from "./invoicing.service";
import { supplierInvoiceService } from "./supplierInvoice.service";
import { statusesFollow } from "./sellingStatusFollow";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";
import { carriedCost, carriedUncounted, housesInSplit, lineTotalCents, masterJobRef, shareLine, splitWeights, type CarriedShare, type LineSplit, type SplitHouse } from "../lib/masterJobSplit";
import { lineVsEstimate, totalVsEstimate, type LineVsEstimate } from "../lib/masterJobVsEstimate";
import type { MasterJobCostRecord, MasterJobSplitMethod, NewMasterJobCostRecord } from "../schemas/masterJobCost.schema";
import type { MasterJobCostInput, MasterJobCostItem, MasterJobCostsView, MasterJobCostUpdate, MasterJobLineAmount, MasterJobShareItem, MasterJobStillCarried } from "../interfaces/interfaces";

// A master job's buying costs (its Costs Breakdown). Each line is shared out over the master job's
// shipments - by W/M or equally, as the line says. The view always shows that split as it stands,
// but a shipment carries its share, as a read-only row of its own Costs Breakdown, only once someone
// processes the split (process). Only a shipment that leaves loses its share by itself.

const SPLIT_METHODS: readonly MasterJobSplitMethod[] = ["wm", "shipment"];

const toItem = (r: MasterJobCostRecord, paidOn: ReadonlyMap<string, string> = new Map()): MasterJobCostItem => ({
  id: r.id,
  masterJobId: r.masterJobId,
  category: r.category,
  description: r.description,
  vendor: r.vendor,
  estQty: r.estQty,
  estAmount: r.estAmount,
  estCurrency: r.estCurrency,
  realQty: r.realQty,
  realAmount: r.realAmount,
  realCurrency: r.realCurrency,
  invoiceNumber: r.invoiceNumber,
  received: r.received,
  splitMethod: r.splitMethod,
  inSplit: r.inSplit,
  excludedShipmentIds: r.excludedShipmentIds,
  sortOrder: r.sortOrder,
  supplierInvoiceId: r.supplierInvoiceId,
  invoicePaidOn: (r.supplierInvoiceId && paidOn.get(r.supplierInvoiceId)) || null,
});

function changesOf(input: MasterJobCostInput): Partial<NewMasterJobCostRecord> {
  if (input.splitMethod !== undefined && !SPLIT_METHODS.includes(input.splitMethod)) {
    throw APIError.invalidArgument('splitMethod must be "wm" or "shipment"');
  }
  // The same cleaning as a shipment's buying line (charge code, decimal amounts).
  const { haulierId: _h, unit: _u, ...line } = buyingChanges(input);
  return { ...line, ...(input.splitMethod !== undefined ? { splitMethod: input.splitMethod } : {}) } as Partial<NewMasterJobCostRecord>;
}

/**
 * The shipments to leave out of a line, kept to those linked now. A line can't leave out every
 * shipment that would carry it: a line split by W/M is carried only by the shipments with a W/M,
 * so the last of those stays in too.
 */
export function excludedAmong(ids: string[], houses: SplitHouse[], splitMethod: string): string[] {
  if (!Array.isArray(ids)) throw APIError.invalidArgument("excludedShipmentIds must be a list of shipments");
  const excluded = houses.filter((h) => ids.includes(h.shipmentId)).map((h) => h.shipmentId);
  const carriers = splitMethod === "wm" ? houses.filter((h) => h.freightTon > 0) : houses;
  if (carriers.length > 0 && carriers.every((h) => excluded.includes(h.shipmentId))) {
    throw APIError.failedPrecondition(splitMethod === "wm" ? "At least one shipment with a W/M stays in the split" : "At least one shipment stays in the split");
  }
  return excluded;
}

function assertMasterJobId(masterJobId: string) {
  if (!isUuid(masterJobId)) throw APIError.invalidArgument("masterJobId must be a master job id");
}

/** The master job's shipments with their freight tons, from the shipments service (refuses a master job not of the company). */
async function housesOf(masterJobId: string): Promise<SplitHouse[]> {
  const { houses } = await shipments._internalMasterJobHouses({ masterJobId });
  return houses;
}

const truckingKey = (shipmentId: string, code: string) => `${shipmentId} ${code}`;

/** The view without its estimates. */
type SplitView = Pick<MasterJobCostsView, "lines" | "houses" | "shares" | "split">;

/** The shares as rows of the shipments' Costs Breakdowns. */
function splitRows(masterJobId: string, lines: MasterJobCostRecord[], shares: MasterJobShareItem[]): SplitRowValues[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  return shares.map((s) => {
    const line = byId.get(s.lineId)!;
    return {
      shipmentId: s.shipmentId,
      category: line.category,
      description: line.description,
      vendor: line.vendor,
      estAmount: s.est,
      estCurrency: line.estCurrency,
      realAmount: s.real,
      realCurrency: line.realCurrency,
      invoiceNumber: line.invoiceNumber,
      received: line.received,
      sourceMasterJobRef: masterJobRef(masterJobId, line.id),
      lineSort: line.sortOrder,
    };
  });
}

// CZK per 1 unit of a currency at today's ČNB fixing. Without the rates (fx can't be read) only
// lines in one currency are compared.
async function czkRatesToday(): Promise<(currency: string) => number | null> {
  let rates = new Map<string, number>();
  try {
    rates = new Map((await fx.fxRatesOn({})).rates.map((r) => [r.currency, r.rate]));
  } catch (err) {
    log.warn(err, "today's ČNB rates could not be read; master job costs in two currencies are not compared");
  }
  return (currency) => (currency === "CZK" ? 1 : (rates.get(currency) ?? null));
}

/** The view with every line against its estimate, and the whole master job's (Profit Burning / Optimalization). */
async function withVsEstimate(view: SplitView): Promise<MasterJobCostsView> {
  const czkPer = await czkRatesToday();
  const compared = view.lines.flatMap((l): [string, LineVsEstimate][] => {
    const vs = lineVsEstimate(l, czkPer);
    return vs ? [[l.id, vs]] : [];
  });
  return {
    ...view,
    vsEstimate: Object.fromEntries(compared.map(([id, { delta, currency }]) => [id, { delta, currency }])),
    totalVsEstimate: totalVsEstimate(compared.map(([, vs]) => vs)),
  };
}

/** The split as it stands: what each shipment not billed gets, what the billed ones keep, and what doesn't come out. */
interface Split {
  /** The parts of the shipments not billed: what processing writes */
  shares: MasterJobShareItem[];
  /** What each billed shipment on the master job would get were it not billed: told against what it keeps (billedKept) */
  wouldGet: MasterJobShareItem[];
  /** Every share a billed shipment carries, on the master job or not */
  carried: CarriedShare[];
  /** The billed shipments on the master job */
  billed: string[];
  onNobody: MasterJobLineAmount[];
  over: MasterJobLineAmount[];
}

const amountOf = (cents: number) => (cents / 100).toFixed(2);

/**
 * The split every reader takes - the preview, processing it, and whether the shipments carry it.
 *
 * The shares are as the shipments carry them: a shipment priced from a quote takes its estimate from
 * the quote alone, so it gets the real part of a line only; a shipment whose cost of the line's
 * code Trucking keeps gets no part (the haulier's cost is there from the trip and would count twice). A billed
 * shipment keeps the shares it carries, and the others split the rest (lib/masterJobSplit shareLine).
 */
async function splitOf(companyId: string, masterJobId: string, lines: MasterJobCostRecord[], houses: SplitHouse[]): Promise<Split> {
  const ids = houses.map((h) => h.shipmentId);
  const codes = [...new Set(lines.flatMap((l) => (l.category ? sameCostCodes(l.category) : [])))];
  const [{ carried, billed }, quotePriced, keptByTrucking] = await Promise.all([
    masterJobCostRepository.billedStanding(companyId, masterJobId, ids),
    invoiceCostRepository.quotePricedAmong(companyId, ids),
    truckingLinesRepository.keptBuyingCodes(companyId, ids, codes),
  ]);
  const elsewhere = (line: MasterJobCostRecord, shipmentId: string) => {
    const trucking = !!line.category && sameCostCodes(line.category).some((code) => keptByTrucking.has(truckingKey(shipmentId, code)));
    return { est: trucking || quotePriced.has(shipmentId), real: trucking };
  };
  const sharesOf = (line: MasterJobCostRecord, split: LineSplit): MasterJobShareItem[] =>
    split.shares.flatMap((s) => {
      const has = elsewhere(line, s.shipmentId);
      const share = { lineId: line.id, shipmentId: s.shipmentId, est: has.est ? null : s.est, real: has.real ? null : s.real };
      return share.est == null && share.real == null ? [] : [share];
    });
  const left = carried.filter((c) => !ids.includes(c.shipmentId));
  const out: Split = { shares: [], wouldGet: [], carried, billed: ids.filter((id) => billed.has(id)), onNobody: [], over: [] };
  for (const line of lines) {
    const ofLine = carried.filter((c) => c.lineId === line.id);
    const covered = (shipmentId: string) => {
      const has = elsewhere(line, shipmentId);
      const own = ofLine.filter((c) => c.shipmentId === shipmentId);
      return { est: has.est && !own.some((c) => c.est != null), real: has.real && !own.some((c) => c.real != null || c.est != null) };
    };
    const split = shareLine(line, houses, { carried: ofLine, billed, covered });
    out.shares.push(...sharesOf(line, split));
    if (out.billed.length) {
      const plain = shareLine(line, houses, { carried: left.filter((c) => c.lineId === line.id), billed: new Set() });
      out.wouldGet.push(...sharesOf(line, plain).filter((s) => billed.has(s.shipmentId)));
    }
    // A line no shipment can carry for want of a W/M, or with all of them taken out, is told by the screen itself.
    if (split.onNobody > 0 && (ofLine.length > 0 || housesInSplit(line, houses).some((h) => billed.has(h.shipmentId)))) {
      out.onNobody.push({ lineId: line.id, amount: amountOf(split.onNobody), currency: split.currency });
    }
    if (split.over > 0) out.over.push({ lineId: line.id, amount: amountOf(split.over), currency: split.currency });
    if (line.inSplit) out.over.push(...carriedByLine(ofLine.filter((c) => carriedUncounted(line, c))));
  }
  // A line deleted since a shipment was billed: all of what it carries of it is over.
  const known = new Set(lines.map((l) => l.id));
  out.over.push(...carriedByLine(carried.filter((c) => !known.has(c.lineId))));
  return out;
}

/** What these shares cost, summed by line and currency. */
function carriedByLine(shares: readonly CarriedShare[]): Split["over"] {
  const sums = new Map<string, { lineId: string; cents: number; currency: string }>();
  for (const c of shares) {
    const { amount, currency } = carriedCost(c);
    const key = `${c.lineId} ${currency}`;
    sums.set(key, { lineId: c.lineId, currency, cents: (sums.get(key)?.cents ?? 0) + (lineTotalCents(amount, null) ?? 0) });
  }
  return [...sums.values()].filter((s) => s.cents !== 0).map(({ cents, ...s }) => ({ ...s, amount: amountOf(cents) }));
}

/** The shares the screen shows: each shipment's part, and a billed one's as it carries it, in the currencies it does. */
const shownShares = (split: Split): MasterJobShareItem[] => [
  ...split.shares,
  ...split.carried
    .filter((c) => split.billed.includes(c.shipmentId))
    .map(({ lineId, shipmentId, est, estCurrency, real, realCurrency }) => ({ lineId, shipmentId, est, real, estCurrency, realCurrency })),
];

/** What each billed shipment that left still carries, by job number (blank when it can't be read, or the job is deleted). */
async function stillCarriedOf(carried: CarriedShare[]): Promise<MasterJobStillCarried[]> {
  const shares = carried.filter((c) => c.est != null || c.real != null);
  if (shares.length === 0) return [];
  const ids = [...new Set(shares.map((c) => c.shipmentId))];
  const jobNumbers = new Map<string, string>();
  try {
    for (const s of (await shipments._internalShipmentBasics({ ids })).shipments) jobNumbers.set(s.id, s.jobNumber);
  } catch (err) {
    log.warn(err, "the job numbers of shipments that left a master job could not be read");
  }
  return ids.map((shipmentId) => ({
    shipmentId,
    jobNumber: jobNumbers.get(shipmentId) ?? "",
    shares: shares.filter((c) => c.shipmentId === shipmentId).map((c) => ({ lineId: c.lineId, amount: carriedCost(c).amount!, currency: carriedCost(c).currency })),
  }));
}

/** Refuses a line Trucking already keeps on one of the shipments that would carry a part of it. */
async function assertNotKeptByTruckingFor(
  companyId: string,
  houses: SplitHouse[],
  line: Pick<MasterJobCostRecord, "category" | "splitMethod"> & Partial<Pick<MasterJobCostRecord, "inSplit" | "excludedShipmentIds">>,
): Promise<void> {
  if (!line.category || line.inSplit === false) return;
  const inSplit = housesInSplit(line, houses);
  const weights = splitWeights(line.splitMethod, inSplit);
  await assertNotKeptByTrucking(companyId, inSplit.filter((_, i) => weights[i]! > 0).map((h) => h.shipmentId), line.category);
}

class MasterJobCostService {
  async view(companyId: string, masterJobId: string): Promise<MasterJobCostsView> {
    assertMasterJobId(masterJobId);
    const [houses, lines] = await Promise.all([housesOf(masterJobId), masterJobCostRepository.list(companyId, masterJobId)]);
    const invoiceIds = [...new Set(lines.map((l) => l.supplierInvoiceId).filter((id): id is string => !!id))];
    const shared = await splitOf(companyId, masterJobId, lines, houses);
    const [paidOn, stillCarried, state] = await Promise.all([
      supplierInvoiceRepository.paidDays(companyId, invoiceIds),
      stillCarriedOf(shared.carried.filter((c) => !houses.some((h) => h.shipmentId === c.shipmentId))),
      masterJobCostRepository.splitState(companyId, masterJobId, splitRows(masterJobId, lines, [...shared.shares, ...shared.wouldGet])),
    ]);
    // A billed shipment that left is told apart, with what it carries (stillCarried).
    const split = {
      ...state,
      billedKept: (state.billedKept ?? []).filter((id) => shared.billed.includes(id)),
      billed: shared.billed,
      stillCarried,
      onNobody: shared.onNobody,
      over: shared.over,
    };
    const shares = shownShares(shared);
    // A line of a supplier invoice marked paid stays as paid (D11): the tab says so, as the job's Costs Breakdown does.
    return withVsEstimate({ lines: lines.map((l) => toItem(l, paidOn)), houses, shares, split });
  }

  async add(companyId: string, masterJobId: string, input: MasterJobCostInput, actorUserId = ""): Promise<MasterJobCostsView> {
    assertMasterJobId(masterJobId);
    const values = { category: "", ...changesOf(input) };
    // housesOf also refuses a master job that is not the company's.
    await assertNotKeptByTruckingFor(companyId, await housesOf(masterJobId), { category: values.category ?? "", splitMethod: values.splitMethod ?? "wm", inSplit: values.inSplit });
    await supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, { supplierInvoiceId: null, masterJobId }, values);
    await masterJobCostRepository.create(companyId, masterJobId, values);
    // A master job's invoice is one row of Accounts Payable, payable once (D16).
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { masterJobIds: [masterJobId] }, "master_job");
    return this.view(companyId, masterJobId);
  }

  async update(companyId: string, masterJobId: string, id: string, input: MasterJobCostUpdate, actorUserId = ""): Promise<MasterJobCostsView> {
    assertMasterJobId(masterJobId);
    if (!isUuid(id)) throw APIError.notFound("Master job cost not found");
    const { excludedShipmentIds, ...fields } = input;
    const changes = changesOf(fields);
    const current = await masterJobCostRepository.get(id, companyId, masterJobId);
    if (!current) throw APIError.notFound("Master job cost not found");
    const newCodeOrSplit = changes.category !== undefined || changes.splitMethod !== undefined || changes.inSplit !== undefined;
    const houses = excludedShipmentIds !== undefined || newCodeOrSplit ? await housesOf(masterJobId) : [];
    if (excludedShipmentIds !== undefined) changes.excludedShipmentIds = excludedAmong(excludedShipmentIds, houses, changes.splitMethod ?? current.splitMethod);
    // A new charge code or split, a line put in the split and a shipment put back in it are checked
    // against Trucking (a line out of the split has no shares to check); a share Trucking came to
    // keep since is left out of the split (splitOf), so the line's other fields, and taking
    // another shipment out, stay possible.
    const next = { ...current, ...changes } as MasterJobCostRecord;
    if (next.category && newCodeOrSplit) {
      await assertNotKeptByTruckingFor(companyId, houses, next);
    } else if (next.category && excludedShipmentIds !== undefined) {
      const backIn = houses.filter((h) => current.excludedShipmentIds.includes(h.shipmentId) && !next.excludedShipmentIds.includes(h.shipmentId));
      await assertNotKeptByTruckingFor(companyId, backIn, next);
    }
    await supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], changes);
    const row = await masterJobCostRepository.update(id, companyId, masterJobId, changes);
    if (!row) throw APIError.notFound("Master job cost not found");
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { masterJobIds: [masterJobId] }, "master_job");
    return this.view(companyId, masterJobId);
  }

  async remove(companyId: string, masterJobId: string, id: string, actorUserId = ""): Promise<MasterJobCostsView> {
    assertMasterJobId(masterJobId);
    if (!isUuid(id)) throw APIError.notFound("Master job cost not found");
    const current = await masterJobCostRepository.get(id, companyId, masterJobId);
    if (current) await supplierInvoiceService.beforeLineChange({ companyID: companyId, userID: actorUserId }, current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], "delete");
    if (!(await masterJobCostRepository.softDelete(id, companyId, masterJobId))) throw APIError.notFound("Master job cost not found");
    await supplierInvoiceService.afterLineWrite({ companyID: companyId, userID: actorUserId }, { masterJobIds: [masterJobId] }, "master_job");
    return this.view(companyId, masterJobId);
  }

  /**
   * Processes the split: works every line's shares out over the master job's shipments as they are
   * now and writes them into the shipments' Costs Breakdowns, replacing the previous shares
   * (splitOf); a billed shipment keeps its own. Worked out under the master job's and the shipments' locks, so the write that comes last read
   * the latest lines. Nothing else puts a cost on a shipment.
   */
  async process(companyId: string, masterJobId: string): Promise<MasterJobCostsView> {
    assertMasterJobId(masterJobId);
    await masterJobCostRepository.replaceSplitRows(
      companyId,
      masterJobId,
      async () => {
        const houses = await housesOf(masterJobId);
        return {
          shipmentIds: houses.map((h) => h.shipmentId),
          rows: async () => {
            const lines = await masterJobCostRepository.list(companyId, masterJobId);
            return splitRows(masterJobId, lines, (await splitOf(companyId, masterJobId, lines, houses)).shares);
          },
        };
      },
      // New shares of a line whose invoice is paid are paid too (D16).
      (tx) => supplierInvoiceRepository.sharesFollowPaid(tx, companyId, { masterJobId }),
    );
    return this.view(companyId, masterJobId);
  }

  /**
   * A shipment that left the master job, or was deleted, carries none of its costs: only that is
   * written without processing. The statuses of a shipment whose selling rows were taken away follow
   * (n9), sent once the write is done.
   */
  async dropSharesOfLeftShipments(companyId: string, masterJobId: string): Promise<void> {
    assertMasterJobId(masterJobId);
    const follows: ReturnType<typeof statusesFollow>[] = [];
    await masterJobCostRepository.dropSplitRowsOutside(
      companyId,
      masterJobId,
      async () => (await housesOf(masterJobId)).map((h) => h.shipmentId),
      (shipmentId) => {
        const follow = statusesFollow(companyId, shipmentId);
        follows.push(follow);
        return follow.afterSet;
      },
    );
    for (const follow of follows) await follow.deliver();
  }
}

export const masterJobCostService = new MasterJobCostService();
