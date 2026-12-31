import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { fx, shipments } from "~encore/clients";
import { normalizeContainerNumber } from "../../../lib/containerNumber";
import { chargeLabel } from "../../../lib/chargeCodes";
import { compareJobNumbers } from "../../../lib/jobNumber";
import { canDecideQuoteInquiry } from "../../../lib/salesPolicy";
import { isUuid } from "../../../lib/uuid";
import { masterJobCostRepository, type BeforeLineWrite, type Reader, type SplitRowValues, type Tx } from "../repositories/masterJobCost.repository";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { truckingLinesRepository } from "../repositories/truckingLines.repository";
import { sameCostCodes } from "../utils/truckingLines.utils";
import { assertNotKeptByTrucking, assertSupplierCompany, buyingChanges, unlinkOnVendorChange, withLiveSuppliers } from "./invoicing.service";
import { supplierInvoiceService } from "./supplierInvoice.service";
import { invoiceElsewhere, namesItsInvoice } from "./invoiceAlsoOn";
import { lineEditorOf } from "./lineEditor";
import { masterJobLineText } from "../lib/costHistory";
import { tellMasterJobCostHistory } from "./costHistory.service";
import { statusesFollow } from "./sellingStatusFollow";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";
import { carriedCost, carriedUncounted, carriersOf, chargedOnByDefault, chargeOnAfter, countedCents, housesInContainer, housesInSplit, lineTooHigh, lineTotalCents, masterJobRef, mayCarry, planSoldAtCost, shareLine, soldAtCostRows, splitStandingOf, weighingIn, type CarriedShare, type CurrentSoldAtCostRow, type LineSplit, type SplitHouse } from "../lib/masterJobSplit";
import { asReadNow, changedNow, lineMovedOn, type MasterJobLineAsRead } from "../lib/masterJobCostWas";
import { chargeKey } from "../lib/jobCostTotals";
import { chargeOn, chargesToBring, quotedShares, type QuoteStanding } from "../lib/quoteStanding";
import { lineVsEstimate, totalVsEstimate, type LineVsEstimate } from "../lib/masterJobVsEstimate";
import type { MasterJobCostRecord, MasterJobSplitMethod, NewMasterJobCostRecord } from "../schemas/masterJobCost.schema";
import type {
  MasterJobCostAdd,
  MasterJobCostInput,
  MasterJobCostItem,
  MasterJobCostsView,
  MasterJobCostUpdate,
  MasterJobEstimate,
  MasterJobCostWas,
  MasterJobLineAmount,
  MasterJobShareElsewhere,
  MasterJobShareItem,
  MasterJobSplitStanding,
  MasterJobStillCarried,
} from "../interfaces/interfaces";

// A master job's buying costs (its Costs Breakdown). Each line is shared out over the master job's
// shipments - by W/M (an air master job's by chargeable weight) or equally, as the line says. The view always shows that split as it stands,
// but a shipment carries its share, as a read-only row of its own Costs Breakdown, only once someone
// processes the split (process). Only a shipment that leaves loses its share by itself.

/** More than any container number has. */
const CONTAINER_CHARS = 20;

/** A container number as a line keeps it. */
const lineContainer = (raw: string) => normalizeContainerNumber(raw).slice(0, CONTAINER_CHARS);

const SPLIT_METHODS: readonly MasterJobSplitMethod[] = ["wm", "shipment"];

const toItem = (r: MasterJobCostRecord, paidOn: ReadonlyMap<string, string> = new Map()): MasterJobCostItem => ({
  id: r.id,
  masterJobId: r.masterJobId,
  category: r.category,
  description: r.description,
  vendor: r.vendor,
  supplierCustomerId: r.supplierCustomerId,
  estQty: r.estQty,
  estAmount: r.estAmount,
  estCurrency: r.estCurrency,
  realQty: r.realQty,
  realAmount: r.realAmount,
  realCurrency: r.realCurrency,
  invoiceNumber: r.invoiceNumber,
  received: r.received,
  containerNumber: r.containerNumber,
  chargeOn: r.chargeOn,
  splitMethod: r.splitMethod,
  inSplit: r.inSplit,
  excludedShipmentIds: r.excludedShipmentIds,
  sortOrder: r.sortOrder,
  supplierInvoiceId: r.supplierInvoiceId,
  invoicePaidOn: (r.supplierInvoiceId && paidOn.get(r.supplierInvoiceId)) || null,
});

export function changesOf(input: MasterJobCostInput): Partial<NewMasterJobCostRecord> {
  if (input.splitMethod !== undefined && !SPLIT_METHODS.includes(input.splitMethod)) {
    throw APIError.invalidArgument('splitMethod must be "wm" or "shipment"');
  }
  // The same cleaning as a shipment's buying line (charge code, decimal amounts).
  const { haulierId: _h, unit: _u, ...line } = buyingChanges(input);
  return {
    ...line,
    ...(input.splitMethod !== undefined ? { splitMethod: input.splitMethod } : {}),
    ...(input.containerNumber !== undefined ? { containerNumber: lineContainer(input.containerNumber) } : {}),
  } as Partial<NewMasterJobCostRecord>;
}

/**
 * The shipments to leave out of a line, kept to those linked now. A line can't leave out every
 * shipment that would carry it: a cancelled or Short-shipped one carries nothing, and a line split by W/M (an air one's by chargeable
 * weight) is carried only by the shipments with a weight or volume, so the last of those stays in too.
 */
export function excludedAmong(ids: string[], houses: SplitHouse[], splitMethod: string, containerNumber = ""): string[] {
  if (!Array.isArray(ids)) throw APIError.invalidArgument("excludedShipmentIds must be a list of shipments");
  const out = new Set(ids.map((id) => String(id).toLowerCase()));
  const excluded = houses.filter((h) => out.has(h.shipmentId)).map((h) => h.shipmentId);
  const carriers = housesInContainer(containerNumber, houses).filter((h) => mayCarry(h) && (splitMethod !== "wm" || h.freightTon > 0));
  if (carriers.length > 0 && carriers.every((h) => excluded.includes(h.shipmentId))) {
    throw APIError.failedPrecondition(splitMethod === "wm" ? "At least one shipment with a weight or volume stays in the split" : "At least one shipment stays in the split");
  }
  return excluded;
}

