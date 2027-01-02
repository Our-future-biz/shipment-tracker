import { randomUUID } from "node:crypto";
import { APIError, ErrCode } from "encore.dev/api";
import { toChargeCode } from "../../../lib/chargeCodes";
import { isUuid } from "../../../lib/uuid";
import { toDecimal } from "../lib/amounts";
import { linesForInvoice, placeForInvoice } from "../lib/masterJobInvoice";
import { carriedOff, chargedOnByDefault, lineTotalCents, mayCarry, type SplitHouse } from "../lib/masterJobSplit";
import { bookedWhere, lineAmount, sameInvoiceLines } from "../lib/supplierInvoices";
import { invoiceCostRepository } from "../repositories/invoiceCost.repository";
import { masterJobCostRepository, type Reader } from "../repositories/masterJobCost.repository";
import { supplierInvoiceRepository } from "../repositories/supplierInvoice.repository";
import type { MasterJobCostRecord, NewMasterJobCostRecord } from "../schemas/masterJobCost.schema";
import { sameCostCodes } from "../utils/truckingLines.utils";
import { assertSupplierCompany, bookedAlready, companyIdOf, readDetails, unlinkOnVendorChange } from "./invoicing.service";
import { lineEditorOf } from "./lineEditor";
import { assertLineTotals, assertMayStopCharging, assertNotKeptByTruckingFor, changesOf, excludedAmong, masterJobIdOf, splitHousesOf, splitOf } from "./masterJobCost.service";
import { masterJobLineText } from "../lib/costHistory";
import { tellMasterJobCostHistory } from "./costHistory.service";
import { supplierInvoiceService } from "./supplierInvoice.service";
import type { MasterJobInvoiceInput, MasterJobInvoiceLine, MasterJobInvoicePart, MasterJobInvoiceResult } from "../interfaces/interfaces";

// A supplier's invoice read for a whole master job (Council Outlay 17, R1 and D2). Its real cost goes onto the master
// job's own cost line of the charge, where its estimate stands. It used to be split straight onto the shipments, beside
// the shares of that estimate, so each of them carried the cost twice and the master job never saw it come. The shipments get their
// parts as of any other line: once somebody processes the split (masterJobCostService process).

const totalText = (amount: string | null, qty: string | null): string | null => {
  const cents = lineTotalCents(amount, qty);
  return cents === null ? null : (cents / 100).toFixed(2);
};

const toLine = (l: MasterJobCostRecord): MasterJobInvoiceLine => ({
  id: l.id,
  description: l.description,
  vendor: l.vendor,
  est: totalText(l.estAmount, l.estQty),
  estCurrency: l.estCurrency,
  real: totalText(l.realAmount, l.realQty),
  realCurrency: l.realCurrency,
  splitMethod: l.splitMethod,
  inSplit: l.inSplit,
  excludedShipmentIds: l.excludedShipmentIds,
  containerNumber: l.containerNumber,
});

/** A new line of the master job, before the invoice's values are on it. */
const blankLine = (companyId: string, masterJobId: string): Partial<MasterJobCostRecord> => ({
  id: randomUUID(),
  companyId,
  masterJobId,
  category: "",
  description: "",
  vendor: "",
  supplierCustomerId: null,
  estQty: null,
  estAmount: null,
  estCurrency: "CZK",
  realQty: null,
  realAmount: null,
  realCurrency: "CZK",
  invoiceNumber: "",
  received: false,
  splitMethod: "wm",
  inSplit: true,
  excludedShipmentIds: [],
  containerNumber: "",
  chargeOn: false,
  sortOrder: 0,
  supplierInvoiceId: null,
});

/** What each shipment gets of the line once the split is processed, as the split works it out beside the master job's other `lines`. */
async function partsOf(companyId: string, masterJobId: string, line: MasterJobCostRecord, lines: MasterJobCostRecord[], houses: SplitHouse[]): Promise<MasterJobInvoicePart[]> {
  const split = await splitOf(companyId, masterJobId, [...lines.filter((l) => l.id !== line.id), line], houses);
  const kept = [...split.carried, ...split.quoted].filter((c) => c.lineId === line.id);
  const keptBy = (shipmentId: string) => {
    const own = kept.filter((c) => c.shipmentId === shipmentId);
    return own.length ? (own.reduce((cents, c) => cents + carriedOff(line, c), 0) / 100).toFixed(2) : null;
  };
  const parts = houses.map(({ shipmentId, leftBehind }) => {
    const billed = split.billed.includes(shipmentId);
    const amount = billed ? keptBy(shipmentId) : (split.shares.find((s) => s.shipmentId === shipmentId && s.lineId === line.id)?.real ?? null);
    return { shipmentId, amount, billed, byTrucking: split.elsewhere.some((e) => e.lineId === line.id && e.shipmentId === shipmentId && e.by === "trucking"), ...(leftBehind ? { leftBehind } : {}) };
  });
  const carrying = parts.filter((p) => p.amount !== null).map((p) => p.shipmentId);
  const own = await invoiceCostRepository.ownRealCostsOf(companyId, carrying, sameCostCodes(line.category));
  return parts.map((p) => ({
    ...p,
    own: own.filter((r) => r.shipmentId === p.shipmentId).map((r) => ({ realAmount: lineAmount(r.realAmount, r.realQty).toFixed(2), realCurrency: r.realCurrency, invoiceNumber: r.invoiceNumber })),
  }));
}

