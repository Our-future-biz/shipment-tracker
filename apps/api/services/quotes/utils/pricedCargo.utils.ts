import { containerType } from "../../../lib/containerTares";
import { linesOf } from "../lib/quoteMargin";
import { isPlainObject } from "./quoteDocument.utils";
import { MIN_LCL_WM } from "./lclMinimum.utils";
import { cargoWeight } from "./staleCargo.utils";

// A line charged per W/M, per chargeable kg or per container costs its rate times the cargo's figure.
// The quote page keeps that figure in step while the cargo is edited there; a cargo changed elsewhere (a
// document read into the quote) leaves the lines priced for the old one until the quote is opened. Sent
// from the Quotes list in between, 14.4 W/M went out at the price of 7 (DR30-2215).

const AIR_DIVISOR = 6000;
const num = (v: unknown) => Number(v) || 0;
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

const UNIT: Record<string, { name: string; tolerance: number }> = {
  wm: { name: "W/M", tolerance: 0.002 },
  kg: { name: "chargeable kg", tolerance: 0.11 },
  container: { name: "containers", tolerance: 0 },
};

// The units the cargo has now for a line, as the page counts them (web sales/_lib/salesQuote.ts basisUnits).
function unitsNow(line: Record<string, unknown>, data: Record<string, unknown>): number {
  if (line.basis === "container") {
    if (data.serviceType !== "Sea FCL") return 0;
    const type = typeof line.containerType === "string" ? containerType(line.containerType) : "";
    const only = Array.isArray(line.containerLines) ? line.containerLines : null;
    return linesOf(data.containers)
      .filter((c) => !type || (containerType(typeof c.type === "string" ? c.type : "") === type && (!only || only.includes(c.id))))
      .reduce((n, c) => n + num(c.qty), 0);
  }
  const { grossWeight } = cargoWeight(data);
  const linesCbm = linesOf(data.packages).reduce((s, p) => s + num(p.qty) * num(p.length) * num(p.width) * num(p.height), 0) / 1_000_000;
  const cbm = linesCbm > 0 ? linesCbm : num(data.cbm);
  if (line.basis === "kg") return round(Math.max(grossWeight, (round(cbm, 3) * 1_000_000) / AIR_DIVISOR), 1);
  const wm = round(Math.max(grossWeight / 1000, cbm), 3);
  return data.serviceType === "Sea LCL" && wm > 0 ? Math.max(wm, MIN_LCL_WM) : wm;
}

/**
 * Why a quote can't go out while a line is priced for another cargo than it has now; null when every line
 * is in step. A line without a quantity of its own or without a rate is not judged here. Twin of the web's
 * pricedCargoBlock (sales/_lib/exportClose.ts), which says it before the server is asked.
 */
export function pricedCargoGateMessage(data: unknown): string | null {
  if (!isPlainObject(data)) return null;
  for (const line of [...linesOf(data.buyingLines), ...linesOf(data.sellingLines)]) {
    const unit = typeof line.basis === "string" ? UNIT[line.basis] : undefined;
    if (!unit || typeof line.qty !== "number" || !num(line.unitPrice)) continue;
    const now = unitsNow(line, data);
    if (Math.abs(line.qty - now) <= unit.tolerance) continue;
    return `It is priced for ${line.qty} ${unit.name}, and its cargo is ${now} ${unit.name} now — open the quote, which puts its prices right, and check them first`;
  }
  return null;
}
