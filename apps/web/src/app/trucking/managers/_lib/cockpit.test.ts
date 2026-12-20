import { describe, expect, it } from "vitest";
import { cockpitCards } from "@/components/cockpit/CockpitCard";
import { consignmentViewOf } from "../../_lib/consignments";
import { TAB_OWN_PARAMS } from "../../_lib/tabs";
import { namesOf } from "@/lib/personNames";
import { awayText, cardShown, customerOf, listHref, listTiles, managersHref, personOf, scopeOf, signalFamilies, signalFigure, signalOf, stuckJobText, whoText } from "./cockpit";
import type { Limits } from "./limits";

describe("the line of who is away with nobody covering", () => {
  it("says the server's days ahead", () => {
    expect(awayText({ people: 1, jobs: 3 }, { awaySoonDays: 2 })).toBe("1 person is away, or will be within 2 working days, with nobody covering 3 jobs");
    expect(awayText({ people: 2, jobs: 1 }, { awaySoonDays: 3 })).toBe("2 people are away, or will be within 3 working days, with nobody covering 1 job");
  });
});

describe("the address of Trucking → Managers", () => {
  it("keeps FTL / LTL and the signal, and reads back what it wrote", () => {
    expect(managersHref({ scope: null, signal: null })).toBe("/trucking/managers");
    const href = managersHref({ scope: "LTL", signal: "podMissing" });
    expect(href).toBe("/trucking/managers?scope=LTL&signal=podMissing");
    const params = new URLSearchParams(href.split("?")[1]);
    expect(scopeOf(params.get("scope"))).toBe("LTL");
    expect(signalOf(params.get("signal"))?.key).toBe("podMissing");
  });

  it("keeps the person the Cockpit is narrowed to, by their key", () => {
    const href = managersHref({ scope: null, signal: "late", person: "0b1c-u2" });
    const params = new URLSearchParams(href.split("?")[1]);
    expect([personOf(params.get("person")), signalOf(params.get("signal"))?.key]).toEqual(["0b1c-u2", "late"]);
    expect([personOf(null), personOf(" "), personOf("Nobody")]).toEqual([null, null, "nobody"]);
  });

  it("keeps the customer, by id (Owl Council 4, K18)", () => {
    const params = new URLSearchParams(managersHref({ scope: "FTL", signal: null, person: "u2", customer: "c-1" }).split("?")[1]);
    expect([customerOf(params.get("customer")), personOf(params.get("person"))]).toEqual(["c-1", "u2"]);
    expect(customerOf(" ")).toBeNull();
  });

  it("takes anything unknown as no filter", () => {
    expect([scopeOf("ftl"), scopeOf(null), signalOf("toString"), signalOf(null)]).toEqual([null, null, null, null]);
  });
});

describe("the list tiles", () => {
  it("open a view the Consignments list knows, of the same scope, that another tab drops", () => {
    for (const tile of listTiles()) {
      expect(consignmentViewOf(tile.key), tile.key).toBe(tile.key);
      const params = new URLSearchParams(listHref(tile.key, "FTL").split("?")[1]);
      expect(params.get("scope")).toBe("FTL");
      for (const key of params.keys()) expect(TAB_OWN_PARAMS).toContain(key);
    }
    expect(listHref("onRoad", null)).toBe("/trucking?view=onRoad");
  });
});

describe("the To approve tile while the sanctions screening is not read", () => {
  it("shows the least there is, and never a 0", () => {
    const figure = (toApprove: number, screening: { customers: number; hauliers: number } | null) => signalFigure("toApprove", { signals: { toApprove } as Parameters<typeof signalFigure>[1]["signals"], screening, claimsKnown: true, peopleKnown: true }).value;
    expect([figure(0, null), figure(3, null)]).toEqual(["–", "3+"]);
    expect([figure(0, { customers: 0, hauliers: 0 }), figure(3, { customers: 0, hauliers: 0 })]).toEqual(["0", "3"]);
  });
});

describe("the Failed or exception tile while the cargo claims are not read", () => {
  it("shows the least there is, and never a 0", () => {
    const figure = (exceptions: number, claimsKnown: boolean) =>
      signalFigure("exceptions", { signals: { exceptions } as Parameters<typeof signalFigure>[1]["signals"], screening: null, claimsKnown, peopleKnown: true }).value;
    expect([figure(0, false), figure(3, false), figure(0, true)]).toEqual(["–", "3+", "0"]);
  });
});