/** The id as the shares' refs hold it: the database takes one in capitals as the same, a compared text would not (fault 243). */
export function masterJobIdOf(masterJobId: string): string {
  if (!isUuid(masterJobId)) throw APIError.invalidArgument("masterJobId must be a master job id");
  return masterJobId.toLowerCase();
}

const LINE_CHANGED =
  "this line was changed meanwhile by someone else, so nothing was saved: it is shown as it is now - type yours again if it is still needed";

const notDeleted = (now: MasterJobCostRecord, shown: MasterJobLineAsRead) => {
  const what = changedNow(now, shown);
  return APIError.aborted(
    `this line was changed meanwhile by someone else, so it was not deleted.${what ? ` It has now: ${what}.` : ""} Delete it again if it should still go`,
  );
};

/** Whether this person may take a cost off the customers' billing. A call from inside the app (no role) may. */
const mayStopCharging = (role: string | undefined) => role === undefined || canDecideQuoteInquiry(role);

/** What says which shipments sell a line on, beside those taken out of it and its charge. */
const CARRY_FIELDS = ["chargeOn", "inSplit", "splitMethod", "containerNumber", "estAmount", "estQty", "realAmount", "realQty"] as const;

/**
 * A cost charged on is a manager's to take off the customers' billing, as its selling row on a shipment is: so a change of
 * a line, or its deletion (`change` null), after which processing the split would take away a selling row it leaves now
 * (sellingTakenOff). Judged on the lines as they are in the write, after its other locks. A shipment moved to another
 * container or off the master job is no change of a cost: the split follows the cargo, whoever processes it. A call from
 * inside the app (no role) may.
 */
export async function assertMayStopCharging(
  tx: Tx,
  { companyId, masterJobId, id, role }: { companyId: string; masterJobId: string; id: string; role: string | undefined },
  change: Partial<MasterJobCostRecord> | null,
  houses: SplitHouse[],
): Promise<void> {
  if (mayStopCharging(role)) return;
  const line = await masterJobCostRepository.getHeld(tx, id, companyId, masterJobId);
  if (!line) return;
  const carrying = new Set(houses.filter(mayCarry).map((h) => h.shipmentId));
  const selling = (await masterJobCostRepository.soldAtCost(tx, companyId, masterJobId)).filter((r) => carrying.has(r.shipmentId));
  if (selling.length === 0) return;
  const lines = await masterJobCostRepository.list(companyId, masterJobId, tx);
  const after = lines.flatMap((l) => (l.id !== line.id ? [l] : change ? [{ ...l, ...change }] : []));
  const given = await splitGivenOf(companyId, masterJobId, [...lines, ...after], houses, tx);
  const already = sellingTakenOff(given, masterJobId, lines, houses, selling);
  const lost = sellingTakenOff(given, masterJobId, after, houses, selling).find((r) => !already.includes(r));
  if (!lost) return;
  // Still the shipment's to carry, and sold no more: only the quote it is priced from takes it off.
  const its = after.find((l) => masterJobRef(masterJobId, l.id) === lost.sourceMasterJobRef);
  if (its?.chargeOn && given.quotes.priced.has(lost.shipmentId) && carriersOf(its, houses).includes(lost.shipmentId)) {
    throw APIError.permissionDenied(
      `${lineName(its)} is charged on to a customer whose shipment is priced from a quote, and only while the charge has a real cost here: only a manager can take it off their billing`,
    );
  }
  throw APIError.permissionDenied("This cost is charged on to the customers already: only a manager can take it off their billing");
}

/**
 * Of these selling rows of the master job's shipments, those that go once the split of these lines is processed. A line
 * whose container no shipment is in is taken as one of all of them: its number is corrected before a part of it moves
 * (process), so what it says besides is what counts.
 */
function sellingTakenOff(given: SplitGiven, masterJobId: string, lines: MasterJobCostRecord[], houses: SplitHouse[], selling: CurrentSoldAtCostRow[]): CurrentSoldAtCostRow[] {
  const judged = lines.map((l) => (containerLost(l, houses) ? { ...l, containerNumber: "" } : l));
  const { shares, wouldGet } = splitFrom(given, judged, houses);
  const gone = new Set(planSoldAtCost(selling, soldAtCostRows(splitRows(masterJobId, judged, [...shares, ...wouldGet], new Map())), new Set()).remove);
  return selling.filter((r) => gone.has(r.id));
}

/**
 * Whether a line in the split costs something and names a container no shipment is in, as after a number changed on one
 * side only. A cancelled shipment's container is one of the master job still; with no shipments there is nothing to match.
 */
const containerLost = (l: MasterJobCostRecord, houses: SplitHouse[]): boolean =>
  l.inSplit && !!l.containerNumber && countedCents(l) != null && houses.length > 0 && housesInContainer(l.containerNumber, houses).length === 0;

/** A line in a refusal. */
const lineName = (line: MasterJobCostRecord) => line.description || (line.category && chargeLabel(line.category)) || "A cost";

const TOO_HIGH = "quantity × amount comes to more than 999,999,999,999.99";

const copiedLineGone = () => APIError.notFound("this line was deleted meanwhile by someone else, so nothing was copied");

/** What a copy takes of its line: what it costs and how it is split; not its invoice number or Received, which belong to one invoice. */
const copyOf = (line: MasterJobCostRecord, houses: SplitHouse[]): Partial<NewMasterJobCostRecord> => ({
  category: line.category,
  description: line.description,
  vendor: line.vendor,
  supplierCustomerId: line.supplierCustomerId,
  estQty: line.estQty,
  estAmount: line.estAmount,
  estCurrency: line.estCurrency,
  realQty: line.realQty,
  realAmount: line.realAmount,
  realCurrency: line.realCurrency,
  splitMethod: line.splitMethod,
  inSplit: line.inSplit,
  containerNumber: line.containerNumber,
  // Named when its line was: a number corrected since is corrected on the copy too (renameContainers).
  containerSetAt: line.containerSetAt ?? line.createdAt,
  chargeOn: line.chargeOn,
  excludedShipmentIds: excludedAmong(line.excludedShipmentIds, houses, line.splitMethod, line.containerNumber),
});

