import { describe, expect, it } from "vitest";
import type { TruckingManagersMoney } from "@/hooks/useTruckingManagersMoney";
import { INVOICE_VIEWS } from "../../_lib/haulierInvoices";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { managersHref, managersTabOf } from "./cockpit";
import { MONEY_SIGNALS, figureText, moneyFigures, moneySignalOf, monthFigures, vatOf } from "./money";

const czk = (amount: number) => ({ currency: "CZK" as const, amount });
const eur = (amount: number) => ({ currency: "EUR" as const, amount });
const none = { count: 0, sums: [] };
const figures = (over: Partial<TruckingManagersMoney["figures"]> = {}): TruckingManagersMoney["figures"] => ({
  toPay: { count: 2, sums: [czk(1210)] },
  paymentNotTracked: 0,
  toApprove: none,
  creditOwed: none,
  exceptionCharged: none,
  notInPohoda: 3,
  monthEnd: { month: "2026-12", closing: false, closesOn: null, closed: false, unpriced: 0, noInvoice: { count: 1, sums: [czk(100)] }, waiting: { count: 2, sums: [czk(50.5), eur(10)] }, approved: none },
  ...over,
});
const tile = (key: string, over?: Partial<TruckingManagersMoney["figures"]>) => moneyFigures({ figures: figures(over) }).find((t) => t.key === key)!;

describe("the address of the Money tab", () => {
  it("keeps its signal, and reads back what it wrote", () => {
    const params = new URLSearchParams(managersHref({ tab: "money", scope: null, signal: "overdue" }).split("?")[1]);
    expect(managersTabOf(params.get("tab"))).toBe("money");
    expect(moneySignalOf(params.get("signal"))?.key).toBe("overdue");
    expect(moneySignalOf("podMissing")).toBeNull();
  });
});

describe("a figure", () => {
  it("keeps the currencies apart, and is – when it was not read, never 0", () => {
    expect(figureText({ count: 2, sums: [czk(100), eur(5)] })).toMatch(/^2 · .*CZK · .*EUR$/);
    expect([figureText(none), figureText(null)]).toEqual(["0", "–"]);
    expect(monthFigures({ thisMonth: { month: "2026-12", extrasAbsorbed: null, recharged: none, claimed: none, absorbed: none, repriced: null } }).map((f) => f.value)).toEqual(["–", "0", "0", "0", "–"]);
  });
});

describe("the sums", () => {
  it("open a view the list knows, that another tab drops", () => {
    for (const key of ["toPay", "notInPohoda", "monthEnd"]) for (const p of new URLSearchParams(tile(key).href!.split("?")[1]).keys()) expect(["tab", ...TAB_OWN_PARAMS]).toContain(p);
    for (const key of ["toPay", "notInPohoda", "creditOwed"]) expect(INVOICE_VIEWS.map((v) => v.key)).toContain(new URLSearchParams(tile(key).href!.split("?")[1]).get("view"));
  });

  it("say apart the invoices whose payment is not tracked, and add the month end's parts by currency", () => {
    expect(tile("toPay").hint).not.toContain("Not in it");
    expect(tile("toPay", { paymentNotTracked: 4 }).hint).toContain("Not in it: 4");
    expect(tile("monthEnd").value).toBe(figureText({ count: 3, sums: [czk(150.5), eur(10)] }, "without VAT"));
    const closed = figures().monthEnd!;
    expect(tile("monthEnd", { monthEnd: { ...closed, unpriced: 2, closesOn: "2027-01-06" } }).hint).toMatch(/Not in it: 2 done without a price. Not closed yet: the app closes it on 06.01.2027$/);
    expect(tile("monthEnd", { monthEnd: { ...closed, closed: true } }).hint).toMatch(/The month is closed: as stored then$/);
    expect(tile("monthEnd", { monthEnd: null })).toMatchObject({ value: "–", href: undefined });
  });

  it("say with or without VAT beside every amount, and nothing beside a bare count (Owl Council 4, F9)", () => {
    expect(tile("toPay").value).toMatch(/CZK with VAT$/);
    expect(tile("creditOwed", { creditOwed: { count: 1, sums: [czk(900)] } }).value).toMatch(/CZK without VAT$/);
    expect(figureText(none, "with VAT")).toBe("0");
    expect([vatOf("overdue"), vatOf("creditOwed"), vatOf("monthEnd")]).toEqual(["with VAT", "without VAT", "without VAT"]);
  });

  it("have a tile for each signal the server sends, once", () => {
    expect(new Set(MONEY_SIGNALS.map((f) => f.key)).size).toBe(10);
  });
});