class MasterJobInvoiceService {
  /**
   * Posts the invoice onto the master job's own cost line of the charge, or only answers what it comes to (`dryRun`).
   * The line is chosen under the master job's and the invoice number's locks (lib/masterJobInvoice), so a second post of
   * the same invoice sees the first. The amount is the whole amount: never times the quantity the line was estimated by.
   * `role`: of the person who posts it (assertMayStopCharging).
   */
  async post(companyId: string, masterJobId: string, input: MasterJobInvoiceInput, actorUserId = "", role?: string): Promise<MasterJobInvoiceResult> {
    masterJobId = masterJobIdOf(masterJobId);
    const code = toChargeCode(input.category);
    if (!code) throw APIError.invalidArgument("Pick the cost category");
    const invoiceNumber = input.invoiceNumber.trim();
    if (!invoiceNumber) throw APIError.invalidArgument("the invoice number is missing");
    const total = toDecimal(input.total, "total");
    if (!total || Number(total) <= 0) throw APIError.invalidArgument("total must be above 0");
    if (input.ontoLineId && !isUuid(input.ontoLineId)) throw APIError.invalidArgument("ontoLineId must be a line of the master job");
    const vendor = input.vendor?.trim() ?? "";
    const supplierCustomerId = companyIdOf(input.supplierCustomerId, "supplierCustomerId") ?? null;
    if (input.requireSupplier && !input.dryRun && !supplierCustomerId) {
      throw APIError.invalidArgument("Pick the supplier from the Customer Database: an invoice is booked for a supplier");
    }
    await assertSupplierCompany(supplierCustomerId, null);
    // Refuses a master job that is not the company's.
    const { houses } = await splitHousesOf(masterJobId);
    const values: Partial<NewMasterJobCostRecord> = {
      ...changesOf({ realQty: "", realAmount: total, realCurrency: input.currency, invoiceNumber, received: true, splitMethod: input.splitMethod, ...(vendor ? { vendor } : {}), ...(supplierCustomerId ? { supplierCustomerId } : {}) }),
    };
    // Of a line of one container, at least one of its own shipments stays in the split.
    // A cancelled or Short-shipped shipment gets no part whatever is ticked: one taken out of the line by hand before stays out, for when it is back.
    const behind = new Set(houses.filter((h) => !mayCarry(h)).map((h) => h.shipmentId));
    const valuesOnto = (line: MasterJobCostRecord | null) => ({
      ...values,
      excludedShipmentIds: excludedAmong([...(input.excludedShipmentIds ?? []), ...(line?.excludedShipmentIds ?? []).filter((id) => behind.has(id))], houses, input.splitMethod, line?.containerNumber),
    });
    assertLineTotals(values, values);
    const fresh = () => ({ ...valuesOnto(null), category: code, chargeOn: chargedOnByDefault(code) });

    // The same supplier's invoice of the number booked already: on this master job under the charge, or anywhere else.
    const booked = async (reader?: Reader) => {
      const found = sameInvoiceLines(await supplierInvoiceRepository.linesOfNumber(companyId, invoiceNumber, reader), { supplierCustomerId, vendor, creditNote: false }).filter(
        // A number typed ahead of its amount is the line the invoice goes onto.
        (l) => !(l.masterJobId === masterJobId && l.realAmount === null),
      );
      const here = found.filter((l) => l.masterJobId === masterJobId && toChargeCode(l.category) === code);
      return { here, elsewhere: found.filter((l) => !here.includes(l)) };
    };

    if (input.dryRun) {
      const lines = await masterJobCostRepository.list(companyId, masterJobId);
      const free = linesForInvoice(lines, code, invoiceNumber);
      const place = placeForInvoice(free, input.ontoLineId);
      const line = "line" in place ? place.line : null;
      const { here, elsewhere } = await booked();
      const as = { ...(line ?? blankLine(companyId, masterJobId)), ...(line ? valuesOnto(line) : fresh()) } as MasterJobCostRecord;
      return {
        lines: free.map(toLine),
        ontoLineId: line?.id ?? null,
        choose: !("line" in place),
        repeated: here.length > 0,
        bookedElsewhere: elsewhere.length > 0,
        parts: await partsOf(companyId, masterJobId, as, lines, houses),
        supplierInvoiceId: null,
      };
    }

    const editor = await lineEditorOf(companyId, actorUserId);
    let onto: MasterJobCostRecord | null = null;
    const written = await masterJobCostRepository.postInvoice(companyId, masterJobId, invoiceNumber, async (lines, tx) => {
      const { here, elsewhere } = await booked(tx);
      if ((here.length || elsewhere.length) && !input.allowRepeat) {
        throw bookedAlready("Invoice", invoiceNumber, elsewhere.length ? bookedWhere(elsewhere, houses.map((h) => h.shipmentId)) : "this master job under the same charge");
      }
      const place = placeForInvoice(linesForInvoice(lines, code, invoiceNumber), input.ontoLineId);
      if ("ask" in place) throw APIError.failedPrecondition("A real cost of this charge has no invoice number on the master job: say whether this invoice is that cost, or a new line");
      if ("gone" in place) throw APIError.aborted("The line chosen was changed meanwhile by someone else: choose again where the invoice goes");
      onto = place.line;
      const write = onto ? { ...valuesOnto(onto), ...unlinkOnVendorChange(onto, values) } : fresh();
      // As a line added or split another way by hand (masterJobCostService): Trucking's own cost would count beside it.
      if (!onto || onto.splitMethod !== values.splitMethod) await assertNotKeptByTruckingFor(companyId, houses, { ...(onto ?? {}), ...write } as MasterJobCostRecord, tx);
      return {
        line: onto,
        values: write,
        // Not onto a paid invoice; an approved one is approved again: the one its supplier has of the number, and the one the line is on or comes to.
        before: async (tx) => {
          if (supplierCustomerId) {
            await supplierInvoiceService.beforeLineChange(editor, { supplierInvoiceId: null, shipmentId: "" }, { invoiceNumber, vendor, supplierCustomerId }, {}, tx);
          }
          const line = onto ?? { supplierInvoiceId: null, masterJobId };
          await supplierInvoiceService.beforeLineChange(editor, line as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1], write, {}, tx);
          if (onto) await assertMayStopCharging(tx, { companyId, masterJobId, id: onto.id, role }, write, houses);
        },
      };
    });
    if (!written) throw APIError.aborted("The master job's line was changed meanwhile by someone else, so nothing was posted: look at it again and post once more");
    if (!onto) await this.assertMasterJobLives(companyId, masterJobId, written.id);
    const names = new Map(houses.map((h) => [h.shipmentId, h.jobNumber]));
    const before = onto ? masterJobLineText(onto, names) : "";
    await tellMasterJobCostHistory(companyId, masterJobId, [{ what: "line", before, after: masterJobLineText(written, names) }]);