/** Refuses a quantity and an amount that together come to more than a share can hold (faults 130, 134): only a side being changed. */
export function assertLineTotals(line: Partial<NewMasterJobCostRecord>, changes: Partial<NewMasterJobCostRecord>): void {
  const est = changes.estQty !== undefined || changes.estAmount !== undefined;
  const real = changes.realQty !== undefined || changes.realAmount !== undefined;
  if ((est && lineTooHigh(line.estAmount ?? null, line.estQty ?? null)) || (real && lineTooHigh(line.realAmount ?? null, line.realQty ?? null))) {
    throw APIError.invalidArgument(TOO_HIGH);
  }
}

/** The master job's shipments with what each weighs in the split, from the shipments service (refuses a master job not of the company). */
export const splitHousesOf = (masterJobId: string): Promise<{ houses: SplitHouse[]; byChargeableWeight: boolean }> => shipments._internalMasterJobHouses({ masterJobId });

/** The numbers of these shipments by id, for the words of a line in the history. */
const jobNumbersIn = (houses: readonly SplitHouse[]): Map<string, string> => new Map(houses.map((h) => [h.shipmentId, h.jobNumber]));

const housesOf = async (masterJobId: string): Promise<SplitHouse[]> => (await splitHousesOf(masterJobId)).houses;

/** The numbers of the shipments left out of a line, for the history alone: when they can't be read, the money write goes on without them. */
const namesLeftOut = async (masterJobId: string, line: Pick<MasterJobCostRecord, "excludedShipmentIds">): Promise<Map<string, string>> =>
  line.excludedShipmentIds.length > 0 ? housesOf(masterJobId).then(jobNumbersIn, () => new Map()) : new Map();

/** Its shipments, none once it is deleted. */
async function housesNow(masterJobId: string): Promise<SplitHouse[]> {
  try {
    return await housesOf(masterJobId);
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.NotFound) return [];
    throw err;
  }
}

const truckingKey = (shipmentId: string, code: string) => `${shipmentId} ${code}`;

/** The view without its estimates. */
type SplitView = Omit<MasterJobCostsView, "vsEstimate" | "totalVsEstimate">;

/** The day each supplier invoice of these lines was marked paid; an unpaid one has none. */
const paidDaysOf = (companyId: string, lines: MasterJobCostRecord[], reader?: Reader): Promise<Map<string, string>> =>
  supplierInvoiceRepository.paidDays(companyId, [...new Set(lines.map((l) => l.supplierInvoiceId).filter((id): id is string => !!id))], reader);

/**
 * The shares as rows of the shipments' Costs Breakdowns. A share of a line whose supplier invoice is paid is received,
 * whatever the line says: the database keeps no paid share that is not (fault 143).
 */
export function splitRows(masterJobId: string, lines: MasterJobCostRecord[], shares: MasterJobShareItem[], paidOn: ReadonlyMap<string, string>): SplitRowValues[] {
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
      received: line.received || (!!line.supplierInvoiceId && paidOn.has(line.supplierInvoiceId)),
      sourceMasterJobRef: masterJobRef(masterJobId, line.id),
      lineSort: line.sortOrder,
      chargeOn: line.chargeOn,
    };
  });
}

// CZK per 1 unit of a currency at today's ČNB fixing. Without the rates (fx can't be read) only
// lines in one currency are compared.
export async function czkRatesToday(): Promise<(currency: string) => number | null> {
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
  /** What the billed ones have of a line's real cost by their quotes' estimates */
  quoted: CarriedShare[];
  /** The billed shipments on the master job */
  billed: string[];
  onNobody: MasterJobLineAmount[];
  over: MasterJobLineAmount[];
  /** Who gets no part of a line, its cost being on it from elsewhere */
  elsewhere: MasterJobShareElsewhere[];
}

const amountOf = (cents: number) => (cents / 100).toFixed(2);

/** What splitting the lines is judged on beside the lines and the shipments themselves. */
export interface SplitGiven {
  carried: CarriedShare[];
  billed: ReadonlySet<string>;
  /** What the shipments have from their quotes */
  quotes: QuoteStanding;
  /** The charges Trucking keeps on a shipment (truckingLinesRepository keptBuyingCodes) */
  keptByTrucking: ReadonlySet<string>;
}

/** Every code the lines' charges go by, for keptBuyingCodes. */
export const codesOfLines = (lines: readonly MasterJobCostRecord[]): string[] => [...new Set(lines.flatMap((l) => (l.category ? sameCostCodes(l.category) : [])))];

type FromElsewhere = Pick<SplitGiven, "quotes" | "keptByTrucking">;

const keepsLine = ({ keptByTrucking }: FromElsewhere, line: MasterJobCostRecord, shipmentId: string): boolean =>
  !!line.category && sameCostCodes(line.category).some((code) => keptByTrucking.has(truckingKey(shipmentId, code)));

/**
 * Which sides of a line a shipment has from elsewhere as it is now: its estimate from its quote, until a share has
 * brought the charge at its real cost, or all of it kept by Trucking.
 */
export const fromElsewhere =
  (given: FromElsewhere) =>
  (line: MasterJobCostRecord, shipmentId: string): { est: boolean; real: boolean } => {
    const trucking = keepsLine(given, line, shipmentId);
    const { priced, brought } = given.quotes;
    return { est: trucking || (priced.has(shipmentId) && !brought.has(chargeOn(shipmentId, chargeKey(line.category, line.description)))), real: trucking };
  };

/**
 * The split every reader takes - the preview, processing it, and whether the shipments carry it.
 *
 * The shares are as the shipments carry them: a shipment priced from a quote takes its estimate from
 * the quote alone, so it gets the real part of a line only - and, once that is there for one line of a charge, the
 * quote's estimate no longer counts and it gets the lines of the charge still estimated too; a shipment whose cost of the line's
 * code Trucking keeps gets no part (the haulier's cost is there from the trip and would count twice). A billed
 * shipment keeps the shares it carries, and the others split the rest (lib/masterJobSplit shareLine).
 * `reader`: the transaction of a write that works it out while it holds its locks (so one read after the other).
 */
export async function splitOf(companyId: string, masterJobId: string, lines: MasterJobCostRecord[], houses: SplitHouse[], reader?: Reader): Promise<Split> {
  return splitFrom(await splitGivenOf(companyId, masterJobId, lines, houses, reader), lines, houses);
}

