// A Co-Loading sailing's Earnings tab in words and figures (Council Outlay 13). Pure, so it
// is tested without React. The server works the figures out (api lib/coLoadingEarnings); this says them.

import type { interfaces } from "@/lib/api/client";
import { businessDayOf, formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { lapsedTickWords, TICK_WAITS_WORDS, tickWaits } from "./accruals";
import { LOAD_STATE_LABEL, loadStateOf } from "./loadState";
import { cutoffText } from "./sailings";

export type SailingEarnings = interfaces.SailingEarnings;
export type EarningsRow = interfaces.EarningsRow;
export type EarningsAmount = interfaces.EarningsAmount;
export type SailingBoxCosts = interfaces.SailingBoxCosts;
export type BoxCostKind = interfaces.BoxCostKind;
export type BoxCostChange = interfaces.BoxCostChange;

export const BOX_COST_LABEL: Record<BoxCostKind, string> = { origin: "Origin Costs", ocean: "Ocean Freight", destination: "Destination Costs" };
/** The currencies a box cost is typed in: EUR first, as most are. */
export const BOX_COST_CURRENCIES = ["EUR", "USD", "CZK", "GBP", "CHF", "CNY", "JPY"] as const;

/** An amount as one figure: the one shown as the main one - EUR, or CZK where no EUR rate is known. It decides profit or loss and the colour. */
export const lead = (a: EarningsAmount): number => a.eur ?? a.czk;

/** An amount as the tab shows it: EUR first with CZK underneath; CZK alone where no EUR rate is known. */
export function amountWords(a: EarningsAmount): { main: string; under: string | null } {
  if (a.eur === null) return { main: fmtMoney(a.czk, "CZK", true), under: null };
  return { main: fmtMoney(a.eur, "EUR", true), under: fmtMoney(a.czk, "CZK", true) };
}

const shipments = (n: number) => `${n} ${n === 1 ? "shipment" : "shipments"}`;
const has = (n: number) => (n === 1 ? "has" : "have");

/** Whether the shipment is in the box: only these share its costs and count in the totals (owner's decision, 31 Dec 2026). */
const inBox = (r: Pick<EarningsRow, "counted" | "leftBehind">): boolean => r.counted && !r.leftBehind;

/** One thing to know about the figures: `wrong` when it makes a total wrong, else a note on how something was counted. */
export interface EarningsCheck {
  text: string;
  wrong: boolean;
}

/**
 * What the reader must know about the figures, the gravest first, in two kinds (Council Review 7,
 * K17): what makes a total wrong until it is fixed, and how something was counted.
 */
export function earningsChecks(e: SailingEarnings): EarningsCheck[] {
  const wrong = (text: string): EarningsCheck => ({ text, wrong: true });
  const note = (text: string): EarningsCheck => ({ text, wrong: false });
  if (!e.moneyKnown) return [wrong("The shipments' selling and costs could not be read just now, so no earnings are shown. Try again in a moment.")];
  const { notes } = e;
  const out: EarningsCheck[] = [];
  const unread = e.rows.filter((r) => inBox(r) && !r.moneyKnown).length;
  if (unread > 0) out.push(wrong(`The money of ${shipments(unread)} could not be read: the totals are incomplete.`));
  if (notes.missingCurrencies.length > 0)
    out.push(wrong(`No exchange rate for ${notes.missingCurrencies.join(", ")}: amounts in ${notes.missingCurrencies.length === 1 ? "that currency" : "those currencies"} are left out, so the totals are incomplete.`));
  if (notes.noSelling > 0) out.push(wrong(`${shipments(notes.noSelling)} ${has(notes.noSelling)} no selling lines yet: the revenue is not complete.`));
  if (notes.unticked > 0) out.push(note(`${shipments(notes.unticked)} ${has(notes.unticked)} selling lines not ticked "Invoice": those lines are not counted.`));
  if ((notes.credited ?? 0) > 0) out.push(note(`${shipments(notes.credited!)} ${has(notes.credited!)} selling lines whose invoice was credited: those lines are not counted until they are invoiced again.`));
  const behind = e.rows.filter((r) => r.leftBehind);
  if (behind.length > 0) {
    const [is, it] = behind.length === 1 ? ["is", "it carries"] : ["are", "they carry"];
    out.push(note(`${behind.map((r) => r.jobNumber || "A shipment").join(", ")} ${is} Short-shipped: not in the box, so ${it} no share of its costs, and what ${behind.length === 1 ? "it sells and costs" : "they sell and cost"} is not in the revenue or the profit.`));
  }
  if (notes.ownBox > 0)
    out.push(note(`${shipments(notes.ownBox)} ${has(notes.ownBox)} freight, fuel or terminal handling as buying costs of ${notes.ownBox === 1 ? "its" : "their"} own. They are not counted here: the box costs cover them.`));
  // Selling that passes a Master Job's extra on counts by what it earns over the extra's cost (Owl Council 2, F2; Test
  // Council S2-02). Read with a guard (S2-17): a web deployed a moment before its API gets no such total, and says nothing.
  const passedOn = e.totals.passedOn;
  if (passedOn && passedOn.czk !== 0) {
    const cost = e.totals.passedOnCost;
    out.push(
      note(
        `Selling of ${amountWords(passedOn).main} passes a Master Job's extras on to the shipments: demurrage, detention, storage and the like, which the box costs do not include. It counts in the revenue only by what it earns over ${cost ? `their cost of ${amountWords(cost).main}` : "their cost"}.`,
      ),
    );
  }
  // The box costs are estimates typed here; what is invoiced for this box says how far they hold (F1; Test Council S2-03).
  const meets = estimateMeetsBooked(e);
  if (meets) out.push(meets.far ? wrong(meets.text) : note(meets.text));
  // Costs nobody typed for this sailing: the service's defaults, written when the sailing was made (F9), each by itself (S2-05).
  const unconfirmed = unconfirmedWords(e);
  if (unconfirmed) out.push(note(unconfirmed));
  if (notes.odd > 0) out.push(wrong(`${shipments(notes.odd)} ${notes.odd === 1 ? "is" : "are"} not what this box is for. Take ${notes.odd === 1 ? "it" : "them"} off the sailing: ${notes.odd === 1 ? "it takes" : "they take"} a share of the box costs meanwhile.`));
  if (notes.cargoImplausible > 0) out.push(wrong(`${shipments(notes.cargoImplausible)} ${has(notes.cargoImplausible)} cargo figures that cannot be right, so the shares of the box costs are not to be trusted until they are corrected.`));
  if (notes.cargoGap > 0) out.push(wrong(`${shipments(notes.cargoGap)} ${has(notes.cargoGap)} a weight or a volume missing: ${notes.cargoGap === 1 ? "its share" : "their shares"} of the box costs may be too low, and the others' too high.`));
  if (notes.handRoad > 0) out.push(note(`${shipments(notes.handRoad)} ${has(notes.handRoad)} road freight typed by hand. If it is the trunk haul to the hub, it belongs under Origin Costs of the box: check it is not counted twice.`));
  if (notes.inMasterJob > 0) out.push(note(`${shipments(notes.inMasterJob)} ${notes.inMasterJob === 1 ? "is" : "are"} in a master job as well. Costs shared from a master job are not counted here.`));
  if (notes.unrecognised > 0) out.push(note(`${shipments(notes.unrecognised)} ${has(notes.unrecognised)} buying lines with no charge code the app knows: they are counted as other shipment costs.`));
  // Everything about the box costs moves the profit.
  out.push(...boxWarnings(e).map(wrong));
  return out;
}

/** The same as sentences, in their order. */
export const earningsWarnings = (e: SailingEarnings): string[] => earningsChecks(e).map((c) => c.text);

/** The one line over the folded list: what there is to fix and what there is to read. */
export function checksSummary(checks: readonly EarningsCheck[]): string | null {
  const wrong = checks.filter((c) => c.wrong).length;
  const notes = checks.length - wrong;
  const parts = [wrong > 0 ? `${wrong} ${wrong === 1 ? "thing" : "things"} to fix before trusting these figures` : null, notes > 0 ? `${notes} ${notes === 1 ? "note" : "notes"} on how they were counted` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

const containerOf = (e: SailingEarnings, containerNo: number) => (e.boxCosts.containers.length > 1 ? ` of container ${containerNo}` : "");

/** Whether the profit is provisional: a box cost is set and its rate may still move. Shown as a mark, not a warning. */
export const profitProvisional = (e: SailingEarnings): boolean =>
  e.boxCosts.set && e.boxCosts.rateProvisional && e.boxCosts.containers.some((c) => c.lines.some((l) => l.amount !== null && l.currency !== "CZK"));

/** The box costs not set yet, by name: "Ocean Freight of container 2, Destination Costs of container 2". */
const notSetNames = (e: SailingEarnings): string => e.boxCosts.notSet.map((n) => `${BOX_COST_LABEL[n.kind]}${containerOf(e, n.containerNo)}`).join(", ");

/** What is off about the box costs, in words. */
function boxWarnings(e: SailingEarnings): string[] {
  const box = e.boxCosts;
  if (!box.set) return [];
  const out: string[] = [];
  // The rates service not answering is another matter than a currency with no rate: it goes by itself.
  if (box.missingCurrencies.length > 0 && box.ratesNotRead)
    out.push(`The exchange rates could not be read just now, so the box costs in ${box.missingCurrencies.join(", ")} are left out and the profit is too high. Try again in a moment.`);
  else if (box.missingCurrencies.length > 0)
    out.push(`No exchange rate for the box costs in ${box.missingCurrencies.join(", ")}: those amounts are left out, so the profit is too high.`);
  if (box.notSet.length > 0)
    out.push(`Not set yet: ${notSetNames(e)}. The profit does not carry ${box.notSet.length === 1 ? "it" : "them"}.`);
  // With nothing loaded there is nobody to share them yet: no fault, the profit's tile says it (CO31-2020).
  if (e.boxUnshared && e.totals.shipments > 0) out.push("No shipment has a weight or a volume, so the box costs cannot be shared: the total carries them, no shipment does.");
  else if (e.notes.noShare > 0) out.push(`${shipments(e.notes.noShare)} ${has(e.notes.noShare)} no weight and no volume, so ${e.notes.noShare === 1 ? "it carries" : "they carry"} no share of the box costs.`);
  if (box.ignoredContainers.length > 0)
    out.push(`Costs are kept for container ${box.ignoredContainers.join(", ")}, which the sailing no longer has. They are not counted.`);
  return out;
}

// As the table shows a W/M: up to two decimals, so the sentence and the table say the same figure.
const wm = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The break-even in a sentence, or null while there is none to show. */
export function breakEvenWords(e: SailingEarnings): string | null {
  const b = e.breakEven;
  // The server works none out from box costs with amounts left out: it would read too low.
  if (!b && e.boxCosts.set && e.boxCosts.missingCurrencies.length > 0)
    return e.boxCosts.ratesNotRead ? "No break-even until the exchange rates can be read." : "No break-even until every box cost has an exchange rate.";
  // Nor from costs not all set (CO31-2130): the box would read as paid for by those typed so far.
  if (!b && e.boxCosts.set && e.boxCosts.notSet.length > 0) return `Box costs not complete: no break-even, unused space or rate for the rest until every one is set. Not set yet: ${notSetNames(e)}.`;
  if (!b) return null;
  if (b.wm === null) return `No break-even: the ${b.loadedWm === 1 ? "loaded W/M earns" : `${wm(b.loadedWm)} W/M loaded earn`} nothing before the box costs.`;
  // What is loaded, with the one decimal the break-even has (CO31-2131).
  const loaded = b.loadedWm.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (b.reached) return `Break-even at ${wm(b.wm)} W/M: reached, ${loaded} W/M are loaded.`;
  const short = `Break-even at ${wm(b.wm)} W/M: not reached, ${loaded} W/M are loaded.`;
  // More than the box is planned to take, with the same mix of cargo: no load at this earning pays for it.
  if (b.boxPct !== null && b.boxPct > 100) return `${short} That is ${b.boxPct}% of the box: more than it takes, so it cannot break even at today's earning per W/M.`;
  return `${short} ${wm(Math.max(0.1, Math.round((b.wm - b.loadedWm) * 10) / 10))} W/M more at today's average earning would cover the box.`;
}

/** The loaded shipments still to price before a break-even is worked out (K11): their job numbers, to open and fix. */
export const unpricedShipments = (e: SailingEarnings): { shipmentId: string; jobNumber: string }[] =>
  e.breakEvenWaitsFor > 0 ? e.rows.filter((r) => inBox(r) && (r.noSelling || !r.moneyKnown)).map((r) => ({ shipmentId: r.shipmentId, jobNumber: r.jobNumber })) : [];

/** The loaded shipments with an amount in a currency with no exchange rate, which break-even waits for too (CO31-2120): priced, but not all valued. */
export const unvaluedShipments = (e: SailingEarnings): { shipmentId: string; jobNumber: string }[] =>
  e.breakEvenWaitsFor > 0 ? e.rows.filter((r) => inBox(r) && r.moneyKnown && !r.noSelling && r.missingCurrencies.length > 0).map((r) => ({ shipmentId: r.shipmentId, jobNumber: r.jobNumber })) : [];

/** The unsold space in a sentence, or null while it is not known. */
export function unsoldWords(e: SailingEarnings): string | null {
  const u = e.unsold;
  if (!u) return null;
  if (e.totals.shipments === 0) return `Unused space: the whole box, ${amountWords(u.cost).main} of box costs. Nothing is loaded, so no shipment carries them yet.`;
  if (u.pct <= 0) return "No unused space: the box is full.";
  return `Unused space: ${u.pct}% of the box against its planning limit, which is ${amountWords(u.cost).main} of the box costs. It is already inside the profit: the loaded shipments carry it.`;
}

/** A sailing's earnings as its profit at a glance (the server gives the same for the list of sailings). */
export const sailingProfitOf = (sailingId: string, e: SailingEarnings): interfaces.SailingProfit => ({
  sailingId,
  moneyKnown: e.moneyKnown,
  boxCostsSet: e.boxCosts.set,
  profit: e.moneyKnown ? e.totals.profit : null,
  marginPct: e.moneyKnown ? e.totals.marginPct : null,
  complete: e.complete,
  boxCostsComplete: e.boxCosts.notSet.length === 0 && e.boxCosts.ignoredContainers.length === 0,
  revenueComplete: e.notes.noSelling === 0,
  provisional: profitProvisional(e),
  ...(e.totals.shipments === 0 ? { nothingLoaded: true } : {}),
  ...(e.belowFloor ? { belowFloor: e.belowFloor } : {}),
});

/** What makes a profit less than final, the gravest first, in a few words each; empty for a firm profit. */
export function profitRemarks(p: Pick<interfaces.SailingProfit, "complete" | "boxCostsComplete" | "revenueComplete" | "provisional">): string[] {
  const out: string[] = [];
  if (!p.complete) out.push("incomplete");
  if (!p.boxCostsComplete) out.push("box costs not complete");
  if (!p.revenueComplete) out.push("revenue not complete");
  if (p.provisional) out.push("provisional");
  return out;
}

/** The mark beside a sailing's profit for its shipments below the service's minimum per W/M (Council Outlay 19, F6): "2 below minimum"; null for none. */
export const belowFloorMark = (p: Pick<interfaces.SailingProfit, "belowFloor"> | null | undefined): string | null => (p?.belowFloor ? `${p.belowFloor} below minimum` : null);
export const BELOW_FLOOR_TITLE = "Shipments that earn less per W/M before the box than the service's minimum. The sailing's Earnings tab names them.";

/**
 * The profit with the box costs at their invoices, beside the estimate's (Council Outlay 19, F4): the figure, how many of the
 * costs are invoiced, and whether it is the result. Null while none is, or nothing is loaded.
 */
export function invoicedProfit(e: SailingEarnings): { main: string; note: string; loss: boolean; final: boolean } | null {
  const at = e.atInvoiced;
  if (!at || e.totals.shipments === 0) return null;
  const costs = at.allIn ? (at.costs === 1 ? "the cost is invoiced" : `all ${at.costs} costs invoiced`) : `${at.invoiced} of ${at.costs} costs invoiced${at.invoiced < at.costs ? ", the rest at the estimate" : ", a cost is not set"}`;
  if (!at.profit) return { main: "Not known", note: `${costs} · an amount has no exchange rate`, loss: false, final: false };
  return { main: amountWords(at.profit).main, note: [costs, at.marginPct === null ? "" : `margin ${marginWords(at.marginPct)}`].filter(Boolean).join(" · "), loss: lead(at.profit) < 0, final: at.allIn };
}

/** A sailing's profit for its header and the list of sailings: the figure, a remark and a tone. */
export function profitGlance(p: interfaces.SailingProfit | null | undefined): { main: string; note: string | null; tone: "red" | "amber" | "slate" | null } {
  // No answer for the sailing: the read failed. Never a dash, which would read as "nothing to show".
  if (!p) return { main: "Could not be read", note: null, tone: "amber" };
  if (!p.moneyKnown) return { main: "Not known", note: "the shipments' money could not be read", tone: "amber" };
  if (!p.boxCostsSet || !p.profit) return { main: "No box costs yet", note: null, tone: "slate" };
  // Nothing loaded: what would read as a loss is only the box costs, which no shipment carries yet (CO31-2020).
  if (p.nothingLoaded) {
    const costs = { czk: -p.profit.czk, eur: p.profit.eur === null ? null : -p.profit.eur };
    return { main: "Nothing loaded", note: [`box costs ${amountWords(costs).main}`, ...profitRemarks(p)].join(" · "), tone: "slate" };
  }
  const notes = [p.marginPct === null ? null : marginWords(p.marginPct), ...profitRemarks(p)].filter(Boolean);
  return { main: amountWords(p.profit).main, note: notes.join(" · ") || null, tone: lead(p.profit) < 0 ? "red" : null };
}

/** A box cost as typed: "2,100.00 USD", or "Not set". */
export const boxCostWords = (amount: number | null, currency: string): string => (amount === null ? "Not set" : fmtMoney(amount, currency, true));

/** The margin for its tile: "24.8%", or a dash without revenue or box costs. */
export const marginWords = (pct: number | null): string => (pct === null ? "—" : `${pct.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

/** The day's rate the box costs are valued at, in words; null when nothing needed a rate. */
export function boxRateWords(box: SailingBoxCosts, formatDate: (d: string) => string, closed = false): string | null {
  if (!box.set) return null;
  if (!box.rateDate) return "The exchange rates could not be read: only amounts in CZK are valued.";
  const rates = `the ČNB rates of ${formatDate(box.rateDate)}${box.eurRate ? ` (1 EUR = ${box.eurRate.toLocaleString("en-US", { maximumFractionDigits: 3 })} CZK)` : ""}`;
  if (!box.departureDate) return `Provisional: valued at ${rates}, the latest ones, because the sailing has no departure date yet. ${closed ? "The service is closed: reopen it to set the date in Edit sailing." : "Set it in Edit sailing to fix the rate."}`;
  if (box.rateProvisional) return `Provisional: valued at ${rates}, the latest ones, until the rates of the departure date, ${formatDate(box.departureDate)}, are out.`;
  return `Valued at ${rates}: the rates of the departure date, ${formatDate(box.departureDate)}.`;
}

const SAILING_FACT_LABEL: Partial<Record<BoxCostChange["kind"], string>> = { vessel: "Vessel", voyage: "Voyage", pol: "Port of Loading", pod: "Port of Discharge", hub: "HUB", container_type: "Container type" };

/** One kept change in words: "Ocean Freight of container 2: 2,100.00 USD → 2,250.00 USD". */
export function changeWords(c: BoxCostChange, severalContainers: boolean, formatDate: (d: string) => string = (d) => d): string {
  // A change of the sailing itself that moves the box costs.
  if (c.kind === "containers") return `Number of containers: ${c.oldAmount ?? "—"} → ${c.newAmount ?? "—"}`;
  if (c.kind === "departure") return `Departure date: ${c.oldNote ? formatDate(c.oldNote) : "none"} → ${c.newNote ? formatDate(c.newNote) : "none"}`;
  if (c.kind === "costs_checked") return `Box costs checked for the departure date ${c.newNote ? formatDate(c.newNote) : "none"} and left as they are`;
  // With the hour behind the day where there is one: "2026-12-20 14:00".
  const cutoff = (note: string) => cutoffText(note.slice(0, 10), note.slice(11), formatDate) || "none";
  if (c.kind === "cutoff" || c.kind === "docs_cutoff") return `${c.kind === "cutoff" ? "Cut-off" : "Documents cut-off"}: ${cutoff(c.oldNote)} → ${cutoff(c.newNote)}`;
  // What the sailing's own history keeps in the same record (Council Outlay 14, C3 and C5).
  if (c.kind === "stage") return `Stage: ${c.oldNote || "none"} → ${c.newNote || "none"}`;
  if (c.kind === "note") return c.newNote ? (c.oldNote ? "Hand-over note changed" : "Hand-over note written") : "Hand-over note cleared";
  if (c.kind === "master_job") return `Master Job: ${c.oldNote || "none"} → ${c.newNote || "none"}`;
  // A handling agent's booking in the portal, and where the rest of a part load went: the server keeps the whole sentence, without money.
  if (c.kind === "agent_booking" || c.kind === "rest") return c.newNote;
  if (c.kind === "screening") return `Sanctions screening as the box left: ${c.reason ?? ""}`;
  if (c.kind === "cancelled") return `Sailing cancelled: ${c.newNote}`;
  if (c.kind === "check") return c.newNote ? `Ticked: ${c.newNote}` : `Unticked: ${c.oldNote}`;
  // A manager's "All invoices are in" of a box cost (Review 2 money M2): the cost and its invoices are in the notes.
  if (c.kind === "invoices_in") return c.newNote ? `"All invoices are in" ticked${c.oldNote ? " again" : ""} - ${c.newNote}` : `"All invoices are in" taken back - ${c.oldNote}`;
  // Shipments marked in the box (Owl Council 2, L1): how many in the amount, the mark in the note.
  if (c.kind === "load_state") return `${c.newAmount === 1 ? "1 shipment" : `${c.newAmount ?? 0} shipments`} marked ${LOAD_STATE_LABEL[loadStateOf({ loadState: c.newNote })]}`;
  // The sailing's own facts (Edit sailing): old and new words.
  const fact = SAILING_FACT_LABEL[c.kind];
  if (fact) return `${fact}: ${c.oldNote || "none"} → ${c.newNote || "none"}`;
  const cost: string | undefined = BOX_COST_LABEL[c.kind as BoxCostKind];
  // A kind this page does not know yet, from a newer API: its own words, never a cost without a name.
  if (!cost) return c.newNote || "A change of the sailing";
  const what = `${cost}${severalContainers ? ` of container ${c.containerNo}` : ""}`;
  const parts: string[] = [];
  const amountChanged = c.oldAmount !== c.newAmount || (c.newAmount !== null && c.oldCurrency !== c.newCurrency);
  if (amountChanged) parts.push(`${boxCostWords(c.oldAmount, c.oldCurrency)} → ${boxCostWords(c.newAmount, c.newCurrency)}`);
  if (c.oldNote !== c.newNote) parts.push(c.newNote ? `note "${c.newNote}"` : "note removed");
  // Old and new the same: a service's default confirmed as it was ("Confirm as they are", Test Council S2-05).
  const why = c.reason ? ` - after departure: ${c.reason}` : "";
  return `${what}: ${parts.join(", ") || `${boxCostWords(c.newAmount, c.newCurrency)} confirmed as it was`}${why}`;
}

/** Of the record, what is about the box costs themselves: the record keeps the sailing's own changes too (its stage, its dates), which its history says. */
export const boxCostChangesOnly = (changes: readonly BoxCostChange[]): BoxCostChange[] => changes.filter((c) => c.containerNo > 0 || c.kind === "invoices_in" || c.kind === "costs_checked");

/** A mark on a shipment's row: a few words, with the whole sentence to hover. */
export interface EarningsNote {
  text: string;
  tone: "amber" | "red" | "slate";
  title: string;
}

/** The marks on a shipment's row: short, so the table stays narrow; each with its sentence in full. */
export function earningsNotes(row: EarningsRow): EarningsNote[] {
  const notes: EarningsNote[] = [];
  const add = (text: string, tone: EarningsNote["tone"], title: string) => notes.push({ text, tone, title });
  if (!row.counted) add("Cancelled", "slate", "Cancelled: listed, not counted in the totals, and it carries no share of the box costs.");
  if (row.leftBehind) add("Short-shipped", "slate", "Short-shipped: it was not in the box, so listed, not counted in the totals, and it carries no share of the box costs.");
  if (!row.moneyKnown) {
    add("Money not known", "red", "Its selling and costs could not be read just now.");
    return notes;
  }
  if (inBox(row) && row.noSelling) add("No selling lines", "amber", "No selling lines yet: it carries its share of the box costs with no revenue against it.");
  if (row.untickedLines > 0) add(`${row.untickedLines} ${row.untickedLines === 1 ? "line" : "lines"} not ticked`, "amber", `${row.untickedLines} selling ${row.untickedLines === 1 ? "line is" : "lines are"} not ticked "Invoice": not counted as revenue.`);
  const credited = row.creditedLines ?? 0;
  if (credited > 0) add(`${credited} ${credited === 1 ? "line" : "lines"} credited`, "amber", `The invoice of ${credited} selling ${credited === 1 ? "line" : "lines"} was credited: not counted as revenue until invoiced again.`);
  if (row.missingCurrencies.length > 0) add(`No rate: ${row.missingCurrencies.join(", ")}`, "red", "Amounts in a currency with no exchange rate are left out.");
  if (row.odd) add(row.odd, "amber", `${row.odd}: not what this box is for. Take it off the sailing.`);
  if (row.noShare) add("No W/M", "amber", "No weight and no volume: it carries no share of the box costs.");
  if (row.cargoImplausible) add("Check cargo figures", "red", "Its cargo figures cannot be right, so its share of the box costs is not to be trusted.");
  else if (row.cargoGap) add(`${row.cargoGap === "weight" ? "Weight" : "Volume"} missing`, "amber", `Its ${row.cargoGap} is missing: its share of the box costs may be too low.`);
  if (row.handRoadLines > 0) add("Road freight by hand", "slate", "Road freight typed by hand: if it is the trunk haul to the hub, it belongs under Origin Costs of the box.");
  // Below the service's minimum earning per W/M (Council Outlay 14, B4): a mark, nothing is refused.
  if (row.belowFloor) add("Below the minimum", "amber", "It earns less per W/M before the box than the minimum set for this service.");
  // Not while an amount of it could not be valued: a loss is not known then (CO31-2120). "No rate" says so.
  const valued = row.missingCurrencies.length === 0;
  if (inBox(row) && valued && lead(row.beforeBox) < 0) add("Sells below cost", "red", "Its own costs are more than it sells for, before any box costs.");
  else if (valued && row.profit && lead(row.profit) < 0) add("Loss after box share", "red", "It earns less than its share of the box costs.");
  if (row.ownBox.czk !== 0) add(`Own freight ${amountWords(row.ownBox).main}`, "amber", "Freight, fuel or terminal handling as its own buying cost: not counted here, the box costs cover it.");
  if (row.inMasterJob) add("Master job", "slate", "In a master job as well: costs shared from the master job are not counted here.");
  if (row.unrecognisedLines > 0) add(`${row.unrecognisedLines} ${row.unrecognisedLines === 1 ? "line" : "lines"}, no code`, "slate", "Buying lines with no charge code the app knows: counted as other costs.");
  return notes;
}

/** The hint under "Invoiced so far": how much of the revenue is on invoices. */
export function invoicedHint(e: SailingEarnings): string {
  const { selling, invoiced } = e.totals;
  if (selling.czk <= 0) return "nothing to invoice yet";
  // "All" only when all of it is: 99.6% is not all of the revenue.
  if (invoiced.czk >= selling.czk) return "fully invoiced";
  return `${Math.min(99, Math.floor((invoiced.czk / selling.czk) * 100))}% invoiced`;
}

/**
 * Whether a row can be set against the service's minimum earning per W/M, as the server judges it
 * (api lib/coLoadingServiceMoney): counted, its money read with nothing left out for want of a rate,
 * in the box, selling lines to judge, an EUR value and a W/M. Any other row gets no mark either way.
 */
export const floorJudged = (r: Pick<EarningsRow, "counted" | "leftBehind" | "moneyKnown" | "noSelling" | "missingCurrencies" | "freightTons" | "beforeBox">): boolean =>
  inBox(r) && r.moneyKnown && !r.noSelling && r.missingCurrencies.length === 0 && r.freightTons > 0 && r.beforeBox.eur !== null;

/**
 * The Earnings tab's line about the service's minimum earning per W/M (Council Outlay 14, B4); ""
 * while the service has none, while the money is not known, or with no shipment counted. "Every
 * shipment earns at least" only when every counted one was judged; else how many could not be.
 */
export function floorWords(e: Pick<SailingEarnings, "minEarningPerWm" | "belowFloor" | "moneyKnown" | "rows">): string {
  if (e.minEarningPerWm == null || !e.moneyKnown) return "";
  const counted = e.rows.filter(inBox);
  if (counted.length === 0) return "";
  const min = `${fmtMoney(e.minEarningPerWm, "EUR", true)} per W/M`;
  const below = e.belowFloor ?? 0;
  const unjudged = counted.filter((r) => !floorJudged(r)).length;
  const lead =
    below > 0
      ? `${shipments(below)} ${below === 1 ? "earns" : "earn"} less than the service's minimum of ${min} before the box.`
      : unjudged === 0
        ? `Every shipment earns at least the service's minimum of ${min} before the box.`
        : unjudged === counted.length
          ? `No shipment can be set against the service's minimum of ${min} yet.`
          : `None of the others earns less than the service's minimum of ${min} before the box.`;
  if (unjudged === 0) return lead;
  const notJudged = `${shipments(unjudged)} could not be judged: no selling lines, money not read, an amount with no exchange rate, or no weight and volume.`;
  // With none below, the shipments not judged come first: "the others" are the ones that were.
  return below === 0 && unjudged < counted.length ? `${notJudged} ${lead}` : `${lead} ${notJudged}`;
}

/** How a figure stands against the sailing before it: "up", "down", "same"; null when either is not known. */
export const trendArrow = (now: number | null, before: number | null | undefined): "up" | "down" | "same" | null => (now === null || before == null ? null : now > before ? "up" : now < before ? "down" : "same");

/** A service's trend in one sentence: "Last 8 sailings: average fill 62%, average profit 1,240.00 EUR, 2 below break-even." */
export function trendWords(t: { sailings: readonly unknown[]; averageFillPct: number | null; averageProfitEur: number | null; profitKnown: number; belowBreakEven: number; breakEvenKnown: number; notSailed?: number }): string {
  const n = t.sailings.length;
  // Boxes that most likely never sailed are left out of the trend, and said (Test Council S2-07); an older API sends none.
  const notSailed = t.notSailed ?? 0;
  const leftOut = notSailed > 0 ? ` ${notSailed === 1 ? "1 sailing that most likely never sailed is" : `${notSailed} sailings that most likely never sailed are`} left out.` : "";
  if (n === 0) return `No sailing of this service has left yet.${leftOut}`;
  const eur = (v: number) => fmtMoney(v, "EUR", true);
  const of =(known: number) => (known < n ? ` (of ${known} known)` : "");
  return [
    `Last ${n === 1 ? "sailing" : `${n} sailings`}:`,
    [
      t.averageFillPct === null ? "fill not known" : `average fill ${t.averageFillPct}%`,
      t.averageProfitEur === null ? "profit not known" : `average profit ${eur(t.averageProfitEur)}${of(t.profitKnown)}`,
      t.breakEvenKnown === 0 ? "break-even not known" : `${t.belowBreakEven} below break-even${of(t.breakEvenKnown)}`,
    ].join(", "),
  ].join(" ") + `.${leftOut}`;
}

/**
 * The departure date was moved after the box costs were last set (Owl Council 2, L5): who moved it,
 * when, and from which day to which - from the day the costs were entered for, whatever the number of moves (CO31-2171).
 * Anyone may move the date, and the box costs are valued at its day's rates - so the managers are told here, where they
 * look at the money. Null when the date was not moved since the costs were set or is back on that day, or when no cost
 * was ever set by a person: a service's defaults, written when the sailing was made, are nobody's (CO31-2214). A manager's
 * "Costs checked" counts as setting them for the date they were checked for (owner's decision, 29 Dec 2026).
 */
export function departureMovedSinceCosts(changes: readonly BoxCostChange[]): { by: string; at: string; from: string; to: string } | null {
  // A box cost's change is one of a container (1 and up); the sailing's own changes carry container 0.
  const lastCost = changes.filter((c) => c.containerNo > 0 && !c.serviceDefault).reduce<string | null>((latest, c) => (latest === null || c.changedAt > latest ? c.changedAt : latest), null);
  if (lastCost === null) return null;
  const lastCheck = changes.filter((c) => c.kind === "costs_checked").reduce((latest, c) => (c.changedAt > latest ? c.changedAt : latest), "");
  const since = lastCheck > lastCost ? lastCheck : lastCost;
  const moves = changes.filter((c) => c.containerNo === 0 && c.kind === "departure" && c.changedAt > since).sort((a, b) => a.changedAt.localeCompare(b.changedAt));
  const [first, last] = [moves[0], moves.at(-1)];
  if (!first || !last || first.oldNote === last.newNote) return null;
  return { by: last.changedByName, at: last.changedAt, from: first.oldNote, to: last.newNote };
}

/**
 * The box costs that are still the service's defaults, in a sentence (Owl Council 2, F9), each by
 * itself (Test Council S2-05): a person's change of one cost confirms that one, not its container's
 * others. Null when there is none, or none is known (an older answer gives the containers alone).
 */
export function unconfirmedWords(e: Pick<SailingEarnings, "unconfirmedLines" | "unconfirmedContainers" | "boxCosts">): string | null {
  const several = e.boxCosts.containers.length > 1;
  const lines = e.unconfirmedLines;
  if (lines && lines.length > 0) {
    const named = lines.map((l) => `${BOX_COST_LABEL[l.kind]}${several ? ` of container ${l.containerNo}` : ""}`);
    const one = named.length === 1;
    return `${named.join(", ")} ${one ? "is the service's default" : "are the service's defaults"}: nobody has confirmed ${one ? "it" : "them"} for this sailing. Check ${one ? "it" : "them"} in Change costs and press "Confirm as they are", or change ${one ? "it" : "them"}.`;
  }
  const containers = lines ? [] : (e.unconfirmedContainers ?? []);
  if (containers.length === 0) return null;
  return `The box costs${several ? ` of container ${containers.join(", ")}` : ""} are the service's defaults: nobody has confirmed them for this sailing. Save them once they are checked.`;
}

/** The share of the estimate by which what is invoiced may differ before it is said to be far off. */
export const BOOKED_FAR_SHARE = 0.1;

/**
 * A box cost's "All invoices are in" in words (Review 2 money M2, the owner's answer "Yes, add the tick"), or "" while it
 * is not ticked: "Ocean Freight: all invoices are in (Jana Nová, 27.11.2026): 550.00 USD under the estimate, not
 * accrued." - the difference in the estimate's currency where its invoices are all in it, else in the main figure. A tick
 * whose invoices changed since is said to have lapsed, one whose Master Job is not read now to wait for it.
 */
export function invoicesInWords(c: interfaces.BoxCostBooking): string {
  const ticked = c.invoicesIn;
  if (!ticked) return "";
  const [label, by, day] = [BOX_COST_LABEL[c.kind], ticked.byName || "a manager", formatDate(businessDayOf(ticked.at))];
  if (ticked.lapsed) return `The invoices of ${label} changed since ${by} ticked All invoices are in on ${day}: ${lapsedTickWords(c)}.`;
  if (tickWaits(c)) return `${by} ticked All invoices are in of ${label} on ${day}: ${TICK_WAITS_WORDS}.`;
  const one = c.estimate.length === 1 && c.booked.length > 0 && c.booked.every((m) => m.currency === c.estimate[0]!.currency) ? c.estimate[0]!.currency : null;
  const diff = one ? Math.round((c.booked.reduce((s, m) => s + m.amount, 0) - c.estimate[0]!.amount) * 100) / 100 : c.variance ? lead(c.variance) : null;
  const inWords = (v: number) => (one ? fmtMoney(v, one, true) : c.variance && c.variance.eur !== null ? fmtMoney(v, "EUR", true) : fmtMoney(v, "CZK", true));
  const against = diff === null ? "" : diff === 0 ? ": at the estimate" : diff < 0 ? `: ${inWords(-diff)} under the estimate, not accrued` : `: ${inWords(diff)} over the estimate`;
  return `${label}: all invoices are in (${by}, ${day})${against}.`;
}

const amounts = (list: readonly interfaces.MoneyIn[]) => list.map((m) => fmtMoney(m.amount, m.currency, true)).join(" + ");
const kindsWords = (costs: readonly interfaces.BoxCostBooking[]) => costs.map((c) => BOX_COST_LABEL[c.kind]).join(", ");

/**
 * The estimate beside what is invoiced (Owl Council 2, F1), by the rule of the month-end accrual list
 * (Test Council S2-01, S2-03): the box costs on Earnings are estimates typed on the sailing; the
 * carrier's or co-loader's invoice is read from the sailing's Master Job's own lines - an estimate typed
 * there is no invoice, and its extras (demurrage, storage, …) are no box cost - or from the shipments'
 * own Costs for a cost the Master Job has no line of. Each box cost is set against its own estimate, at
 * the estimate's rates. `far`: a cost invoiced in full comes to more than its estimate by over a tenth
 * of it - or a cost estimated at 0 is invoiced - so the profit is too high; judged cost by cost (Review
 * money minor 5). Less is said and never "far". A cost whose invoices are far below its estimate is
 * not invoiced in full (Review money M1): the last invoice may be still to come, and it is said so.
 * The shipments' own lines beside a cost on the Master Job are said apart: maybe entered twice. Null
 * while no box cost is set, and while the answer has no such reading (an older API).
 */
export function estimateMeetsBooked(e: Pick<SailingEarnings, "totals" | "booked">): { text: string; far: boolean } | null {
  const estimated = e.totals.boxCosts;
  const b = e.booked;
  if (!estimated || !b) return null;
  const asked = `Box costs estimated here: ${amountWords(estimated).main}.`;
  // Whose Master Job its shipments are on could not be read (Review money minor 1's read failing): not judged, said so.
  if (!b.read && b.masterJobLeftOut === "not_read") return { text: `${asked} Its Master Job could not be read just now, so the estimate is not set against what is invoiced. Try again in a moment.`, far: false };
  if (!b.read) return { text: `${asked} What is invoiced for this box could not be read just now, so the estimate is not set against it.`, far: false };
  // Review money minor 1: the Master Job its shipments are on is not read for this box - another sailing's own, or one
  // not all of them are on - so none is. Said first: every word after it is read without that Master Job.
  const leftOut =
    b.masterJobLeftOut === "other_sailing"
      ? " This sailing has no Master Job of its own, and its shipments are on another sailing's: that one's invoices are not read for this box. Give the sailing its own Master Job on Linked shipments, or take the shipments off the other one."
      : b.masterJobLeftOut === "not_all"
        ? " This sailing has no Master Job of its own, and its shipments are not all on one: no Master Job's invoices are read for this box. Link the box's Master Job to the sailing on Linked shipments."
        : "";
  const head = `${asked}${leftOut}`;
  const invoiced = b.costs.filter((c) => c.state === "invoiced");
  // Review money M1: a cost whose invoices are far below its estimate is not invoiced in full - one container's invoice,
  // or one supplier's, may be all that is in - and the month-end list accrues what it is short by. Said with the figures.
  const shortBy = (c: interfaces.BoxCostBooking) => c.shortBy ?? [];
  const short = b.costs.filter((c) => c.state === "part" && shortBy(c).length > 0);
  const part = b.costs.filter((c) => c.state === "part" && shortBy(c).length === 0);
  const twice = b.totals.alsoOwn.czk !== 0 ? ` Also on the shipments' own Costs for this box: ${amountWords(b.totals.alsoOwn).main}. Check it is not entered twice.` : "";
  if (invoiced.length === 0 && part.length === 0 && short.length === 0) {
    const onMasterJob = b.costs.some((c) => c.estimatedOnMasterJob.length > 0);
    const text = onMasterJob
      ? `${head} Its Master Job carries estimates for this box too, no invoice yet.`
      : `${head} No invoice for this box is on its Master Job or the shipments' own Costs yet.`;
    return { text: `${text}${twice}`, far: false };
  }
  // The costs invoiced in full against their own estimates, in one currency: EUR where every figure has one, else CZK.
  const judged = invoiced.filter((c) => c.estimateValue && c.bookedValue && c.variance);
  const inEur = judged.every((c) => c.estimateValue!.eur !== null && c.bookedValue!.eur !== null);
  const pick = (a: EarningsAmount) => (inEur ? a.eur! : a.czk);
  const currency = inEur ? "EUR" : "CZK";
  const est = judged.reduce((s, c) => s + pick(c.estimateValue!), 0);
  const got = judged.reduce((s, c) => s + pick(c.bookedValue!), 0);
  const diff = Math.round((got - est) * 100) / 100;
  // Review money minor 5: judged cost by cost, each against its own estimate - in the sum, a cost estimated at 0 and
  // invoiced hid among the others, and two costs off in opposite directions cancelled out. A cost estimated at 0 and
  // invoiced is as far off as can be (S2-03, case 4).
  const overBy = (c: interfaces.BoxCostBooking) => Math.round((pick(c.bookedValue!) - pick(c.estimateValue!)) * 100) / 100;
  const over = judged.filter((c) => {
    const estimate = pick(c.estimateValue!);
    return (estimate > 0 && overBy(c) > estimate * BOOKED_FAR_SHARE) || (estimate === 0 && overBy(c) > 0);
  });
  const far = over.length > 0;
  const parts: string[] = [];
  if (judged.length > 0) {
    const words = diff === 0 ? "the same" : diff > 0 ? `${fmtMoney(diff, currency, true)} more than estimated` : `${fmtMoney(-diff, currency, true)} less than estimated`;
    parts.push(`Invoiced in full: ${kindsWords(judged)} - ${fmtMoney(got, currency, true)} against ${fmtMoney(est, currency, true)} estimated, ${words}.`);
  }
  // Review 2 money minor 2: a cost not set against its estimate for want of an exchange rate may still be short: said apart.
  const unvalued = invoiced.filter((c) => !judged.includes(c) && c.unvalued);
  const notJudged = invoiced.filter((c) => !judged.includes(c) && !c.unvalued);
  if (notJudged.length > 0) parts.push(`Invoiced, not set against an estimate (a container without one, or a currency with no rate): ${kindsWords(notJudged)} - ${notJudged.map((c) => amounts(c.booked)).join(", ")}.`);
  if (unvalued.length > 0)
    parts.push(`Invoiced, not set against its estimate for want of an exchange rate: ${kindsWords(unvalued)} - ${unvalued.map((c) => amounts(c.booked)).join(", ")}. It may still be short: try again once the rates can be read.`);
  for (const c of short)
    parts.push(`${BOX_COST_LABEL[c.kind]} invoiced ${amounts(shortBy(c))} below the estimate - ${amounts(c.booked)} against ${amounts(c.estimate)}: check the last invoice is in. Until it is, the rest is to accrue.`);
  // Review 2 money minor 1: a house's invoiced line counts toward a cost the Master Job's invoices fall short of - the
  // invoice it lacks, or the same one entered twice.
  for (const c of b.costs.filter((c) => (c.ownInvoiced ?? []).length > 0))
    parts.push(`Of ${BOX_COST_LABEL[c.kind]}'s invoices, ${amounts(c.ownInvoiced)} is on the shipments' own Costs: check it is not entered twice.`);
  // Review 2 money M2: a manager's "All invoices are in" of a cost, in words only - the tick is on the month-end list.
  for (const c of b.costs) {
    const words = invoicesInWords(c);
    if (words) parts.push(words);
  }
  if (part.length > 0) parts.push(`Partly invoiced: ${kindsWords(part)}.`);
  const open = b.costs.filter((c) => c.state === "not_invoiced");
  if (open.length > 0) parts.push(`Not invoiced yet: ${kindsWords(open)}.`);
  const overWords = over.map((c) => `${BOX_COST_LABEL[c.kind]} by ${fmtMoney(overBy(c), currency, true)}`).join(", ");
  return { text: `${head} ${parts.join(" ")}${far ? ` Invoiced well over the estimate: ${overWords}. Check the estimate: the profit above is too high by that much.` : ""}${twice}`, far };
}
