import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { AGREED, blockedLeftOut, firstOffered, offeredForLoad, planPicked, takenOffBy, tariffsPriceLane, vehicleOptions, vehicleWarning, warningsOf } from "./planTrip";

const issue = (code: interfaces.HaulierIssueCode, severity: "block" | "warn", message: string = code): interfaces.HaulierIssue => ({ code, severity, message });

const haulier = (customerId: string, companyName: string, status: interfaces.HaulierStatus, issues: interfaces.HaulierIssue[] = []) => ({ customerId, companyName, status, issues });

describe("Plan trip: the blocked hauliers named under the agreed-price picker (T3)", () => {
  const list = [
    haulier("h1", "Žlutá doprava", "blocked", [issue("missing_insurance", "block", "No carrier liability insurance on file")]),
    haulier("h2", "Alfa", "ok"),
    haulier("h3", "Bravo", "blocked", [issue("blocked", "block", "Blocked: late twice")]),
    haulier("h4", "Cyril", "warning", [issue("vat_check_due", "warn")]),
    haulier("h5", "Delta", "blocked", [issue("vat_unreliable", "block")]),
  ];

  it("lists every blocked haulier by name, with its issues, also when no buy tariff prices the lane", () => {
    const out = blockedLeftOut(list, []);
    expect(out.map((h) => h.companyName)).toEqual(["Bravo", "Delta", "Žlutá doprava"]);
    expect(out[2]!.issues[0]!.message).toBe("No carrier liability insurance on file");
  });

  it("leaves out those already listed apart by the buy tariffs", () => {
    expect(blockedLeftOut(list, [{ customerId: "h3" }]).map((h) => h.customerId)).toEqual(["h5", "h1"]);
  });
});

describe("Plan trip: the picked haulier's warnings (T10)", () => {
  const list = [
    haulier("h1", "Alfa", "warning", [issue("no_bank_account", "warn", "No bank account from the VAT register listed — its invoices will be blocked")]),
    haulier("h2", "Bravo", "blocked", [issue("missing_licence", "block"), issue("insurance_expiring", "warn")]),
  ];

  it("gives the warnings only, never the blocks", () => {
    expect(warningsOf(list, "h1").map((i) => i.message)).toEqual(["No bank account from the VAT register listed — its invoices will be blocked"]);
    expect(warningsOf(list, "h2").map((i) => i.code)).toEqual(["insurance_expiring"]);
  });

  it("gives none when nobody or an unknown haulier is picked", () => {
    expect(warningsOf(list, null)).toEqual([]);
    expect(warningsOf(list, "nobody")).toEqual([]);
  });
});

describe("Plan trip: the vehicle types of the haulier picked (user council T16)", () => {
  const vehicles = [
    { code: "van", label: "Van" },
    { code: "solo_72", label: "Solo truck 7.2 m" },
    { code: "tautliner_136", label: "Tautliner 13.6 m" },
  ];

  it("offers the haulier's own types first, the others under their own heading", () => {
    expect(vehicleOptions(vehicles, ["tautliner_136", "van"])).toEqual([
      { label: "This haulier's vehicles", options: [{ value: "van", label: "Van" }, { value: "tautliner_136", label: "Tautliner 13.6 m" }] },
      { label: "Other types", options: [{ value: "solo_72", label: "Solo truck 7.2 m" }] },
    ]);
    expect(vehicleOptions(vehicles, ["van", "solo_72", "tautliner_136"])).toEqual([{ label: "This haulier's vehicles", options: vehicles.map((v) => ({ value: v.code, label: v.label })) }]);
  });

  it("offers them all as one list when the haulier lists none, or only types no longer offered", () => {
    const all = vehicles.map((v) => ({ value: v.code, label: v.label }));
    expect(vehicleOptions(vehicles, undefined)).toEqual(all);
    expect(vehicleOptions(vehicles, [])).toEqual(all);
    expect(vehicleOptions(vehicles, ["mega_136"])).toEqual(all);
  });

  it("warns, never refuses, when the type picked is not the haulier's", () => {
    expect(vehicleWarning(vehicles, ["van"], "solo_72")).toBe("Solo truck 7.2 m is not among the haulier's vehicles on its Trucking profile — check it can send one.");
    expect(vehicleWarning(vehicles, ["van"], "van")).toBe("");
    expect(vehicleWarning(vehicles, [], "solo_72")).toBe("");
    expect(vehicleWarning(vehicles, ["van"], null)).toBe("");
  });
});