async function splitGivenOf(companyId: string, masterJobId: string, lines: MasterJobCostRecord[], houses: SplitHouse[], reader?: Reader): Promise<SplitGiven> {
  const ids = houses.map((h) => h.shipmentId);
  const { carried, billed } = await masterJobCostRepository.billedStanding(companyId, masterJobId, ids, reader);
  const quotes = await invoiceCostRepository.quoteStandingOf(companyId, ids, reader);
  const keptByTrucking = await truckingLinesRepository.keptBuyingCodes(companyId, ids, codesOfLines(lines), reader);
  return { carried, billed, quotes, keptByTrucking };
}

/** splitOf, from what was read already. */
export function splitFrom(given: SplitGiven, lines: MasterJobCostRecord[], houses: SplitHouse[]): Split {
  const { carried, billed, quotes } = given;
  const ids = houses.map((h) => h.shipmentId);
  const keeps = (line: MasterJobCostRecord, shipmentId: string) => keepsLine(given, line, shipmentId);
  // Once processed: the quote's estimate goes with the first real cost of its charge, and stays on a billed shipment.
  const now = fromElsewhere(given);
  const toBring = chargesToBring(lines, houses, keeps);
  const processed = fromElsewhere({ ...given, quotes: { ...quotes, brought: toBring } });
  const elsewhere = (line: MasterJobCostRecord, shipmentId: string, free = !billed.has(shipmentId)) => {
    const has = (free ? processed : now)(line, shipmentId);
    return { ...has, est: has.est || (quotes.priced.has(shipmentId) && lineTotalCents(line.realAmount, line.realQty) != null) };
  };
  const quoted = quotedShares(lines, houses, quotes.estimates.filter((e) => billed.has(e.shipmentId)), (line, id) => keeps(line, id) || carried.some((c) => c.lineId === line.id && c.shipmentId === id));
  const sharesOf = (line: MasterJobCostRecord, split: LineSplit): MasterJobShareItem[] =>
    split.shares.flatMap((s) => {
      const has = elsewhere(line, s.shipmentId, true);
      const share = { lineId: line.id, shipmentId: s.shipmentId, est: has.est ? null : s.est, real: has.real ? null : s.real };
      return share.est == null && share.real == null ? [] : [share];
    });
  const out: Split = { shares: [], wouldGet: [], carried, quoted, billed: ids.filter((id) => billed.has(id)), onNobody: [], over: [], elsewhere: [] };
  for (const line of lines) {
    const ofLine = carried.filter((c) => c.lineId === line.id);
    const covered = (shipmentId: string) => {
      const has = elsewhere(line, shipmentId);
      const own = ofLine.filter((c) => c.shipmentId === shipmentId);
      return { est: has.est && !own.some((c) => c.est != null), real: has.real && !own.some((c) => c.real != null || c.est != null) };
    };
    const byQuote = quoted.filter((c) => c.lineId === line.id);
    const split = shareLine(line, houses, { carried: ofLine, billed, covered, quoted: byQuote });
    out.shares.push(...sharesOf(line, split));
    if (out.billed.length) {
      // What one that takes no part keeps all the same (it left, is cancelled or Short-shipped, or was taken out of the line) is off the line.
      const taking = new Set(housesInSplit(line, houses).map((h) => h.shipmentId));
      const plain = shareLine(line, houses, { carried: ofLine.filter((c) => !taking.has(c.shipmentId)), billed: new Set() });
      out.wouldGet.push(...sharesOf(line, plain).filter((s) => billed.has(s.shipmentId)));
    }
    // A line no shipment can carry for want of a W/M, or with all of them taken out, is told by the screen itself.
    if (split.onNobody > 0 && (ofLine.length > 0 || housesInSplit(line, houses).some((h) => billed.has(h.shipmentId)))) {
      out.onNobody.push({ lineId: line.id, amount: amountOf(split.onNobody), currency: split.currency });
    }
    if (split.over > 0) out.over.push({ lineId: line.id, amount: amountOf(split.over), currency: split.currency });
    if (line.inSplit) {
      out.over.push(...carriedByLine(ofLine.filter((c) => carriedUncounted(line, c))));
      // A billed one that carries nothing of the line is told too: its cost comes from elsewhere all the same (fault 48).
      const missing = (id: string) => (billed.has(id) ? covered(id) : elsewhere(line, id));
      out.elsewhere.push(...elsewhereOf(line, houses, elsewhere, (id) => (byQuote.some((c) => c.shipmentId === id) ? { est: true, real: true } : missing(id))));
    } else {
      // Taken out of the split since they were billed: all they carry of it is told (fault 137).
      out.over.push(...carriedByLine(ofLine).map((a) => ({ ...a, outOfSplit: true })));
    }
  }
  // A line deleted since a shipment was billed: all of what it carries of it is over.
  const known = new Set(lines.map((l) => l.id));
  out.over.push(...carriedByLine(carried.filter((c) => !known.has(c.lineId))));
  return out;
}

/**
 * The shipments that would carry a part of what counts of the line - its real cost, or its estimate while it has none -
 * but have it from elsewhere. `missing`: the sides each one has no part of for that.
 */