describe("a card narrowed to a signal", () => {
  it("claims no more than it knows, and its dialog names the signal", () => {
    const card = cockpitCards("consignments", "Nothing urgent in Trucking.").urgent;
    expect(cardShown(card, "urgent", null)).toBe(card);
    expect(cardShown(card, "urgent", signalFamilies().find((f) => f.key === "noTruck")!)).toMatchObject({ empty: "No URGENT consignment with this signal.", dialog: "URGENT consignments · No trip or order to do" });
  });
});

describe("the cockpit narrowed to a person", () => {
  const card = cockpitCards("consignments", "Nothing urgent in Trucking.").urgent;
  it("says whose the empty card is", () => {
    expect(cardShown(card, "urgent", null, "consignment", "Jana Malá")).toMatchObject({ empty: "No URGENT consignment of Jana Malá.", dialog: "URGENT consignments · Jana Malá" });
    expect(cardShown(card, "urgent", null, "consignment", "Nobody").empty).toBe("No URGENT consignment of a job nobody handles.");
  });
  it("says which customer's it is too", () => {
    expect(cardShown(card, "urgent", null, "consignment", "Jana", "Alfa")).toMatchObject({ empty: "No URGENT consignment of Jana for Alfa.", dialog: "URGENT consignments · Jana · Alfa" });
    expect(cardShown(card, "urgent", null, "consignment", null, "Alfa").empty).toBe("No URGENT consignment for Alfa.");
  });
  it("has no figure for what nobody handles while the jobs' people are not read", () => {
    const signals = { nobody: 0 } as Parameters<typeof signalFigure>[1]["signals"];
    expect([false, true].map((peopleKnown) => signalFigure("nobody", { signals, screening: null, claimsKnown: true, peopleKnown }).value)).toEqual(["–", "0"]);
  });
});

describe("the hints", () => {
  const limits = { dayBeforeFrom: "13:00", deliveryUnstampedFrom: "16:00", slotUrgentMinutes: 45, podCheckDays: 1, podCheckUrgentDays: 4, podMissingDays: 2, podMissingUrgentDays: 5, customerUntoldUrgentDays: 1, soonDays: 3 } as Limits;
  const hint = (key: string, l: Limits | null) => signalFamilies(l).find((f) => f.key === key)!.hint;

  it("say the numbers the server judges by", () => {
    expect(hint("noTruck", limits)).toMatch(/URGENT from 13:00 the working day before$/);
    expect(hint("late", limits)).toMatch(/URGENT after 45 minutes; from 16:00 also one promised today/);
    expect(hint("podToCheck", limits)).toContain("came in a working day ago or more, and nobody of ours has checked it. URGENT from 4 working days");
    expect(hint("toTell", limits)).toContain("URGENT from the next working day");
    expect(listTiles(limits).find((t) => t.key === "adrSoon")!.label).toBe("ADR, next 3 working days");
  });

  it("say none before the first answer", () => {
    for (const f of [...signalFamilies(null), ...listTiles(null)]) expect(`${f.label} ${f.hint}`, f.key).not.toMatch(/\d|undefined/);
  });
});

describe("who the page is narrowed to", () => {
  it("is named by the server's answer, the address holding no e-mail", () => {
    const names = namesOf([{ email: "jana@firma.cz", displayName: "Jana Malá" }]);
    expect([whoText(null, null, names), whoText("nobody", null, names), whoText("u2", null, names), whoText("u2", { person: "jana@firma.cz" }, names), whoText("u9", { person: null }, names)]).toEqual([null, "Nobody", "one person", "Jana Malá", "somebody no longer here"]);
  });
});

describe("a scheduled job that stopped", () => {
  it("is told with its last good run and what is not done meanwhile", () => {
    const job = { key: "vat", name: "The daily VAT register check", means: "the hauliers we owe are not checked before they are paid", lastOkAt: null };
    expect(stuckJobText(job)).toBe("The daily VAT register check has stopped: it has not finished a run yet. Until it runs again, the hauliers we owe are not checked before they are paid.");
    expect(stuckJobText({ ...job, lastOkAt: "2026-12-17T03:30:00.000Z" })).toContain("the last good run was 17.12.2026 04:30.");
  });

  it("that runs for the other companies but not this one is told as this company's, not as stopped", () => {
    const job = { key: "retention", name: "The daily removal of old personal data", means: "contacts and drivers stay longer than the promised 12 months", lastOkAt: "2026-12-17T03:30:00.000Z", thisCompanyOnly: true };
    expect(stuckJobText(job)).toBe(
      "The daily removal of old personal data has not been done for this company: the last run that did it was 17.12.2026 04:30. Until it is, contacts and drivers stay longer than the promised 12 months.",
    );
    expect(stuckJobText({ ...job, lastOkAt: null })).toContain("has not been done for this company: no run has done it yet.");
  });
});
