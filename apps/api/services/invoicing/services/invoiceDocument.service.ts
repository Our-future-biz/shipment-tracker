import { createHash, randomUUID } from "node:crypto";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { getAuthData } from "~encore/auth";
import { customers, fx, shipments } from "~encore/clients";
import { invoiceRepository, lockInvoiceRow, type InvoiceLineInput } from "../repositories/invoice.repository";
import { generatedInvoiceRepository } from "../repositories/generatedInvoice.repository";
import { invoiceProfileRepository } from "../repositories/invoiceProfile.repository";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { truckingLinesLock, truckingLinesRepository } from "../repositories/truckingLines.repository";
import { billingSettingsRepository } from "../repositories/billingSettings.repository";
import type { CustomerSnapshot, InvoiceLineRecord, InvoiceRecord, ShipmentSnapshot, SupplierSnapshot } from "../schemas/invoice.schema";
import { accountProblems, missingForIssue, normaliseProfile, type InvoiceProfileInput } from "../lib/invoiceProfile";
import { paymentIban } from "../lib/issuerAccount";
import {
  currencyWarning,
  customerIssueWarnings,
  customerReferenceHint,
  dutyVatWarning,
  futureDuzpWarning,
  handVatWarning,
  termsWarning,
  unprintableWarning,
  zeroLinesWarning,
} from "../lib/issueWarnings";
import { changedSince, stampOf } from "../lib/invoiceStamp";
import { collectText } from "../lib/agentCharges";
import { invoiceSeriesPrefix, jobYear } from "../lib/invoiceNumber";
import {
  addDays,
  calculateInvoice,
  creditTotals,
  defaultDuzp,
  dueDays,
  effectiveVatCode,
  hasValue,
  isIsoDate,
  type InvoiceCalc,
  type InvoiceLineCalc,
} from "../lib/invoiceCalc";
import type {
  InvoiceDocItem,
  InvoiceDocLineItem,
  InvoicePartyItem,
  InvoicePreviewItem,
  SearchInvoicesResponse,
} from "../interfaces/interfaces";
import { czDate, renderInvoicePdf, type InvoiceForPdf } from "../lib/invoicePdf";
import { loadPdfFonts, unprintable } from "../lib/pdfFonts";
import type { ChargeCount } from "../lib/shipmentStatus";
import { invoiceBucket } from "../storage/invoiceBucket";
import { BILLING_CURRENCY_UNKNOWN, startBilling } from "./billingStart.service";
import { invoiceFollowupOutboxRepository } from "../repositories/invoiceFollowupOutbox.repository";
import {
  chargeCountOf,
  deliverInvoiceFollowups,
  dropOwedShares,
  followupsOfCreditNote,
  followupsOfInvoice,
  followupsOfCancellation,
  followupsOfPartialCreditNote,
  type FollowupActor,
} from "./invoiceFollowups.service";
import {
  fullCreditLines,
  fullCreditTotalsAfter,
  partialCreditTotals,
  planPartialCredit,
  remainingLines,
  sameCreditsOwed,
  sameOwedAsAsked,
  settleTruckingCredit,
  type CreditLineCalc,
  type OpenCreditDiff,
  type RemainingLine,
} from "../lib/partialCredit";
import { creditNoteRequestRepository } from "../repositories/creditNoteRequest.repository";
import { invoiceChangeRequestRepository } from "../repositories/invoiceChangeRequest.repository";
import { receivableRepository } from "../repositories/receivable.repository";
import { creditNoteEffect, paidOf } from "../lib/receivables";
import { carryOverBeforeTelling, NOT_CHECKED } from "./receivableCarryOver";
import type { InvoiceChangeRequestRecord } from "../schemas/invoiceChangeRequest.schema";
import { db } from "../db/db";
import type { CreditNoteRequestRecord } from "../schemas/creditNoteRequest.schema";
import { userEmailOf } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { assertMaxChars } from "../../../lib/textLength";

/**
 * Issuing tax documents. Everything is computed on the server from stored data: the
 * selling rows ticked for Invoice, the ČNB rates valid on the DUZP, the customer and
 * the issuer details. The browser only chooses the customer and the DUZP.
 */

export interface IssueParams {
  /** The job's collectables on an invoice of their own, to the consignee; left out, everything else (Council Outlay 18, M1). */
  collect?: boolean;
  customerId?: string;
  duzp?: string;
  note?: string;
  idempotencyKey?: string;
  /** The total with VAT the user confirmed (the preview's gross): issuing refuses another one. */
  expectedGross?: number;
  /** The preview's stamp the user confirmed (lib/invoiceStamp): issuing refuses an invoice that differs in anything they saw. */
  expectedStamp?: string;
}

/** The largest amount an invoice can hold (its columns are numeric(14,2)). */
const AMOUNT_MAX = 999_999_999_999.99;

/** Said to whoever issues: only an admin has the page in the menu. */
const ADMIN_FILLS_IN = "an admin fills them in on the Organization page";

/** Today in Prague - the issue date of a Czech invoice. */
export function pragueToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(now);
}

const lineItem = (l: InvoiceLineCalc): InvoiceDocLineItem => ({
  description: l.description,
  qty: l.qty.toFixed(2),
  unitPrice: l.unitPrice.toFixed(2),
  unitCurrency: l.unitCurrency,
  net: l.net.toFixed(2),
  vatCode: l.vatCode,
  vatRate: l.vatRate.toFixed(2),
  sourceSellingCostId: l.sourceSellingCostId,
});

/**
 * ČNB rates valid on the DUZP and the company ROE % then. The tax amounts need the fixing
 * of that day (or the one carried over a weekend / holiday), so a DUZP in the future or
 * today before the 15:00 pull cannot be invoiced yet.
 */
async function ratesForDuzp(duzp: string, today: string) {
  const r = await fx.fxRatesOn({ date: duzp });
  const rates: Record<string, number> = { CZK: 1, ...Object.fromEntries(r.rates.map((x) => [x.currency, x.rate])) };
  let problem = "";
  if (duzp > today) problem = "DUZP is in the future — the ČNB rate for it is not known yet";
  else if (r.provisional) problem = "Today's ČNB rate is imported at 15:00 (ČNB publishes about 14:30) — issue the invoice after that";
  // a fixing that should exist for the tax date was not imported: an older one would be the wrong tax rate
  else if (r.missing) problem = "ČNB rates for the tax date have not been imported yet — run Sync now on the Exchange page";
  else if (!r.fixingDate) problem = "No ČNB rates are stored — check the Exchange page";
  // currencies ČNB no longer publishes (BGN after 2025-12-31): only a line in one is refused
  const retired = new Map(r.retired.map((x) => [x.currency, x.lastFixingDate]));
  // No fixing of the tax date itself (today's, before 15:00, too): amounts converted at another day's rate would be wrong ones.
  const rateKnown = duzp <= today && !r.provisional && !r.missing && !!r.fixingDate;
  return { rates, fixingDate: r.fixingDate, roePct: r.roePct, retired, problem, rateKnown };
}

const supplierParty = (s: SupplierSnapshot): InvoicePartyItem => ({
  companyName: s.companyName, address: s.street, city: s.city, postalCode: s.postalCode, country: s.country, ico: s.ico, dic: s.dic,
});

// The customer as the invoice addresses it: at its Billing address when it has one, else at its seat.
const customerParty = (c: CustomerSnapshot): InvoicePartyItem => {
  const b = c.billingAddress;
  return b
    ? { companyName: c.companyName, address: b.street, city: b.city, postalCode: b.postalCode, country: b.country, ico: c.ico, dic: c.dic }
    : { companyName: c.companyName, address: c.address, city: c.city, postalCode: "", country: c.country, ico: c.ico, dic: c.dic };
};