function elsewhereOf(
  line: MasterJobCostRecord,
  houses: SplitHouse[],
  has: (line: MasterJobCostRecord, shipmentId: string) => { est: boolean; real: boolean },
  missing: (shipmentId: string) => { est: boolean; real: boolean },
): MasterJobShareElsewhere[] {
  const real = lineTotalCents(line.realAmount, line.realQty) != null;
  if (countedCents(line) == null) return [];
  return weighingIn(line, houses).flatMap((shipmentId): MasterJobShareElsewhere[] => {
    const none = missing(shipmentId);
    if (!(real ? none.real : none.est)) return [];
    // What Trucking keeps is off both sides; a quote gives the estimate only (a billed one keeps it beside a real cost).
    return [{ lineId: line.id, shipmentId, by: has(line, shipmentId).real ? "trucking" : "quote" }];
  });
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

/** The job numbers of shipments that left; one that can't be read, or is deleted, has none. */
async function jobNumbersOf(ids: string[]): Promise<Map<string, string>> {
  const jobNumbers = new Map<string, string>();
  try {
    for (const s of (await shipments._internalShipmentBasics({ ids })).shipments) jobNumbers.set(s.id, s.jobNumber);
  } catch (err) {
    log.warn(err, "the job numbers of shipments that left a master job could not be read");
  }
  return jobNumbers;
}

/** By job number, one that can't be read last. */
const byJobNumber = (a: { jobNumber: string }, b: { jobNumber: string }) => compareJobNumbers(a.jobNumber, b.jobNumber);

/** What each billed shipment that left still carries, by job number (blank when it can't be read, or the job is deleted). */
async function stillCarriedOf(carried: CarriedShare[]): Promise<MasterJobStillCarried[]> {
  const shares = carried.filter((c) => c.est != null || c.real != null);
  if (shares.length === 0) return [];
  const ids = [...new Set(shares.map((c) => c.shipmentId))];
  const jobNumbers = await jobNumbersOf(ids);
  return ids
    .map((shipmentId) => ({
      shipmentId,
      jobNumber: jobNumbers.get(shipmentId) ?? "",
      shares: shares.filter((c) => c.shipmentId === shipmentId).map((c) => ({ lineId: c.lineId, amount: carriedCost(c).amount!, currency: carriedCost(c).currency })),
    }))
    .sort(byJobNumber);
}

/** Refuses a line Trucking already keeps on one of the shipments that would carry a part of it. `tx`: the write's transaction, once its locks are held. */
export async function assertNotKeptByTruckingFor(
  companyId: string,
  houses: SplitHouse[],
  line: Pick<MasterJobCostRecord, "category" | "splitMethod"> & Partial<Pick<MasterJobCostRecord, "inSplit" | "excludedShipmentIds" | "containerNumber">>,
  tx?: Reader,
): Promise<void> {
  if (!line.category || line.inSplit === false) return;
  const held = tx ? [{ reader: tx, jobNumbers: jobNumbersIn(houses) }] : [];
  await assertNotKeptByTrucking(companyId, weighingIn(line, houses), line.category, ...held);
}

/** What a line's write is held to: the parts the screen told, and the supplier invoice Accounts Payable is asked about. */
const judgedOn = (current: MasterJobCostRecord, shown: MasterJobLineAsRead): Partial<MasterJobCostRecord> => ({
  ...asReadNow(current, shown),
  supplierInvoiceId: current.supplierInvoiceId,
  invoiceNumber: current.invoiceNumber,
});
const onAnotherInvoice = (read: MasterJobCostRecord, now: MasterJobCostRecord): boolean => read.supplierInvoiceId !== now.supplierInvoiceId || read.invoiceNumber !== now.invoiceNumber;

/** Where the shipments stand against the split as it is now. */
const standingOf = (companyId: string, masterJobId: string, lines: MasterJobCostRecord[], shared: Split, paidOn: ReadonlyMap<string, string>) =>
  masterJobCostRepository.splitState(companyId, masterJobId, splitRows(masterJobId, lines, [...shared.shares, ...shared.wouldGet], paidOn));

class MasterJobCostService {
  async view(companyId: string, masterJobId: string): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    const [{ houses, byChargeableWeight }, lines] = await Promise.all([splitHousesOf(masterJobId), masterJobCostRepository.list(companyId, masterJobId)]);
    const shared = await splitOf(companyId, masterJobId, lines, houses);
    const paidOn = await paidDaysOf(companyId, lines);
    const [stillCarried, state] = await Promise.all([
      stillCarriedOf(shared.carried.filter((c) => !houses.some((h) => h.shipmentId === c.shipmentId))),
      standingOf(companyId, masterJobId, lines, shared, paidOn),
    ]);
    const { carrying = [], ...standing } = state;
    const gone = carrying.filter((id) => !houses.some((h) => h.shipmentId === id));
    const goneNumbers = gone.length ? await jobNumbersOf(gone) : new Map<string, string>();
    // A billed shipment that left is told apart, with what it carries (stillCarried).
    const split = {
      ...standing,
      // In the order the shipments are listed in.
      billedKept: shared.billed.filter((id) => standing.billedKept?.includes(id)),
      billed: shared.billed,
      stillCarried,
      onNobody: shared.onNobody,
      over: shared.over,
      elsewhere: shared.elsewhere,
      leftCarrying: gone.map((shipmentId) => ({ shipmentId, jobNumber: goneNumbers.get(shipmentId) ?? "" })).sort(byJobNumber),
    };
    const shares = shownShares(shared);
    // A line of a supplier invoice marked paid stays as paid (D11): the tab says so, as the job's Costs Breakdown does.
    return withVsEstimate({ lines: lines.map((l) => toItem(l, paidOn)), houses, byChargeableWeight, shares, split });
  }

  /** Whether the master job's shipments carry its costs: asked before one of them is billed (decision 8). */
  async splitStanding(companyId: string, masterJobId: string): Promise<{ standing: MasterJobSplitStanding }> {
    masterJobId = masterJobIdOf(masterJobId);
    const [houses, lines] = await Promise.all([housesOf(masterJobId), masterJobCostRepository.list(companyId, masterJobId)]);
    const state = await standingOf(companyId, masterJobId, lines, await splitOf(companyId, masterJobId, lines, houses), await paidDaysOf(companyId, lines));
    return { standing: splitStandingOf(state) };
  }

  /** How many costs the master job has, a deleted one too: Shipments looks once more right after deleting it (add looks at the master job after its own write). */
  async costCount(companyId: string, masterJobId: string): Promise<number> {
    return (await masterJobCostRepository.list(companyId, masterJobIdOf(masterJobId))).length;
  }

  async add(companyId: string, masterJobId: string, input: MasterJobCostAdd, actorUserId = ""): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    const { excludedShipmentIds, afterCostId, copy, lineId, ...fields } = input;
    // The id the page gives the line, so that sending it again after a lost answer adds no second one (fault 45, 90).
    if (lineId !== undefined && !isUuid(lineId)) throw APIError.invalidArgument("lineId must be a UUID");
    if (copy && afterCostId === undefined) throw APIError.invalidArgument("A copy needs the line it is of (afterCostId)");
    const id = lineId?.toLowerCase();
    if (id && (await this.addedAlready(id, companyId, masterJobId))) return this.view(companyId, masterJobId);
    // housesOf also refuses a master job that is not the company's.
    const houses = await housesOf(masterJobId);
    // A copy of a line deleted meanwhile is refused at once (createAfter refuses it again under the lock, for one deleted
    // in between, before the approval is taken back).
    const above = afterCostId === undefined || !isUuid(afterCostId) ? null : await masterJobCostRepository.get(afterCostId.toLowerCase(), companyId, masterJobId);
    if (afterCostId !== undefined && !above) throw copiedLineGone();
    const values: Partial<NewMasterJobCostRecord> = copy && above ? copyOf(above, houses) : { category: "", ...changesOf(fields) };
    assertLineTotals(values, values);
    const splitMethod = values.splitMethod ?? "wm";
    values.chargeOn ??= chargedOnByDefault(values.category ?? "");
    if (!copy) await assertSupplierCompany(values.supplierCustomerId, null);
    if (!copy && excludedShipmentIds !== undefined) values.excludedShipmentIds = excludedAmong(excludedShipmentIds, houses, splitMethod, values.containerNumber);
    await assertNotKeptByTruckingFor(companyId, houses, { category: values.category ?? "", splitMethod, inSplit: values.inSplit, excludedShipmentIds: values.excludedShipmentIds, containerNumber: values.containerNumber });
    const withId = id ? { id } : {};
    // The invoice the line comes to, approved, is approved again: taken back in the line's own write, so a copy refused
    // there keeps the approval.
    const editor = await lineEditorOf(companyId, actorUserId);
    const before: BeforeLineWrite = (tx) => supplierInvoiceService.beforeLineChange(editor, { supplierInvoiceId: null, masterJobId }, values, {}, tx);
    // A copy is worked out again from the line as it is under the lock: a colleague's change since the page was loaded is
    // copied too, not what the page showed (fault 44).
    const added = !above
      ? await masterJobCostRepository.create(companyId, masterJobId, { ...values, ...withId }, before)
      : await masterJobCostRepository.createAfter(companyId, masterJobId, copy ? (line) => ({ ...copyOf(line, houses), ...withId }) : { ...values, ...withId }, above.id, before);
    if (!added) {
      // The same line sent twice at once: the other one added it.
      if (id && (await this.addedAlready(id, companyId, masterJobId))) return this.view(companyId, masterJobId);
      throw above ? copiedLineGone() : APIError.alreadyExists("A line with this id is there already");
    }
    // Deleted by somebody else while the cost was being added: the cost goes again, before its invoice is booked (fault 23).
    // Only when it is known to be gone; when that can't be read, the cost stays.
    try {
      await housesOf(masterJobId);
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) {
        await masterJobCostRepository.softDelete(added.id, companyId, masterJobId);
        throw err;
      }
    }
    await tellMasterJobCostHistory(companyId, masterJobId, [{ what: "line", before: "", after: masterJobLineText(added, jobNumbersIn(houses)) }]);
    // A master job's invoice is one row of Accounts Payable, payable once (D16).
    await supplierInvoiceService.afterLineWrite(editor, { masterJobIds: [masterJobId] }, "master_job");
    return this.view(companyId, masterJobId);
  }

  /** Whether the page's line was added the first time it was sent; one deleted since is not added again. */
  private async addedAlready(id: string, companyId: string, masterJobId: string): Promise<boolean> {
    const line = await masterJobCostRepository.addedLine(id, companyId, masterJobId);
    if (line?.deletedAt) throw APIError.alreadyExists("this line was added and then deleted meanwhile, so nothing was added");
    return !!line;
  }

  /**
   * The estimated lines of another master job, onto one that has no costs yet (Council Outlay 17, D22): what each cost
   * was estimated at, its supplier and how it is split, never a real cost, an invoice, a container or the shipments left
   * out of it. All or none.
   */
  async copyEstimates(companyId: string, masterJobId: string, fromMasterJobId: string): Promise<MasterJobCostsView> {
    [masterJobId, fromMasterJobId] = [masterJobIdOf(masterJobId), masterJobIdOf(fromMasterJobId)];
    // Both refused when they are not the company's.
    const [houses] = await Promise.all([housesOf(masterJobId), housesOf(fromMasterJobId)]);
    const lines = (await masterJobCostRepository.list(companyId, fromMasterJobId)).filter((l) => l.estAmount !== null);
    const values = await withLiveSuppliers(
      lines.map(({ category, description, vendor, supplierCustomerId, estQty, estAmount, estCurrency, splitMethod, inSplit, chargeOn }) =>
        ({ category, description, vendor, supplierCustomerId, estQty, estAmount, estCurrency, realCurrency: estCurrency, splitMethod, inSplit, chargeOn })),
    );
    for (const line of values) await assertNotKeptByTruckingFor(companyId, houses, line);
    const copied = await masterJobCostRepository.createFirst(companyId, masterJobId, values);
    if (!copied) throw APIError.failedPrecondition("The master job has costs already, so none were copied");
    return this.afterEstimates(companyId, masterJobId, copied);
  }

  /**
   * Estimated lines at once, below those there are, as a tariff's offer makes them (Council Outlay 17, M4): the freight
   * and its surcharges, all or none. Sent again after a lost answer, with the same line ids, they are not added twice.
   */
  async addEstimates(companyId: string, masterJobId: string, lines: readonly MasterJobEstimate[]): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    if (lines.length === 0) throw APIError.invalidArgument("There is no cost line to add");
    const ids = lines.map((l) => l.lineId.toLowerCase());
    if (!ids.every(isUuid) || new Set(ids).size !== ids.length) throw APIError.invalidArgument("lineId must be a UUID, another one for each line");
    if (await this.addedAlready(ids[0]!, companyId, masterJobId)) return this.view(companyId, masterJobId);
    const houses = await housesOf(masterJobId);
    const values = lines.map(({ lineId: _id, ...line }, i) => {
      const cost: Partial<NewMasterJobCostRecord> = { ...changesOf(line), id: ids[i]! };
      if (cost.estAmount == null) throw APIError.invalidArgument("Each line needs its estimated amount");
      assertLineTotals(cost, cost);
      // The real cost is expected in the currency of the estimate, as on a line typed by hand.
      return { ...cost, realCurrency: cost.estCurrency, chargeOn: chargedOnByDefault(cost.category ?? "") };
    });
    for (const id of new Set(values.map((v) => v.supplierCustomerId))) await assertSupplierCompany(id, null);
    for (const v of values) await assertNotKeptByTruckingFor(companyId, houses, { category: v.category ?? "", splitMethod: v.splitMethod ?? "wm" });
    const added = await masterJobCostRepository.createMany(companyId, masterJobId, values);
    if (!added) {
      // The same lines sent twice at once: the other request added them.
      if (await this.addedAlready(ids[0]!, companyId, masterJobId)) return this.view(companyId, masterJobId);
      throw APIError.alreadyExists("A line with this id is there already, so none were added");
    }
    return this.afterEstimates(companyId, masterJobId, added);
  }

  /** What follows estimated lines added at once: they go again when the master job was deleted meanwhile, else its history tells of them. */
  private async afterEstimates(companyId: string, masterJobId: string, lines: readonly MasterJobCostRecord[]): Promise<MasterJobCostsView> {
    try {
      await housesOf(masterJobId);
    } catch (err) {
      // Deleted by somebody else while the costs were being added; when that can't be read, the costs stay (as add).
      if (err instanceof APIError && err.code === ErrCode.NotFound) {
        for (const { id } of lines) await masterJobCostRepository.softDelete(id, companyId, masterJobId);
        throw err;
      }
    }
    await tellMasterJobCostHistory(companyId, masterJobId, lines.map((l) => ({ what: "line", before: "", after: masterJobLineText(l) })));
    return this.view(companyId, masterJobId);
  }

  /**
   * `role`: of the person who changes it (assertMayStopCharging). `again`: judged a second time, as the line came to another
   * supplier invoice while it was judged the first.
   */
  async update(companyId: string, masterJobId: string, id: string, input: MasterJobCostUpdate, actorUserId = "", role?: string, again = false): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    if (!isUuid(id)) throw APIError.notFound("Master job cost not found");
    const { excludedShipmentIds, was, ...fields } = input;
    const sent = changesOf(fields);
    const current = await masterJobCostRepository.get(id, companyId, masterJobId);
    if (!current) throw APIError.notFound("Master job cost not found");
    const changes: Partial<NewMasterJobCostRecord> = { ...sent, ...unlinkOnVendorChange(current, sent) };
    if (changes.category !== undefined && changes.chargeOn === undefined) {
      const chargeOn = chargeOnAfter(current, changes.category);
      if (chargeOn !== current.chargeOn) changes.chargeOn = chargeOn;
    }
    // Saved from a screen that showed something else than the line has now: refused, not written over a colleague's
    // change (decision 1). Before any other rule, which would judge the change against values the person never saw.
    const shown = (was ?? {}) as MasterJobLineAsRead;
    if (lineMovedOn(current, shown, { ...changes, excludedShipmentIds } as MasterJobLineAsRead)) throw APIError.aborted(LINE_CHANGED);
    await assertSupplierCompany(changes.supplierCustomerId, current.supplierCustomerId);
    assertLineTotals({ ...current, ...changes }, changes);
    const newContainer = changes.containerNumber !== undefined && changes.containerNumber !== current.containerNumber;
    const newCodeOrSplit = changes.category !== undefined || changes.splitMethod !== undefined || newContainer;
    const next = { ...current, ...changes } as MasterJobCostRecord;
    const newCharge = chargeKey(next.category, next.description) !== chargeKey(current.category, current.description);
    const asksWhoCarries = !mayStopCharging(role) && (excludedShipmentIds !== undefined || newCharge || CARRY_FIELDS.some((f) => changes[f] !== undefined));
    const houses = excludedShipmentIds !== undefined || newCodeOrSplit || asksWhoCarries ? await housesOf(masterJobId) : [];
    // Those taken out before are looked at again for another container or split method: they may be all that carry it now.
    if (excludedShipmentIds !== undefined || newContainer || changes.splitMethod !== undefined) {
      const excluded = excludedAmong(excludedShipmentIds ?? current.excludedShipmentIds, houses, changes.splitMethod ?? current.splitMethod, changes.containerNumber ?? current.containerNumber);
      if (excludedShipmentIds !== undefined) next.excludedShipmentIds = changes.excludedShipmentIds = excluded;
    }
    // A new charge code or split is checked against Trucking (a line out of the split has no shares to check). A share
    // Trucking keeps is left out of the split (splitOf) and marked so on the screen, so the line's other fields, taking a
    // shipment out and in again, and putting a line back in the split as it was taken out (fault 132), stay possible.
    if (next.category && newCodeOrSplit) await assertNotKeptByTruckingFor(companyId, houses, next);
    // An approved invoice the line is on, or comes to, is approved again - in the line's own write: a write refused as
    // changed meanwhile keeps the approval, and one that goes through never leaves the invoice approved unseen.
    const editor = await lineEditorOf(companyId, actorUserId);
    const row = await masterJobCostRepository.update(id, companyId, masterJobId, changes, judgedOn(current, shown), async (tx) => {
      await supplierInvoiceService.beforeLineChange(editor, current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], changes, {}, tx);
      if (asksWhoCarries) await assertMayStopCharging(tx, { companyId, masterJobId, id, role }, changes, houses);
    });
    if (!row) {
      const now = await masterJobCostRepository.get(id, companyId, masterJobId);
      if (!now) throw APIError.notFound("Master job cost not found");
      if (!again && onAnotherInvoice(current, now)) return this.update(companyId, masterJobId, id, input, actorUserId, role, true);
      throw APIError.aborted(LINE_CHANGED);
    }
    const names = houses.length > 0 ? jobNumbersIn(houses) : await namesLeftOut(masterJobId, current);
    await tellMasterJobCostHistory(companyId, masterJobId, [{ what: "line", before: masterJobLineText(current, names), after: masterJobLineText(row, names) }]);
    await supplierInvoiceService.afterLineWrite(editor, { masterJobIds: [masterJobId] }, "master_job");
    const view = await this.view(companyId, masterJobId);
    if (!namesItsInvoice(changes, current)) return view;
    // Said once saved, as on a job's own line: the invoice the line is on now may be on other jobs too.
    const invoiceId = view.lines.find((l) => l.id === row.id)?.supplierInvoiceId;
    if (!invoiceId) return view;
    const elsewhere = await invoiceElsewhere(companyId, invoiceId, { masterJobId });
    return { ...view, lines: view.lines.map((l) => (l.id === row.id ? { ...l, ...elsewhere } : l)) };
  }

  /** `was`: what the screen showed of the line; one a colleague changed since is not deleted unseen (decision 1, fault 5). `again`: as in update. */
  async remove(companyId: string, masterJobId: string, id: string, actorUserId = "", was: MasterJobCostWas = {}, role?: string, again = false): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    if (!isUuid(id)) throw APIError.notFound("Master job cost not found");
    const current = await masterJobCostRepository.get(id, companyId, masterJobId);
    if (!current) throw APIError.notFound("Master job cost not found");
    const shown = was as MasterJobLineAsRead;
    if (lineMovedOn(current, shown, {})) throw notDeleted(current, shown);
    const houses = mayStopCharging(role) ? [] : await housesNow(masterJobId);
    // An approval it takes back goes with the delete, and stays when the line was changed meanwhile, as in update.
    const editor = await lineEditorOf(companyId, actorUserId);
    const deleted = await masterJobCostRepository.softDelete(id, companyId, masterJobId, judgedOn(current, shown), async (tx) => {
      await supplierInvoiceService.beforeLineChange(editor, current as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], "delete", {}, tx);
      await assertMayStopCharging(tx, { companyId, masterJobId, id, role }, null, houses);
    });
    if (!deleted) {
      const now = await masterJobCostRepository.get(id, companyId, masterJobId);
      if (!now) throw APIError.notFound("Master job cost not found");
      if (!again && onAnotherInvoice(current, now)) return this.remove(companyId, masterJobId, id, actorUserId, was, role, true);
      throw notDeleted(now, shown);
    }
    const names = await namesLeftOut(masterJobId, current);
    await tellMasterJobCostHistory(companyId, masterJobId, [{ what: "line", before: masterJobLineText(current, names), after: "" }]);
    await supplierInvoiceService.afterLineWrite(editor, { masterJobIds: [masterJobId] }, "master_job");
    return this.view(companyId, masterJobId);
  }

  /**
   * Processes the split: works every line's shares out over the master job's shipments as they are
   * now and writes them into the shipments' Costs Breakdowns, replacing the previous shares
   * (splitOf); a billed shipment keeps its own. Worked out under the master job's and the shipments' locks, so the write that comes last read
   * the latest lines. Nothing else puts a cost on a shipment. Refused while a shipment carries a part of a line whose
   * container no shipment is in: it would go for a number that does not match.
   */
  async process(companyId: string, masterJobId: string): Promise<MasterJobCostsView> {
    masterJobId = masterJobIdOf(masterJobId);
    const changed = await masterJobCostRepository.replaceSplitRows(
      companyId,
      masterJobId,
      async () => {
        const houses = await housesOf(masterJobId);
        return {
          shipmentIds: houses.map((h) => h.shipmentId),
          rows: async (tx) => {
            const lines = await masterJobCostRepository.list(companyId, masterJobId, tx);
            const tooHigh = lines.find((l) => l.inSplit && (lineTooHigh(l.estAmount, l.estQty) || lineTooHigh(l.realAmount, l.realQty)));
            if (tooHigh) throw APIError.failedPrecondition(`${lineName(tooHigh)}: ${TOO_HIGH}. Correct the line first`);
            const { shares, billed } = await splitOf(companyId, masterJobId, lines, houses, tx);
            const lost = lines.filter((l) => containerLost(l, houses));
            if (lost.length > 0) {
              // One cancelled, Short-shipped or billed is no reason: the first two carry nothing whatever the number, the last keeps its part.
              const written = new Set(houses.filter((h) => mayCarry(h) && !billed.includes(h.shipmentId)).map((h) => h.shipmentId));
              const carried = new Set((await masterJobCostRepository.carriedRefs(tx, companyId, masterJobId)).filter((r) => written.has(r.shipmentId)).map((r) => r.ref));
              const stuck = lost.find((l) => carried.has(masterJobRef(masterJobId, l.id)));
              if (stuck) {
                throw APIError.failedPrecondition(
                  `${lineName(stuck)} is a cost of container ${stuck.containerNumber}, which no shipment of the master job is in, so the split was not processed. Pick its container again, tick the shipments in it on Container Details, or pick All containers`,
                );
              }
            }
            return splitRows(masterJobId, lines, shares, await paidDaysOf(companyId, lines, tx));
          },
        };
      },
      // New shares of a line whose invoice is paid are paid too (D16).
      (tx) => supplierInvoiceRepository.sharesFollowPaid(tx, companyId, { masterJobId }),
    );
    const view = await this.view(companyId, masterJobId);
    // Processed again with nothing to write: nothing to tell.
    if (!changed) return view;
    const carrying = new Set(view.shares.map((s) => s.shipmentId)).size;
    await tellMasterJobCostHistory(companyId, masterJobId, [{ what: "split", before: "", after: `Carried by ${carrying} ${carrying === 1 ? "shipment" : "shipments"}` }]);
    return view;
  }

  /**
   * Container numbers corrected on the master job, corrected on the lines that name them. Only the name changes, so an
   * approved or paid supplier invoice does not stand in the way, and an approval stays. `correctedAt` (ISO): a container
   * named after it is the one the master job has now, though the correction arrives only later.
   */
  async renameContainers(companyId: string, masterJobId: string, changeId: string, correctedAt: string, renames: readonly { from: string; to: string }[]): Promise<void> {
    masterJobId = masterJobIdOf(masterJobId);
    if (!changeId) throw APIError.invalidArgument("changeId is required");
    const at = new Date(correctedAt);
    if (Number.isNaN(at.getTime())) throw APIError.invalidArgument("correctedAt must be a time");
    const newNumbers = new Map(renames.map((r) => [lineContainer(r.from), lineContainer(r.to)] as const).filter(([from, to]) => from && to && from !== to));
    const changed = await masterJobCostRepository.renameContainers(companyId, masterJobId, changeId, at, newNumbers);
    if (!changed.length) return;
    const names = await namesLeftOut(masterJobId, { excludedShipmentIds: changed.flatMap((c) => c.before.excludedShipmentIds) });
    await tellMasterJobCostHistory(companyId, masterJobId, changed.map(({ before, after }) => ({ what: "line", before: masterJobLineText(before, names), after: masterJobLineText(after, names) })));
  }

  /**
   * A shipment that left the master job, or was deleted, carries none of its costs: only that is
   * written without processing. The statuses of a shipment whose selling rows were taken away follow
   * (n9), sent once the write is done.
   */
  async dropSharesOfLeftShipments(companyId: string, masterJobId: string): Promise<void> {
    masterJobId = masterJobIdOf(masterJobId);
    const follows: ReturnType<typeof statusesFollow>[] = [];
    await masterJobCostRepository.dropSplitRowsOutside(
      companyId,
      masterJobId,
      async () => (await housesNow(masterJobId)).map((h) => h.shipmentId),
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