    await supplierInvoiceService.afterLineWrite(editor, { masterJobIds: [masterJobId] }, "reading");
    const row = await masterJobCostRepository.get(written.id, companyId, masterJobId);
    const supplierInvoiceId = row?.supplierInvoiceId
      ? await supplierInvoiceService.keepReadOfMasterLine(editor, row.supplierInvoiceId, supplierCustomerId ? { id: supplierCustomerId, name: vendor } : null, readDetails(input))
      : null;
    return {
      lines: [],
      ontoLineId: written.id,
      choose: false,
      repeated: false,
      bookedElsewhere: false,
      parts: await partsOf(companyId, masterJobId, row ?? written, await masterJobCostRepository.list(companyId, masterJobId), houses),
      supplierInvoiceId,
    };
  }

  /** Deleted by somebody else while the line was being added: the new line goes again (as masterJobCostService add). */
  private async assertMasterJobLives(companyId: string, masterJobId: string, lineId: string): Promise<void> {
    try {
      await splitHousesOf(masterJobId);
    } catch (err) {
      if (!(err instanceof APIError) || err.code !== ErrCode.NotFound) return;
      await masterJobCostRepository.softDelete(lineId, companyId, masterJobId);
      throw err;
    }
  }
}

export const masterJobInvoiceService = new MasterJobInvoiceService();