export function toDocItem(inv: InvoiceRecord, lines: InvoiceLineRecord[]): InvoiceDocItem {
  return {
    id: inv.id,
    shipmentId: inv.shipmentId,
    kind: inv.kind,
    status: inv.status,
    number: inv.number,
    correctsInvoiceId: inv.correctsInvoiceId,
    creditReason: inv.creditReason,
    customerId: inv.customerId,
    issueDate: inv.issueDate,
    duzp: inv.duzp,
    dueDate: inv.dueDate,
    currency: inv.currency,
    fxRate: inv.fxRate,
    fxWeek: inv.fxWeek,
    fxFixingDate: inv.fxFixingDate,
    roePct: inv.roePct,
    net: inv.net,
    vat: inv.vat,
    gross: inv.gross,
    netCzk: inv.netCzk,
    vatCzk: inv.vatCzk,
    grossCzk: inv.grossCzk,
    vatSummary: inv.vatSummary,
    supplier: supplierParty(inv.supplier),
    customer: customerParty(inv.customer),
    jobNumber: inv.shipment.jobNumber,
    note: inv.note,
    hasPdf: !!inv.pdfKey,
    createdAt: inv.createdAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      correctsLineId: l.correctsLineId ?? null,
      description: l.description,
      qty: l.qty,
      unitPrice: l.unitPrice,
      unitCurrency: l.unitCurrency,
      net: l.net,
      vatCode: l.vatCode,
      vatRate: l.vatRate,
      sourceSellingCostId: l.sourceSellingCostId,
    })),
  };
}