describe("the haulier just taken off is not offered first again (Test Council S8-12)", () => {
  const off = takenOffBy([
    { haulierCustomerId: "hopi", at: "2026-11-27T13:01:00Z", summary: "HOPI taken off trip LCZ1 to swap the haulier" },
    { haulierCustomerId: "hopi", at: "2026-11-20T09:00:00Z", summary: "older" },
  ]);

  it("keeps the latest time per haulier", () => {
    expect(off.get("hopi")!.at).toBe("2026-11-27T13:01:00Z");
    expect(takenOffBy([]).size).toBe(0);
  });

  it("picks the engine's first candidate that was not taken off; nobody when all were", () => {
    expect(firstOffered(["hopi", "bravo", "cs"], off)).toBe("bravo");
    expect(firstOffered(["bravo", "hopi"], off)).toBe("bravo");
    expect(firstOffered(["hopi"], off)).toBeNull();
    expect(firstOffered(["hopi", "bravo"], new Map())).toBe("hopi");
    expect(firstOffered([], off)).toBeNull();
  });
});

describe("Plan trip: the choice it starts on (T1)", () => {
  const base = { choice: null, offered: null, candidates: 0, result: false, error: false, asked: true };

  it("falls back to the agreed price when the tariffs could not be read (AT 1010, PL 01-234)", () => {
    expect(planPicked({ ...base, error: true })).toBe(AGREED);
  });

  it("goes to the agreed price when the tariffs were not asked, and waits while they are read", () => {
    expect(planPicked({ ...base, asked: false })).toBe(AGREED);
    expect(planPicked(base)).toBeNull();
  });

  it("starts on the haulier offered, or the agreed price when none is priced; the user's own choice wins", () => {
    expect(planPicked({ ...base, result: true, candidates: 2, offered: "h2" })).toBe("h2");
    expect(planPicked({ ...base, result: true })).toBe(AGREED);
    expect(planPicked({ ...base, result: true, candidates: 2, offered: "h2", choice: AGREED })).toBe(AGREED);
  });
});

describe("Plan trip: the buy tariffs are asked for a CZ lane only (T1)", () => {
  const lane = (from: string, to: string) => ({ pickup: { country: from }, delivery: { country: to } });

  it("does not ask for a lane with a foreign end (a 5-digit DE 10115 would be priced as Czech)", () => {
    expect(tariffsPriceLane(lane("CZ", "DE"))).toBe(false);
    expect(tariffsPriceLane(lane("AT", "CZ"))).toBe(false);
    expect(tariffsPriceLane(lane("CZ", "CZ"))).toBe(true);
  });
});

describe("the agreed-price picker for dangerous goods (mock-test run system-28)", () => {
  const h = (customerId: string, status: "ok" | "warning" | "blocked", adrCapable: boolean) => ({ customerId, status, adrCapable });
  const list = [h("adr", "ok", true), h("plain", "ok", false), h("blocked-adr", "blocked", true), h("warned", "warning", false)];

  it("offers only the ADR-capable hauliers that are not blocked for an ADR load", () => {
    expect(offeredForLoad(list, true).map((x) => x.customerId)).toEqual(["adr"]);
  });

  it("offers every haulier that is not blocked otherwise", () => {
    expect(offeredForLoad(list, false).map((x) => x.customerId)).toEqual(["adr", "plain", "warned"]);
  });
});
