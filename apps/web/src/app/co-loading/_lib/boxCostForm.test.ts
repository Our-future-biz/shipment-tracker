import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { boxCostForm, costsChanged, costsRequest, figuresChanged, type BoxCostForm } from "./boxCostForm";
import { rebase, startFrom, type Edited } from "./meanwhile";
import { costNowWords, costsProblem, type MoneyLine } from "./serviceMoney";

const line = (kind: MoneyLine["kind"], more: Partial<MoneyLine> = {}) => ({ kind, amount: null, currency: "EUR", note: "", czk: null, ...more }) as interfaces.BoxCostLine;
const stored = boxCostForm([line("origin", { amount: 300 }), line("ocean", { amount: 2100, currency: "USD", note: "tariff" }), line("destination")]);
const typed = (more: Partial<BoxCostForm>): Edited<BoxCostForm> => ({ form: { ...stored, ...more }, shown: stored });

describe("a container's box costs as their dialog holds them", () => {
  it("holds a save of a cost below 0 or too large back in words, never sending 0 or the limit", () => {
    expect(costsProblem(stored)).toBeNull();
    expect(costsProblem({ ...stored, ocean: { ...stored.ocean, amount: -200 } })).toBe("Ocean Freight: give an amount of 0 or more.");
    expect(costsProblem({ ...stored, origin: { ...stored.origin, amount: 100_000_000 } })).toBe("Origin Costs: the amount is too large.");
  });

  it("after a refusal over a colleague's change keeps what was typed, and the next save says the costs as they are now", () => {
    const now = boxCostForm([line("origin", { amount: 350 }), line("ocean", { amount: 2200, currency: "USD", note: "tariff" }), line("destination")]);
    const { edited, changed } = rebase(typed({ ocean: { ...stored.ocean, amount: 1900 } }), now);
    const sent = costsRequest(edited);
    expect(sent.lines.map((l) => l.amount)).toEqual([350, 1900, null]);
    expect(sent.expected).toEqual([now.origin, now.ocean, now.destination]);
    expect(changed.map((k) => costNowWords(now[k]))).toEqual(["Origin Costs is now 350 EUR", "Ocean Freight is now 2,200 USD (tariff)"]);
  });

  it("sends the amount rounded as its field shows it, and the note trimmed", () => {
    expect(costsRequest(typed({ ocean: { ...stored.ocean, amount: 1900.456, note: " new quote " } })).lines[1]).toEqual({ kind: "ocean", amount: 1900.46, currency: "USD", note: "new quote" });
  });

  it("has nothing to save for the currency of a cost not set, and asks no reason for a note", () => {
    expect(costsChanged(startFrom(stored))).toBe(false);
    expect(costsChanged(typed({ destination: { ...stored.destination, currency: "CZK" } }))).toBe(false);
    const noted = typed({ destination: { ...stored.destination, note: "waiting for the quote" } });
    expect([costsChanged(noted), figuresChanged(noted)]).toEqual([true, false]);
    expect(figuresChanged(typed({ ocean: { ...stored.ocean, currency: "EUR" } }))).toBe(true);
  });
});