/** Everything a draft or an issued invoice is built from. */
async function loadContext(shipmentId: string, companyId: string, params: IssueParams) {
  const { shipment } = await shipments.shipmentGet({ shipmentId });
  const profileRow = await invoiceProfileRepository.getByCompany(companyId);
  const profile = profileRow ? normaliseProfile(profileRow) : null;
  const [allRows, storedSettings, alreadyInvoiced] = await Promise.all([
    sellingCostRepository.listByShipmentId(shipmentId, companyId),
    billingSettingsRepository.getByShipmentId(shipmentId, companyId),
    invoiceRepository.invoicedSellingRowIds(shipmentId, companyId),
  ]);
  // A job whose billing never started (its customer could not be read then) starts it now, in the
  // customer's default currency: an invoice is never drawn up in CZK only because of that.
  let settings = storedSettings;
  let currencyUnknown = false;
  if (!settings) {
    try {
      await startBilling(companyId, shipmentId);
      settings = await billingSettingsRepository.getByShipmentId(shipmentId, companyId);
    } catch (err) {
      log.warn(err, "the shipment's billing could not be started before the invoice", { shipmentId });
      currencyUnknown = true;
    }
  }
  // A row on an issued, not credited invoice is billed already; after a credit note it is open again.
  const collect = params.collect === true;
  const open = allRows.filter((r) => !alreadyInvoiced.has(r.id));
  const rows = open.filter((r) => (r.collect ?? false) === collect);
  const agents = new Set(rows.flatMap((r) => (r.collect && r.collectFor ? [r.collectFor] : [])));

  const problems: string[] = [];
  // Whether a problem comes from another service not answering, so trying again can cure it.
  let retryable = currencyUnknown;
  if (currencyUnknown) problems.push(BILLING_CURRENCY_UNKNOWN);
  const issueDate = pragueToday();
  const duzp = params.duzp?.trim() || defaultDuzp(shipment, issueDate);
  if (!isIsoDate(duzp)) problems.push("DUZP is not a valid date");

  const customerId = params.customerId || (collect ? shipment.consigneeId : shipment.customerId) || null;
  let customer: CustomerSnapshot | null = null;
  // What the customer may be billed in, for the preview's currency picker (not part of the invoice).
  let customerCurrencies: InvoicePreviewItem["customerCurrencies"] = null;
  // Its status in the Customer Database, for the warnings below (not part of the invoice).
  let customerStatus = "";
  if (!customerId) {
    problems.push(collect ? "Choose the consignee to invoice" : "Choose the customer to invoice");
  } else if (agents.has(customerId)) {
    problems.push("The collectables are billed to the consignee, not to the agent they are collected for: choose the consignee");
  } else {
    try {
      const { customer: c } = await customers.customerGet({ id: customerId });
      customerCurrencies = { currency: c.currency, secondaryCurrencies: c.secondaryCurrencies };
      customerStatus = c.status;
      customer = {
        customerId: c.id,
        companyName: c.companyName,
        address: c.registeredAddress,
        city: c.city,
        country: c.country,
        ico: c.ico,
        dic: c.dic,
        paymentTerms: c.paymentTerms,
      };
    } catch (err) {
      log.warn("invoice customer lookup failed", { customerId, error: err instanceof Error ? err.message : String(err) });
      // Only Customers' own answer says the customer is gone; Customers down or slow is no reason to
      // pick another customer, only to try again.
      const gone = err instanceof APIError && err.code === ErrCode.NotFound;
      problems.push(gone ? "The chosen customer was not found" : "The customer could not be read — try again");
      if (!gone) retryable = true;
    }
    // The customer's Billing address (one at most), printed instead of the seat. Not knowing it
    // blocks issuing: the invoice would go to the seat without anybody noticing.
    if (customer) {
      try {
        const { data: addresses } = await customers.addressList({ customerId });
        const billing = addresses.find((a) => a.types.includes("Billing"));
        if (billing) {
          customer.billingAddress = { label: billing.label, street: billing.street, postalCode: billing.postalCode, city: billing.city, country: billing.country };
        }
      } catch (err) {
        log.warn("invoice customer addresses lookup failed", { customerId, error: err instanceof Error ? err.message : String(err) });
        problems.push("The customer's billing address could not be read — try again");
        retryable = true;
      }
    }
  }

  if (!profile) problems.push(`The invoicing details are not filled in: ${ADMIN_FILLS_IN}`);
  else {
    const missing = missingForIssue(profile);
    if (missing.length) problems.push(`Invoicing details are missing: ${missing.join(", ")} – ${ADMIN_FILLS_IN}`);
  }

  const currency = settings?.billingCurrency || "CZK";
  // Not a block: the invoice is issued all the same, only without payment details in that currency.
  const warnings: string[] = [];
  if (profile && !profile.bankAccounts.some((a) => a.currency === currency)) {
    warnings.push(`No bank account in ${currency} on the Organization page: the invoice has no payment details or QR payment`);
  }
  // A bank account saved before its number was checked: the money may not arrive.
  const badAccount = profile ? accountProblems(profile).find((a) => a.currency === currency) : undefined;
  if (badAccount) {
    const saved = profile?.bankAccounts.find((a) => a.currency === currency);
    // Said already where the country of the account is what is not certain.
    const noQr = saved && !paymentIban(saved) && !badAccount.problem.includes("QR payment") ? "; the invoice has no QR payment then" : "";
    warnings.push(`The bank account in ${currency} printed for the payment: ${badAccount.problem}${noQr} (an admin corrects it on the Organization page)`);
  }
  const odd = [currencyWarning(currency, customerCurrencies), termsWarning(customer?.paymentTerms, profile?.defaultDueDays ?? 14)];
  warnings.push(...odd.filter((w) => w !== null));
  // The customer's DIČ and its status: warned of, never a block (user council B6).
  warnings.push(...customerIssueWarnings(customer && { dic: customer.dic, country: customer.country, status: customerStatus }));
  // No "Your ref." without a Customer Reference: said before issuing (mock council R2).
  const referenceHint = customerReferenceHint(shipment.customerReference);
  if (referenceHint) warnings.push(referenceHint);
  const picked = await ratesForDuzp(isIsoDate(duzp) ? duzp : issueDate, issueDate);
  // The ČNB rate of the tax date only matters when something is converted: a CZK invoice of CZK
  // rows needs none, so it is not held for the 15:00 import or a fixing that is missing.
  const converts = currency !== "CZK" || rows.some((r) => r.invoice && hasValue(r) && (r.currency || currency).toUpperCase() !== "CZK");
  if (picked.problem && converts) problems.push(picked.problem);
  // Nothing converted, nothing else to hold a tax date still to come.
  else if (isIsoDate(duzp)) {
    const future = futureDuzpWarning(duzp, issueDate);
    if (future) warnings.push(future);
  }
  const calc = calculateInvoice({
    rows: rows.map((r) => ({
      // the selling row's "customer" column is the line's own text (Issue invoice); else its Description is printed
      id: r.id, category: r.category, invoiceText: r.customer, description: r.collect ? collectText(r.description) : r.description, qty: r.qty, amount: r.amount, currency: r.currency, invoice: r.invoice, vatCode: r.vatCode,
    })),
    currency,
    rates: picked.rates,
    roePct: picked.roePct,
    tradeDirection: shipment.tradeDirection,
    vatPayer: profile?.vatPayer ?? true,
    customer: customer ? { country: customer.country, dic: customer.dic } : null,
  });
  for (const c of calc.missingCurrencies) {
    const last = picked.retired.get(c);
    problems.push(last
      ? `ČNB no longer publishes ${c} (last fixing ${last}) — change the currency of the ${c} selling rows`
      : `ČNB publishes no rate for ${c}`);
  }
  const amountsKnown = !calc.missingCurrencies.length && (picked.rateKnown || !converts);
  const zero = calc.zeroRows.map((z) => z.description);
  if (calc.lines.length === 0 && zero.length) {
    problems.push(`The ticked rows come to 0.00 ${currency}: there is nothing to invoice`);
  } else if (calc.lines.length === 0) {
    const others = open.some((r) => (r.collect ?? false) !== collect && r.invoice && hasValue(r));
    if (collect) problems.push("No collectable is left to invoice");
    else if (others) problems.push("Only money collected for the agent is left: issue it as an invoice of its own to the consignee");
    else problems.push(alreadyInvoiced.size ? "Every ticked selling row is invoiced already" : "Tick at least one selling row for Invoice");
  }
  // What is left is a credit owed (a Trucking price lowered after the invoice, a discount added late):
  // it is given on a credit note of the invoice, which settles it (Y1 / P1) - any line below nothing on
  // no invoice, not only Trucking's (truckingLinesRepository openCreditDiffs), so the line never comes
  // off the next invoice as well.
  else if (calc.lines.length && calc.gross <= 0) problems.push(alreadyInvoiced.size ? "The invoice total must be above zero: what is left is a credit - give it on a credit note of the invoice" : "The invoice total must be above zero");

  if ([calc.net, calc.gross, calc.netCzk, calc.grossCzk, ...calc.lines.flatMap((l) => [l.net, l.unitPrice])].some((a) => Math.abs(a) > AMOUNT_MAX)) {
    problems.push("An amount is above 999,999,999,999.99: check the quantities and prices of the selling rows");
  }

  if (collect && calc.lines.length) warnings.push("This invoice collects money for the agent, outside the job's profit: have your accountant confirm its VAT before the first one is sent");

  const rowById = new Map(rows.map((r) => [r.id, r]));
  const chosenVat = (id: string | null) => rowById.get(id ?? "")?.vatCode ?? null;
  const zeroWarning = zeroLinesWarning(calc.lines.length ? zero : [], currency);
  if (zeroWarning) warnings.push(zeroWarning);
  const vatPayer = profile?.vatPayer ?? true;
  const vatCustomer = customer ? { country: customer.country, dic: customer.dic } : null;
  const byHand = handVatWarning(calc.lines.map((l) => ({ description: l.description, chosen: chosenVat(l.sourceSellingCostId) })), {
    tradeDirection: shipment.tradeDirection,
    vatPayer,
    customer: vatCustomer,
  });
  if (byHand) warnings.push(byHand);
  // What each line's VAT rate is when none is chosen, for the picker's "Default".
  const defaultVatCode = effectiveVatCode(null, shipment.tradeDirection, vatPayer, vatCustomer);
  // Duty and VAT we pay, by the approved Import Instructions, with no line for them (mock council R3). Only a
  // warning: not knowing it is logged, never a reason to hold the invoice.
  if (calc.lines.length) {
    try {
      const { dutyPaidBy } = await shipments._internalImportInstructionsDuty({ shipmentId });
      const duty = dutyVatWarning(dutyPaidBy, calc.lines.map((l) => ({ category: rowById.get(l.sourceSellingCostId)?.category ?? "", description: l.description })));
      if (duty) warnings.push(duty);
    } catch (err) {
      log.warn("who pays the job's duty and VAT could not be read", { shipmentId, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const dueDate = addDays(issueDate, dueDays(customer?.paymentTerms, profile?.defaultDueDays ?? 14));
  // When each row the lines are built from was last changed: issuing checks them again under its lock.
  const versions = new Map(rows.map((r) => [r.id, r.updatedAt.getTime()]));
  // What the invoice names besides the job: the quote its prices come from - the quote(s) the
  // billed rows were copied from, else the one last copied into the costs, else the job's Sales
  // Number - and from where to where the cargo goes.
  const billedQuotes = [...new Set(calc.lines.map((l) => rowById.get(l.sourceSellingCostId)?.sourceQuoteNumber?.trim() ?? "").filter(Boolean))];
  const quoteNumber = billedQuotes.join(", ") || settings?.quoteRef?.trim() || shipment.salesNumber?.trim() || "";
  const routeFrom = shipment.pol?.trim() || shipment.origin?.trim() || "";
  const routeTo = shipment.pod?.trim() || shipment.destination?.trim() || "";
  const issuer = profile ? supplierSnapshot(profile, currency) : null;
  const { paymentTerms, ...addressed } = customer ?? {};
  const stamp = stampOf({
    customer: addressed,
    terms: paymentTerms,
    duzp,
    dueDate,
    issueDate,
    currency,
    rate: converts ? [calc.fxRate, picked.fixingDate, picked.roePct] : null,
    lines: calc.lines.map((l) => [l.sourceSellingCostId, l.description, l.qty, l.unitPrice, l.unitCurrency, l.net]),
    vat: [calc.lines.map((l) => [l.sourceSellingCostId, l.vatCode, l.vatRate]), calc.vat, calc.gross],
    issuer,
    job: [quoteNumber, routeFrom, routeTo],
  });
  return {
    shipment, profile, issuer, customer, customerId, customerCurrencies, customerStatus, issueDate, duzp, dueDate, calc, picked, problems, retryable, amountsKnown, warnings, versions,
    quoteNumber, routeFrom, routeTo, defaultVatCode, stamp,
  };
}

type IssueContext = Awaited<ReturnType<typeof loadContext>>;

/**
 * Refuses an invoice whose job got another tax date, or trade direction, since it was prepared: it would carry the old
 * day and its rate, and the new day would be locked by it (fault 99). Read last, right before the invoice is written. A
 * date save that asked for an open invoice before this one was there, and is written only after this read, still gets
 * through: Shipments would have to hold the job until the invoice is in.
 */
async function assertTaxDateStill(ctx: IssueContext, shipmentId: string, params: IssueParams): Promise<void> {
  const { shipment } = await shipments.shipmentGet({ shipmentId });
  const now = defaultDuzp(shipment, ctx.issueDate);
  if (!params.duzp?.trim() && now !== ctx.duzp) {
    throw APIError.failedPrecondition(`The job's tax date was changed meanwhile: it is ${czDate(now)} now, not ${czDate(ctx.duzp)}, so nothing was issued — look at the invoice again and issue it then`);
  }
  if (shipment.tradeDirection !== ctx.shipment.tradeDirection) {
    throw APIError.failedPrecondition(`The job's trade direction was changed meanwhile: it is ${shipment.tradeDirection || "blank"} now, so nothing was issued — look at the invoice again and issue it then`);
  }
}

/** The texts of the invoice with characters its font can't print; the invoice is never held for it. */
async function unprintableTexts(ctx: IssueContext): Promise<string | null> {
  const c = ctx.customer;
  const b = c?.billingAddress;
  const s = ctx.shipment;
  const texts: { where: string; of: (string | null | undefined)[] }[] = [
    { where: "the customer", of: c ? [c.companyName, ...(b ? [b.label, b.street, b.city] : [c.address, c.city])] : [] },
    { where: "the lines", of: ctx.calc.lines.map((l) => l.description) },
    { where: "the job", of: [ctx.quoteNumber, ctx.routeFrom, ctx.routeTo, s.containerNumber, s.bookingNumber, s.customerReference] },
    { where: "our invoicing details", of: ctx.issuer ? [ctx.issuer.companyName, ctx.issuer.street, ctx.issuer.city, ctx.issuer.registerEntry, ctx.issuer.footerNote, ctx.issuer.bankAccount?.bankName] : [] },
  ];
  try {
    return unprintableWarning(await Promise.all(texts.map(async (t) => ({ where: t.where, characters: await unprintable(t.of.map((x) => x ?? "")) }))));
  } catch (err) {
    log.warn("the invoice's characters could not be checked", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

function supplierSnapshot(profile: InvoiceProfileInput, currency: string): SupplierSnapshot {
  return {
    companyName: profile.companyName,
    street: profile.street,
    city: profile.city,
    postalCode: profile.postalCode,
    country: profile.country,
    ico: profile.ico,
    dic: profile.dic,
    vatPayer: profile.vatPayer,
    registerEntry: profile.registerEntry,
    email: profile.email,
    phone: profile.phone,
    web: profile.web,
    logoData: profile.logoData,
    footerNote: profile.footerNote,
    bankAccount: profile.bankAccounts.find((a) => a.currency === currency) ?? null,
  };
}

const lineRows = (lines: (InvoiceLineCalc & { correctsLineId?: string })[]): InvoiceLineInput[] =>
  lines.map((l, i) => ({
    correctsLineId: l.correctsLineId ?? null,
    seq: i + 1,
    description: l.description,
    qty: l.qty.toFixed(2),
    unitPrice: l.unitPrice.toFixed(2),
    unitCurrency: l.unitCurrency,
    net: l.net.toFixed(2),
    vatCode: l.vatCode,
    vatRate: l.vatRate.toFixed(2),
    sourceSellingCostId: l.sourceSellingCostId,
    fxRate: String(l.fxRate),
  }));

const money = (calc: Pick<InvoiceCalc, "net" | "vat" | "gross" | "netCzk" | "vatCzk" | "grossCzk">) => ({
  net: calc.net.toFixed(2),
  vat: calc.vat.toFixed(2),
  gross: calc.gross.toFixed(2),
  netCzk: calc.netCzk.toFixed(2),
  vatCzk: calc.vatCzk.toFixed(2),
  grossCzk: calc.grossCzk.toFixed(2),
});

// Who an issued document's follow-ups are sent as: the user who issued it, with their role then.
function actorOf(userId: string): FollowupActor {
  return { userId, role: getAuthData()?.role ?? "" };
}

/**
 * The document a retried request (same idempotency key) already made. The key must have been
 * used for the same kind of document on the same shipment / invoice; anything else means the
 * key was reused by mistake, and returning that other document would be wrong.
 */
async function replayed(companyId: string, key: string, matches: (r: InvoiceRecord) => boolean): Promise<InvoiceDocItem | null> {
  const existing = await invoiceRepository.getByIdempotencyKey(companyId, key);
  if (!existing) return null;
  return earlierDocument(existing, await invoiceRepository.getLines(existing.id, companyId), matches);
}

// The document made under the same idempotency key, when it is the document this request asks for.
function earlierDocument(existing: InvoiceRecord, lines: InvoiceLineRecord[], matches: (r: InvoiceRecord) => boolean): InvoiceDocItem {
  if (!matches(existing)) throw APIError.alreadyExists("This request was already used for another document — reload and try again");
  return toDocItem(existing, lines);
}

/**
 * Runs an issue once per idempotency key: a request whose key has made a document already gets that
 * document back. Two requests with one key at once (a double click): the second finds the first's
 * document under the series lock (invoiceRepository.issue answers it as `replayed`); refused before
 * that - the rows it would bill are billed already, or the unique key - it is answered the same.
 */
async function issueOnce(
  companyId: string,
  key: string | null,
  matches: (r: InvoiceRecord) => boolean,
  issue: () => Promise<InvoiceDocItem>,
): Promise<InvoiceDocItem> {
  if (key) {
    const earlier = await replayed(companyId, key, matches);
    if (earlier) return earlier;
  }
  try {
    return await issue();
  } catch (err) {
    if (key) {
      const winner = await replayed(companyId, key, matches);
      if (winner) return winner;
    }
    throw err;
  }
}

type Reader = Parameters<typeof invoiceRepository.getLines>[2];

/** What is left of an invoice to credit, line by line, and the credit notes issued against it so far. */
async function creditState(original: InvoiceRecord, companyId: string, reader?: Reader): Promise<{ credits: InvoiceRecord[]; remaining: RemainingLine[] }> {
  const credits = await invoiceRepository.creditNotesOf(original.id, companyId, reader);
  const lines = await invoiceRepository.getLines(original.id, companyId, reader);
  const against = await invoiceRepository.linesOf(credits.map((c) => c.id), companyId, reader);
  return { credits, remaining: remainingLines(lines, against) };
}

/** The header of a credit note of `original`: same job, parties and rates; dated the day it is issued (§42 ZDPH). */
function creditNoteHeader(original: InvoiceRecord, reason: string, issuedBy: string, key: string | null, totals: ReturnType<typeof creditTotals>) {
  const issueDate = pragueToday();
  return {
    companyId: original.companyId,
    shipmentId: original.shipmentId,
    kind: "credit_note" as const,
    status: "issued" as const,
    correctsInvoiceId: original.id,
    creditReason: reason,
    customerId: original.customerId,
    issueDate,
    // DUZP of a credit note = the date it is issued (§42 ZDPH)
    duzp: issueDate,
    dueDate: issueDate,
    currency: original.currency,
    fxRate: original.fxRate,
    fxWeek: original.fxWeek,
    fxFixingDate: original.fxFixingDate,
    fxSource: original.fxSource,
    roePct: original.roePct,
    ...money(totals),
    vatSummary: totals.vatSummary,
    supplier: original.supplier,
    customer: original.customer,
    shipment: original.shipment,
    note: "",
    issuedBy,
    idempotencyKey: key,
  };
}

const CREDITED_MEANWHILE = (number: string) => `Invoice ${number} was credited a moment ago — open it again and credit what is left`;
// The request waits on what was owed when it was asked (mock test S20-195): approving it again can't help - it is
// rejected, and asked again on what is owed now.
const STALE_CREDIT_REQUEST =
  "What is owed on this job changed since this was asked (a Trucking price, a line below zero, another invoice or credit note): reject the request, and ask again on what is owed now";

/**
 * Whether what is owed on the job is still what the request was asked on (mock test S20-195), read under the invoice's
 * and the shipment's locks: what the ask kept (owedWhenAsked) against the credits owed now (`owedNow`, of the rows the
 * lines credit) and the job's documents now. By what they are, not by the clock (review of system-22): a line moved in
 * the list (the one write a line on an invoice takes, made on every row below a Duplicate or an Undo), a line's text,
 * VAT code or Invoice tick changed, and a credited invoice's PDF stored late leave it so; a Trucking push committed
 * after the ask does not, though it began before the ask and its row is dated then. A request asked before what was
 * owed was kept with it is told by the clock, as it was. Exported for its database test (tests/db/truckingCredit).
 */
export async function stillAskedOn(tx: NonNullable<Reader>, request: CreditNoteRequestRecord, shipmentId: string, owedNow: ReadonlyMap<string, readonly OpenCreditDiff[]>): Promise<boolean> {
  const companyId = request.companyId;
  if (request.owedWhenAsked) return sameOwedAsAsked(request.owedWhenAsked, owedNow, await invoiceRepository.documentStatesOf(tx, companyId, shipmentId));
  const since = request.requestedAt;
  return (
    !(await truckingLinesRepository.creditsOwedChangedSince(tx, companyId, shipmentId, since)) &&
    !(await invoiceRepository.documentsChangedSince(tx, companyId, shipmentId, since))
  );
}

export interface InvoicePdfFile {
  fileName: string;
  contentBase64: string;
  sha256: string;
}

/**
 * A Prospect billed is a customer (mock council R11, S5-5): its first issued invoice makes it Active, so "The customer
 * is still a Prospect" warns on that first invoice only (a won quote does the same, salesQuote). Only a Prospect: an
 * Inactive customer stays as someone set it. After the issue's commit and outside its locks, as the won quote's is:
 * the invoice stands when the Customer Database can't be told, which is logged.
 */
async function activateProspect(companyId: string, customerId: string): Promise<void> {
  try {
    await customers.customerActivate({ id: customerId, companyId, onlyProspect: true });
  } catch (err) {
    log.warn("could not make the Prospect of an issued invoice Active", { customerId, error: err instanceof Error ? err.message : String(err) });
  }
}

/** Why a credit note's PDF is not made just now (mock council S8-3). */
export const CREDIT_EFFECT_UNREAD = "What this credit note did to its invoice could not be read just now: try the PDF again in a moment";

/**
 * A credit note's effect on the invoice it corrects, as it stood when the credit note was issued (B15): its credit notes
 * up to this one and its payments then. When it can't be read this throws (mock council S8-3): a PDF guessing "To be
 * refunded" would be stored for good, so none is stored, and the first download makes it again.
 */
async function creditEffectOf(inv: InvoiceRecord, corrected: InvoiceRecord | null, companyId: string): Promise<InvoiceForPdf["creditEffect"]> {
  if (inv.kind !== "credit_note" || !corrected) return null;
  try {
    const [credits, lines] = await Promise.all([
      invoiceRepository.creditNotesOf(corrected.id, companyId),
      receivableRepository.paymentsOf(companyId, [corrected.id]),
    ]);
    const at = inv.createdAt;
    const upToThis = credits.filter((c) => c.id === inv.id || c.createdAt.getTime() <= at.getTime());
    if (!upToThis.some((c) => c.id === inv.id)) upToThis.push(inv);
    return creditNoteEffect({ invoiceGross: corrected.gross, creditNoteGross: upToThis.map((c) => c.gross), thisGross: inv.gross, lines, at });
  } catch (err) {
    log.warn("could not read what a credit note did to its invoice; its PDF is made later", { number: inv.number, error: String(err) });
    throw APIError.unavailable(CREDIT_EFFECT_UNREAD);
  }
}

/**
 * Before a credit note of `invoiceId` is issued (mock council S8-2): an invoice paid before Accounts Receivable, whose
 * old Paid in the customer's list was never carried over, is carried over first - else its credit note read as
 * "Reduces the amount due / Invoice now 0.00" on a paid invoice, and the carried-over line came after it. Refused,
 * to try again, when the customer's list can't be asked (as the payment endpoints are, NOT_CHECKED).
 */
async function carryOverBeforeCredit(companyId: string, invoiceId: string): Promise<void> {
  const figures = await receivableRepository.figuresOne(companyId, invoiceId);
  if (!figures || figures.receivable?.carriedChecked) return;
  await carryOverBeforeTelling(companyId, invoiceId);
  const now = await receivableRepository.figuresOne(companyId, invoiceId);
  if (now && !now.receivable?.carriedChecked) throw APIError.unavailable(NOT_CHECKED);
}

async function pdfInput(inv: InvoiceRecord, lines: InvoiceLineRecord[], companyId: string): Promise<InvoiceForPdf> {
  const corrected = inv.correctsInvoiceId ? await invoiceRepository.getByIdForCompany(inv.correctsInvoiceId, companyId) : null;
  const creditEffect = await creditEffectOf(inv, corrected, companyId);
  return {
    kind: inv.kind,
    cancelled: inv.status === "cancelled",
    number: inv.number,
    issueDate: inv.issueDate,
    duzp: inv.duzp,
    dueDate: inv.dueDate,
    currency: inv.currency,
    fxRate: inv.fxRate,
    fxWeek: inv.fxWeek,
    fxFixingDate: inv.fxFixingDate,
    roePct: inv.roePct,
    net: inv.net,
    vat: inv.vat,
    gross: inv.gross,
    netCzk: inv.netCzk,
    vatCzk: inv.vatCzk,
    grossCzk: inv.grossCzk,
    vatSummary: inv.vatSummary,
    supplier: inv.supplier,
    customer: inv.customer,
    shipment: inv.shipment,
    note: inv.note,
    creditReason: inv.creditReason,
    correctsNumber: corrected?.number ?? "",
    creditEffect,
    lines: lines.map((l) => ({
      id: l.id,
      correctsLineId: l.correctsLineId ?? null,
      description: l.description, qty: l.qty, unitPrice: l.unitPrice, unitCurrency: l.unitCurrency,
      net: l.net, vatCode: l.vatCode, vatRate: l.vatRate,
    })),
  };
}

/**
 * Renders the PDF from the stored snapshot and keeps it as the official copy. When two
 * requests race, the first stored file wins and the other upload is removed.
 */
async function storePdf(inv: InvoiceRecord, lines: InvoiceLineRecord[], companyId: string): Promise<Buffer> {
  const bytes = Buffer.from(await renderInvoicePdf(await pdfInput(inv, lines, companyId), await loadPdfFonts()));
  const key = `${companyId}/${inv.number}-${randomUUID()}.pdf`;
  await invoiceBucket.upload(key, bytes, { contentType: "application/pdf" });
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (await invoiceRepository.setPdfIfMissing(inv.id, companyId, key, sha)) return bytes;

  await invoiceBucket.remove(key).catch((err) => log.warn("could not remove a duplicate invoice PDF upload", { key, error: String(err) }));
  const winner = await invoiceRepository.getByIdForCompany(inv.id, companyId);
  return invoiceBucket.download(winner!.pdfKey);
}

/**
 * Right after issuing: store the PDF, but never fail the issue because of it (it is made
 * on the first download then). Returns whether a PDF is stored.
 */
async function storePdfQuietly(inv: InvoiceRecord, lines: InvoiceLineRecord[], companyId: string): Promise<boolean> {
  try {
    await storePdf(inv, lines, companyId);
    return true;
  } catch (err) {
    log.error(err, "could not store the invoice PDF; it will be made on first download", { number: inv.number });
    return false;
  }
}

class InvoiceDocumentService {
  async preview(shipmentId: string, companyId: string, params: IssueParams): Promise<InvoicePreviewItem> {
    const ctx = await loadContext(shipmentId, companyId, params);
    const unprinted = await unprintableTexts(ctx);
    return {
      customerId: ctx.customerId,
      customer: ctx.customer ? customerParty(ctx.customer) : null,
      billingAddress: !!ctx.customer?.billingAddress,
      customerCurrencies: ctx.customerCurrencies,
      // The issuer and the account the invoice is paid to, so a wrong one is seen before issuing.
      issuer: ctx.issuer ? supplierParty(ctx.issuer) : null,
      bankAccount: ctx.issuer?.bankAccount ?? null,
      quoteNumber: ctx.quoteNumber,
      routeFrom: ctx.routeFrom,
      routeTo: ctx.routeTo,
      issueDate: ctx.issueDate,
      duzp: ctx.duzp,
      dueDate: ctx.dueDate,
      currency: ctx.calc.currency,
      fxRate: ctx.calc.fxRate,
      fxFixingDate: ctx.picked.fixingDate,
      roePct: ctx.picked.roePct,
      net: ctx.calc.net,
      vat: ctx.calc.vat,
      gross: ctx.calc.gross,
      netCzk: ctx.calc.netCzk,
      vatCzk: ctx.calc.vatCzk,
      grossCzk: ctx.calc.grossCzk,
      vatSummary: ctx.calc.vatSummary,
      amountsKnown: ctx.amountsKnown,
      lines: ctx.calc.lines.map(lineItem),
      zeroLineIds: ctx.calc.zeroRows.map((z) => z.id),
      defaultVatCode: ctx.defaultVatCode,
      problems: ctx.problems,
      retryable: ctx.retryable,
      warnings: unprinted ? [...ctx.warnings, unprinted] : ctx.warnings,
      stamp: ctx.stamp,
    };
  }

  async issue(shipmentId: string, companyId: string, userId: string, params: IssueParams): Promise<InvoiceDocItem> {
    assertMaxChars(params.note, 1000, "The note");
    const unprintedNote = await unprintable([params.note ?? ""]).catch(() => "");
    if (unprintedNote) throw APIError.invalidArgument(`The invoice can't print these characters of the note: ${unprintedNote}`);
    const key = params.idempotencyKey?.trim() || null;
    const sameRequest = (r: InvoiceRecord) => r.kind === "invoice" && r.shipmentId === shipmentId;
    return issueOnce(companyId, key, sameRequest, async () => {
      await dropOwedShares(companyId, shipmentId, actorOf(userId));
      const ctx = await loadContext(shipmentId, companyId, params);
      if (ctx.problems.length) throw APIError.failedPrecondition(ctx.problems.join("; "));
      // Anything the user saw in the preview and that is another one now, by name.
      const changed = params.expectedStamp ? changedSince(params.expectedStamp, ctx.stamp) : [];
      if (changed.length) throw APIError.failedPrecondition(`The invoice changed since you checked it (${changed.join(", ")}) — look at it again and issue it then`);
      // The user confirmed the preview's total: a line ticked, a VAT code or the currency changed since
      // (a save still on its way, another tab) makes another invoice than the one they agreed to.
      if (params.expectedGross !== undefined && Math.abs(ctx.calc.gross - params.expectedGross) >= 0.005) {
        throw APIError.failedPrecondition("The invoice changed since you checked it — look at it again and issue it then");
      }

      // The invoice number carries the job's Internal Reference, so from here on the reference is
      // final. Shipments marks it so under the shipment's write turn and gives it back as it is now:
      // an edit of the job's Freight Mode or Load Type made meanwhile renamed it before, or keeps it.
      const { jobNumber } = await shipments._internalShipmentReferenceFinal({ shipmentId });
      const shipmentSnapshot: ShipmentSnapshot = {
        jobNumber,
        jobYear: jobYear(ctx.shipment.createdAt),
        tradeDirection: ctx.shipment.tradeDirection,
        shipper: ctx.shipment.shipper,
        consignee: ctx.shipment.consignee,
        bookingNumber: ctx.shipment.bookingNumber,
        containerNumber: ctx.shipment.containerNumber,
        personalReference: ctx.shipment.personalReference,
        customerReference: ctx.shipment.customerReference ?? "",
        routeFrom: ctx.routeFrom,
        routeTo: ctx.routeTo,
        quoteNumber: ctx.quoteNumber,
      };
      const billed = ctx.calc.lines.map((l) => l.sourceSellingCostId);
      const { invoice, lines, replayed: again } = await invoiceRepository.issue(
        invoiceSeriesPrefix("INV", shipmentSnapshot.jobYear, shipmentSnapshot.jobNumber),
        {
          companyId,
          shipmentId,
          kind: "invoice",
          status: "issued",
          customerId: ctx.customer!.customerId,
          issueDate: ctx.issueDate,
          duzp: ctx.duzp,
          dueDate: ctx.dueDate,
          currency: ctx.calc.currency,
          fxRate: String(ctx.calc.fxRate),
          fxWeek: "",
          fxFixingDate: ctx.picked.fixingDate,
          fxSource: "CNB",
          roePct: String(ctx.picked.roePct),
          ...money(ctx.calc),
          vatSummary: ctx.calc.vatSummary,
          supplier: ctx.issuer!,
          customer: ctx.customer!,
          shipment: shipmentSnapshot,
          note: params.note?.trim() ?? "",
          issuedBy: userId,
          idempotencyKey: key,
        },
        lineRows(ctx.calc.lines),
        {
          // Two invoices of one job share the series lock: whatever the other one billed while
          // this one was being prepared is checked again here, so no row is billed twice.
          // The shipment's Trucking push takes the same trucking-lines lock: a push that replaced
          // the rows while this invoice was prepared is seen here, so freight is never billed from
          // rows that were just replaced (and then billed again from the new ones).
          beforeInsert: async (tx) => {
            await truckingLinesLock(tx, shipmentId);
            const taken = await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId, tx);
            if (billed.some((id) => taken.has(id))) {
              throw APIError.failedPrecondition("Some of these selling rows were invoiced a moment ago — reload and check the invoice");
            }
            // A row saved while this invoice was being prepared (its saves take the same lock) would
            // be billed with its old values and then locked with the new ones: refused, to reload.
            const sourceIds = billed.filter((id): id is string => !!id);
            const live = await truckingLinesRepository.liveSellingVersions(tx, companyId, shipmentId, sourceIds);
            if (sourceIds.some((id) => !live.has(id) || live.get(id) !== ctx.versions.get(id))) {
              throw APIError.failedPrecondition("Some of these selling rows were changed a moment ago — reload and check the invoice");
            }
            await assertTaxDateStill(ctx, shipmentId, params);
          },
          // What the invoice owes the customer's list and the shipment's statuses commits with it.
          afterInsert: async (tx, inserted) => {
            await invoiceFollowupOutboxRepository.enqueue(tx, followupsOfInvoice(inserted, actorOf(userId)));
          },
        },
      );
      // The request this one repeats issued it while this one waited for the lock.
      if (again) return earlierDocument(invoice, lines, sameRequest);
      // Sent straight away; what a service does not take now is sent again by the followups cron.
      await deliverInvoiceFollowups(invoice.id);
      if (ctx.customerStatus === "Prospect" && invoice.customerId) await activateProspect(companyId, invoice.customerId);
      const stored = await storePdfQuietly(invoice, lines, companyId);
      return { ...toDocItem(invoice, lines), hasPdf: stored };
    });
  }

  /**
   * Credit note (opravný daňový doklad, §45): reverses the whole original invoice with the
   * same rates and VAT codes, numbered CN + job year + job number + sequence.
   */
  /**
   * A credit note of the whole invoice: at once, no approval. After partial credit notes it reverses
   * what they left, so the invoice and all its credit notes come to nothing (lib/partialCredit); a
   * partial one still waiting for a manager is taken back, as nothing is left to credit in part.
   */
  async credit(invoiceId: string, companyId: string, userId: string, reason: string, idempotencyKey?: string): Promise<InvoiceDocItem> {
    assertMaxChars(reason, 500, "The reason");
    const key = idempotencyKey?.trim() || null;
    const sameRequest = (r: InvoiceRecord) => r.kind === "credit_note" && r.correctsInvoiceId === invoiceId;
    return issueOnce(companyId, key, sameRequest, async () => {
      if (!reason.trim()) throw APIError.invalidArgument("Give the reason for the credit note");

      const original = await invoiceRepository.getByIdForCompany(invoiceId, companyId);
      if (!original) throw APIError.notFound("Invoice not found");
      if (original.kind !== "invoice") throw APIError.failedPrecondition("A credit note cannot be credited");
      if (original.status === "cancelled") throw APIError.failedPrecondition(`Invoice ${original.number} was cancelled: it is no longer owed`);
      if (original.status !== "issued") throw APIError.failedPrecondition(`Invoice ${original.number} has already been credited`);
      await carryOverBeforeCredit(companyId, original.id);

      const [{ credits, remaining }, userEmail] = await Promise.all([creditState(original, companyId), userEmailOf(userId)]);
      // §42 ZDPH: a correction uses the rate of the original supply. With no partial credit before,
      // the credit note must cancel the invoice exactly, so its totals are the invoice's own, negated;
      // after partial ones, what they left of them.
      const calcLines: CreditLineCalc[] = fullCreditLines(remaining);
      const totals = credits.length ? fullCreditTotalsAfter(original, credits) : creditTotals(original);

      const { invoice, lines, replayed: again } = await invoiceRepository.issue(
        // the credit note belongs to the same job and job year as the invoice it corrects
        invoiceSeriesPrefix("CN", original.shipment.jobYear, original.shipment.jobNumber),
        creditNoteHeader(original, reason.trim(), userId, key, totals),
        lineRows(calcLines).map((l) => ({ ...l, sourceSellingCostId: l.sourceSellingCostId || null })),
        {
          // Credit notes of one job are issued one at a time (the series lock): one issued while this
          // was being worked out changed what is left.
          beforeInsert: async (tx) => {
            if ((await invoiceRepository.creditNotesOf(original.id, companyId, tx)).length !== credits.length) throw APIError.failedPrecondition(CREDITED_MEANWHILE(original.number));
          },
          afterInsert: async (tx, inserted) => {
            const ok = await invoiceRepository.markCredited(tx, original.id, companyId);
            if (!ok) throw APIError.failedPrecondition(`Invoice ${original.number} has already been credited`);
            // A Trucking set that now comes to nothing on no invoice (a consignment cancelled after the
            // invoice) could never be billed again: it goes. The status follow-up below counts without it.
            await truckingLinesLock(tx, original.shipmentId);
            await truckingLinesRepository.retireNettedSets(tx, companyId, original.shipmentId);
            await creditNoteRequestRepository.withdrawForInvoice(tx, companyId, original.id, { id: userId, name: userEmail }, `The invoice was credited in full on ${inserted.number}`);
            await invoiceChangeRequestRepository.withdrawForInvoice(tx, companyId, original.id, { id: userId, name: userEmail }, `The invoice was credited in full on ${inserted.number}`);
            await invoiceFollowupOutboxRepository.enqueue(tx, followupsOfCreditNote(inserted, original, actorOf(userId), credits.map((c) => c.number)));
          },
        },
      );
      // The request this one repeats issued it while this one waited for the lock.
      if (again) return earlierDocument(invoice, lines, sameRequest);
      // Sent straight away; what a service does not take now is sent again by the followups cron.
      await deliverInvoiceFollowups(invoice.id);
      const stored = await storePdfQuietly(invoice, lines, companyId);
      return { ...toDocItem(invoice, lines), hasPdf: stored };
    });
  }

  /**
   * Cancels an invoice on the day it was issued, a manager approving a change of it
   * (services/invoiceChangeRequest): no credit note, the invoice kept on record as it was, and its
   * lines billed again - corrected, under the next number. Under the series lock of the job's credit
   * notes, so none is issued meanwhile; refused once one was (a credit note corrects it then), or
   * once the issue day is over. In the same transaction the request is approved, a partial credit
   * note asked for the invoice is taken back, and the customer's list and the shipment's statuses
   * are told (the follow-ups).
   * `paidSeen`: what the manager saw noted as paid on it (0 when left out); refused when it is another sum now.
   */
  async cancelOnIssueDay(
    request: InvoiceChangeRequestRecord,
    approver: { userId: string; userEmail: string; comment: string; paidSeen?: number },
  ): Promise<InvoiceRecord> {
    const companyId = request.companyId;
    const today = pragueToday();
    const invoice = await db.transaction(async (tx) => {
      const original = await invoiceRepository.getInTx(tx, request.invoiceId, companyId);
      if (!original || original.kind !== "invoice") throw APIError.failedPrecondition("The invoice of this request is not there any more: reject the request");
      await invoiceRepository.lockSeries(tx, companyId, invoiceSeriesPrefix("CN", original.shipment.jobYear, original.shipment.jobNumber));
      const now = await invoiceRepository.getInTx(tx, original.id, companyId);
      if (now?.status === "cancelled") throw APIError.failedPrecondition(`Invoice ${original.number} is cancelled already`);
      if (now?.status !== "issued") throw APIError.failedPrecondition(`Invoice ${original.number} has been credited since: reject the request`);
      if (original.issueDate !== today) throw APIError.failedPrecondition(`Invoice ${original.number} was issued on ${czDate(original.issueDate)}: it can be cancelled only that day`);
      if ((await invoiceRepository.creditNotesOf(original.id, companyId, tx)).length) {
        throw APIError.failedPrecondition(`Invoice ${original.number} has been credited in part since: correct it with a credit note, and reject the request`);
      }
      if (!(await invoiceRepository.markCancelled(tx, original.id, companyId, today))) throw APIError.failedPrecondition(`Invoice ${original.number} can no longer be cancelled`);
      // A payment takes the same series lock: none is noted from here on.
      const paid = paidOf(await receivableRepository.paymentsOf(companyId, [original.id], tx));
      if (Math.abs(paid - (approver.paidSeen ?? 0)) >= 0.005) throw APIError.aborted(`The payment noted on ${original.number} changed meanwhile: look at the request again`);
      // As after a full credit note: a Trucking set that comes to nothing on no invoice goes.
      await truckingLinesLock(tx, original.shipmentId);
      await truckingLinesRepository.retireNettedSets(tx, companyId, original.shipmentId);
      if (!(await invoiceChangeRequestRepository.approve(tx, companyId, request.id, approver))) throw APIError.failedPrecondition("This request was answered a moment ago");
      await creditNoteRequestRepository.withdrawForInvoice(tx, companyId, original.id, { id: approver.userId, name: approver.userEmail }, `The invoice was cancelled on its issue day`);
      await invoiceFollowupOutboxRepository.enqueue(tx, followupsOfCancellation(original, actorOf(approver.userId)));
      return { ...original, status: "cancelled" as const };
    });
    await deliverInvoiceFollowups(invoice.id);
    return invoice;
  }

  /** What is left of an invoice to credit, line by line (the credit dialog), and its credit notes so far. */
  async creditState(invoiceId: string, companyId: string): Promise<{ original: InvoiceRecord; credits: InvoiceRecord[]; remaining: RemainingLine[] }> {
    const original = isUuid(invoiceId) ? await invoiceRepository.getByIdForCompany(invoiceId, companyId) : null;
    if (!original) throw APIError.notFound("Invoice not found");
    return { original, ...(await creditState(original, companyId)) };
  }

  /**
   * Issues the partial credit note a manager approved (services/creditNoteRequest): the lines asked,
   * checked again against what is left of the invoice now. In the same transaction the request is
   * marked approved with it, and every credited line either settles a credit the job is owed (a line
   * below nothing on no invoice) or puts a negative selling row on the shipment, so its revenue and
   * profit drop by what was credited, once. Once per request (its idempotency key).
   */
  async issuePartialCredit(request: CreditNoteRequestRecord, approver: { userId: string; userEmail: string; comment: string }): Promise<InvoiceDocItem> {
    const companyId = request.companyId;
    const key = `credit-request:${request.id}`;
    const sameRequest = (r: InvoiceRecord) => r.kind === "credit_note" && r.correctsInvoiceId === request.invoiceId;
    return issueOnce(companyId, key, sameRequest, async () => {
      const original = await invoiceRepository.getByIdForCompany(request.invoiceId, companyId);
      if (!original || original.kind !== "invoice") throw APIError.failedPrecondition("The invoice of this request is not there any more: reject the request");
      if (original.status !== "issued") throw APIError.failedPrecondition(`Invoice ${original.number} has been ${original.status === "cancelled" ? "cancelled" : "credited in full"} since: reject the request`);
      await carryOverBeforeCredit(companyId, original.id);

      const { credits, remaining } = await creditState(original, companyId);
      const plan = planPartialCredit(remaining, request.lines.map((l) => ({ lineId: l.lineId, amount: l.amount })));
      if ("problem" in plan) throw APIError.failedPrecondition(`${plan.problem}. The invoice has changed since this was asked: reject the request`);
      // Each line bills the row it settles: a credit the job is owed - first one Trucking says is owed on the
      // line's set (its "Price change after invoice" below nothing), then any other line below nothing on no
      // invoice - else the negative row it puts on the shipment (Y1 / P1).
      const creditedRows = plan.lines.flatMap((l) => (l.sourceSellingCostId ? [l.sourceSellingCostId] : []));
      const diffs = await truckingLinesRepository.openCreditDiffs(db, companyId, original.shipmentId, creditedRows);
      const settled = settleTruckingCredit(plan.lines, (rowId) => (rowId ? (diffs.get(rowId) ?? []) : []), randomUUID);
      const calcLines = settled.lines;
      const ownRowIds = new Set(settled.ownRows.map((l) => l.sourceSellingCostId));
      const totals = partialCreditTotals(calcLines, Number(original.fxRate));

      const { invoice, lines, replayed: again } = await invoiceRepository.issue(
        invoiceSeriesPrefix("CN", original.shipment.jobYear, original.shipment.jobNumber),
        creditNoteHeader(original, request.reason, approver.userId, key, totals),
        lineRows(calcLines),
        {
          beforeInsert: async (tx) => {
            // The invoice's row lock a change of it is asked under (repositories/invoiceChangeRequest): one asked a
            // moment ago is taken back below, one asked now waits and then sees this credit note (system-21 review).
            await lockInvoiceRow(tx, companyId, original.id);
            await truckingLinesLock(tx, original.shipmentId);
            // Opening the request again can't help with either refusal below: what it was asked on is gone, and its
            // next approval is refused as stale - it is rejected, and asked again (review of system-22).
            if ((await invoiceRepository.creditNotesOf(original.id, companyId, tx)).length !== credits.length) {
              throw APIError.failedPrecondition(`Invoice ${original.number} was credited a moment ago: reject the request, and ask again on what is left to credit`);
            }
            // The credits owed, read again under the shipment's lock - also when the first read found none: a
            // Trucking push (or a line below nothing entered) meanwhile changed what is owed, or made a credit
            // owed this note would leave open to come off the next invoice as well.
            const now = await truckingLinesRepository.openCreditDiffs(tx, companyId, original.shipmentId, creditedRows);
            if (!sameCreditsOwed(diffs, now)) {
              throw APIError.failedPrecondition("Trucking changed the price of this job a moment ago, or a line below zero changed: reject the request, and ask again on what is owed now");
            }
            // The two reads above are both of now: a price changed while the request waited (the approver's page
            // from before it) left them alike, and the lines asked to give what was owed then settled what is owed
            // now and put a credit of their own beside it - 20 asked when 20 was owed, 10 settled and a −10 row after
            // Trucking's 400 → 410 (mock test S20-195). What the request was asked on is gone: it is asked again. So too
            // when a document of the job came, or was credited or cancelled, since: an invoice that took the credit off,
            // another invoice's partial credit note that settled it, or an invoice whose rows below nothing are owed again
            // (review of S20-195) - none of them writes the row. This approval's own credit note is written after this.
            if (!(await stillAskedOn(tx, request, original.shipmentId, now))) throw APIError.failedPrecondition(STALE_CREDIT_REQUEST);
          },
          afterInsert: async (tx, inserted) => {
            const approved = await creditNoteRequestRepository.approve(tx, companyId, request.id, approver, { id: inserted.id, number: inserted.number });
            if (!approved) throw APIError.failedPrecondition("This request was answered a moment ago");
            // A change of the invoice asked meanwhile can't cancel it any more: a credit note corrects it now.
            await invoiceChangeRequestRepository.withdrawForInvoice(tx, companyId, original.id, { id: approver.userId, name: approver.userEmail }, `The invoice was credited in part on ${inserted.number}`);
            await sellingCostRepository.insertCreditRows(
              tx,
              companyId,
              original.shipmentId,
              inserted,
              calcLines
                .filter((line) => ownRowIds.has(line.sourceSellingCostId))
                .map((line) => {
                  const source = remaining.find((r) => r.lineId === line.correctsLineId);
                  return { id: line.sourceSellingCostId, sourceRowId: source?.sourceSellingCostId ?? null, lineText: line.description, amount: line.unitPrice, currency: line.unitCurrency, vatCode: line.vatCode };
                }),
            );
            await truckingLinesRepository.settleDiffs(tx, companyId, original.shipmentId, settled.shrink, settled.rest);
            await invoiceFollowupOutboxRepository.enqueue(tx, followupsOfPartialCreditNote(inserted, original, actorOf(approver.userId)));
          },
        },
      );
      if (again) return earlierDocument(invoice, lines, sameRequest);
      await deliverInvoiceFollowups(invoice.id);
      const stored = await storePdfQuietly(invoice, lines, companyId);
      return { ...toDocItem(invoice, lines), hasPdf: stored };
    });
  }

  /**
   * Of the shipments, those an invoice was ever issued for - a credited one too, and one the old
   * generator made: their numbers carry the job's Internal Reference, which is final from then on.
   */
  async shipmentsEverInvoiced(shipmentIds: string[], companyId: string): Promise<string[]> {
    const ids = shipmentIds.filter(isUuid);
    const [issued, generated] = await Promise.all([
      invoiceRepository.shipmentIdsWithInvoices(ids, companyId),
      generatedInvoiceRepository.shipmentIdsWithInvoices(ids, companyId),
    ]);
    return [...new Set([...issued, ...generated])];
  }

  /** Issued, not credited invoices of a job (its tax date is final while there is one). */
  async openInvoiceCount(shipmentId: string, companyId: string): Promise<number> {
    return invoiceRepository.countOpenInvoices(shipmentId, companyId);
  }

  /**
   * The job's charges: its selling lines with a value, ticked for Invoice or not, and how many of
   * them are on an issued, not credited invoice. All of them must be before it is Invoiced
   * (lib/shipmentStatus); the same count as the queue's Lines Invoiced.
   */
  async chargeCount(shipmentId: string, companyId: string): Promise<ChargeCount> {
    return isUuid(shipmentId) ? chargeCountOf(shipmentId, companyId) : { invoiced: 0, total: 0 };
  }

  /** Of the shipments, those with an issued, not credited invoice: openInvoiceCount for many at once. */
  async shipmentsWithOpenInvoices(shipmentIds: string[], companyId: string, own = false): Promise<string[]> {
    const ids = shipmentIds.filter(isUuid);
    return [...(await (own ? invoiceRepository.billedShipmentIds(ids, companyId) : invoiceRepository.openInvoiceShipmentIds(ids, companyId)))];
  }

  /**
   * The official PDF: the stored copy, or made and stored now if issuing could not store it. Of a cancelled invoice a
   * copy marked cancelled on every page, without the QR payment: the stored file stays as it was sent.
   */
  async pdf(id: string, companyId: string): Promise<InvoicePdfFile> {
    const row = await invoiceRepository.getByIdForCompany(id, companyId);
    if (!row) throw APIError.notFound("Invoice not found");
    let bytes: Buffer | null = null;
    const cancelled = row.status === "cancelled";
    if (cancelled) {
      bytes = Buffer.from(await renderInvoicePdf(await pdfInput(row, await invoiceRepository.getLines(row.id, companyId), companyId), await loadPdfFonts()));
    } else if (row.pdfKey) {
      try {
        bytes = await invoiceBucket.download(row.pdfKey);
      } catch (err) {
        log.error(err, "stored invoice PDF is missing", { number: row.number });
        throw APIError.internal(`The stored PDF of ${row.number} could not be read`);
      }
    } else {
      bytes = await storePdf(row, await invoiceRepository.getLines(row.id, companyId), companyId);
    }
    return {
      fileName: `${row.number}${cancelled ? "-CANCELLED" : ""}.pdf`,
      contentBase64: bytes.toString("base64"),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }

  /** The main search (the top bar): the tax documents these words find, newest issue date first, and how many in all. */
  async searchMain(companyId: string, search: string, limit: number): Promise<SearchInvoicesResponse> {
    const { rows, total } = await invoiceRepository.searchMain(companyId, search, limit);
    return { items: rows.map((r) => ({ ...r, gross: Number(r.gross) })), total };
  }

  async list(shipmentId: string, companyId: string): Promise<InvoiceDocItem[]> {
    const rows = await invoiceRepository.listByShipment(shipmentId, companyId);
    return Promise.all(rows.map(async (r) => toDocItem(r, await invoiceRepository.getLines(r.id, companyId))));
  }

  async get(id: string, companyId: string): Promise<InvoiceDocItem> {
    const row = await invoiceRepository.getByIdForCompany(id, companyId);
    if (!row) throw APIError.notFound("Invoice not found");
    return toDocItem(row, await invoiceRepository.getLines(row.id, companyId));
  }
}

export const invoiceDocumentService = new InvoiceDocumentService();
