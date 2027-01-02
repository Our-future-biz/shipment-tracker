import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { interfaces } from "@/lib/api/client";

const role = vi.hoisted(() => ({ now: "manager" }));
vi.mock("@/lib/auth/AuthContext", () => ({ useAuth: () => ({ user: { role: role.now } }) }));

import { MasterJobResultCard } from "./MasterJobResultCard";

const house = (over: Partial<interfaces.MasterJobResultHouse> = {}): interfaces.MasterJobResultHouse => ({
  shipmentId: "s1", jobNumber: "CZLCL00000001", cancelled: false, leftBehind: false, billed: false, sellingCzk: 10000, ownCostsCzk: 1000, shareCzk: 5000, profitCzk: 4000, missingCurrencies: [], ...over,
});
function card(data: interfaces.MasterJobResult, vsEstimate: interfaces.MasterJobVsEstimateItem | null = null) {
  const client = new QueryClient();
  client.setQueryData(["invoicing", "master-job-result", "m1"], data);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MasterJobResultCard, { masterJobId: "m1", vsEstimate })));
  return html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/\u00a0/g, " ");
}
const leftOver = { lineId: "l", category: "ocean_freight", description: "", amount: "50.00", currency: "EUR", czk: 1200, estimate: true, why: "not_in_split" as const };

describe("what a master job earned (Council Outlay 17, M2)", () => {
  it("lists each shipment, then what no shipment carries, and the sum", () => {
    const html = card({ houses: [house({ billed: true })], leftOver: [leftOver], profitCzk: 2800 });
    for (const text of ["CZLCL00000001", "Billed", "On no shipment", "Not in the split", "50.00 EUR estimated", "2,800"]) expect(html).toContain(text);
  });

  it("says what the real costs are against their estimates (M2)", () => {
    const result = { houses: [house()], leftOver: [], profitCzk: 4000 };
    expect(card(result, { delta: 140, currency: "EUR" })).toMatch(/against their estimates:.*Profit Burning.*140\.00 EUR/);
    expect(card(result)).toContain("no cost has both yet");
  });

  it("has no sum while a figure is not known, and says which rate is missing", () => {
    const html = card({ houses: [house({ sellingCzk: null, ownCostsCzk: null, shareCzk: null, profitCzk: null, missingCurrencies: ["TRY"] })], leftOver: [], profitCzk: null });
    expect(html).toContain("No ČNB rate for TRY");
    expect(html.slice(html.indexOf("<tfoot"))).not.toMatch(/\d,?\d* CZK/);
  });

  it("is not on the page of anybody who is no manager, nor asked for", () => {
    role.now = "user";
    expect(card({ houses: [house()], leftOver: [], profitCzk: 1 })).toBe("");
    role.now = "manager";
    expect(readFileSync(join(__dirname, "MasterJobResultCard.tsx"), "utf8")).toMatch(/enabled: manager/);
  });
});
