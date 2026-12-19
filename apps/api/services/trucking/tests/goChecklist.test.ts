import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { goChecklist, type GoFacts } from "../lib/goChecklist";

const WEB_TRUCKING = join(__dirname, "../../../../web/src/app/trucking");

/** The tabs of the web's Trucking page, read from its source (TRUCKING_TABS), so a tab renamed there fails here. */
function webTabKeys(): string[] {
  const source = readFileSync(join(WEB_TRUCKING, "_lib/tabs.ts"), "utf8");
  const tabs = source.slice(source.indexOf("export const TRUCKING_TABS"), source.indexOf("] as const"));
  return [...tabs.matchAll(/\bkey: "([^"]+)"/g)].map((m) => m[1]!);
}

// Ready for the go (Owl Council 3, step 8): what must be true before a company starts working in Trucking.
const ready = (over: Partial<GoFacts> = {}): GoFacts => ({
  today: "2026-11-27",
  contractLists: [
    { name: "Alza FTL", binding: true },
    { name: "Bosch FTL", binding: true },
  ],
  standardSell: true,
  buyLists: 3,
  activeServiceLevels: 5,
  settings: { savedAt: "2026-12-01T09:00:00.000Z", savedBy: "Head of road" },
  carrierConditions: true,
  adrAdviser: true,
  adrWaiting: [],
  emailConfigured: true,
  fuelByIndex: true,
  fuelIndexSet: true,
  insuranceLists: [],
  ...over,
});
const stateOf = (f: GoFacts, key: string) => goChecklist(f).items.find((i) => i.key === key)!;

describe("ready for the go", () => {
  it("is ready when everything is set up, read for today", () => {
    const list = goChecklist(ready());
    expect(list.ready).toBe(true);
    expect(list.items.every((i) => i.state === "ok")).toBe(true);
  });

  it("has no switch, pilot, finance, pilot-hauliers, sales-owner or rehearsal item", () => {
    const keys = goChecklist(ready()).items.map((i) => i.key);
    for (const gone of ["switch", "pilot", "finance", "hauliers", "rehearsal"]) expect(keys).not.toContain(gone);
    expect(keys).toEqual(["customers", "standard", "buy", "levels", "settings", "conditions", "adr", "email", "fuel", "insurance"]);
    const all = JSON.stringify(goChecklist(ready({ contractLists: [{ name: "Alza FTL", binding: false }], adrAdviser: false, insuranceLists: ["Alza FTL"] })));
    expect(all).not.toMatch(/pilot|switch|rehearsal|cut-over/i);
  });

  it("holds the go while the settings are not confirmed, the conditions are missing or no level is offered", () => {
    expect(stateOf(ready({ settings: { savedAt: null, savedBy: null } }), "settings")).toMatchObject({ state: "todo", detail: expect.stringContaining("8 % / 300 CZK") });
    expect(stateOf(ready({ carrierConditions: false }), "conditions").state).toBe("todo");
    expect(stateOf(ready({ activeServiceLevels: 0 }), "levels").state).toBe("todo");
    expect(stateOf(ready({ fuelIndexSet: false }), "fuel")).toMatchObject({ state: "todo", detail: expect.stringContaining("11/2026") });
    expect(goChecklist(ready({ fuelByIndex: false })).items.some((i) => i.key === "fuel")).toBe(false);
  });

  it("is ready on one customer's own list valid today, and holds the go while no customer has one", () => {
    const f = ready({ contractLists: [{ name: "Alza FTL", binding: true }, { name: "Bosch FTL", binding: false }] });
    expect(stateOf(f, "customers")).toMatchObject({ state: "ok", detail: "1 of 2 customer FTL price lists valid today.", lines: ["Bosch FTL: no version valid today"] });
    expect(stateOf(ready({ contractLists: [{ name: "Alza FTL", binding: true }] }), "customers").state).toBe("ok");
    expect(stateOf(ready({ contractLists: [{ name: "Bosch FTL", binding: false }] }), "customers")).toMatchObject({ state: "todo", lines: ["Bosch FTL: no version valid today"] });
    expect(stateOf(ready({ contractLists: [] }), "customers").state).toBe("todo");
    expect(goChecklist(ready({ contractLists: [] })).ready).toBe(false);
  });

  it("says customers without their own list are priced from the Standard list only while one is valid", () => {
    expect(stateOf(ready({ contractLists: [] }), "customers").detail).toMatch(/priced from the Standard list/);
    const noStandard = stateOf(ready({ contractLists: [], standardSell: false }), "customers").detail;
    expect(noStandard).not.toMatch(/priced from the Standard list/);
    expect(noStandard).toMatch(/by hand/);
  });

  it("turns the ADR adviser red while dangerous goods wait for their pick-up, and names them (Council Outlay 16, F1)", () => {
    const waiting = [
      { ref: "TCZ2026000059", pickupDate: "2026-12-21" },
      { ref: "TCZ2026000060", pickupDate: "2026-12-22" },
    ];
    const red = ready({ adrAdviser: false, adrWaiting: waiting });
    expect(stateOf(red, "adr")).toMatchObject({
      state: "todo",
      detail: "Not named, and 2 consignments with dangerous goods wait for pick-up: no ADR order can be sent until the adviser is named.",
      lines: ["TCZ2026000059: pick-up 21.12.2026", "TCZ2026000060: pick-up 22.12.2026"],
    });
    expect(goChecklist(red).ready).toBe(false);
    expect(stateOf(ready({ adrAdviser: false, adrWaiting: waiting.slice(0, 1) }), "adr").detail).toMatch(/^Not named, and 1 consignment with dangerous goods waits for pick-up/);
    // Named: nothing is said of them.
    expect(stateOf(ready({ adrWaiting: waiting }), "adr")).toMatchObject({ state: "ok", lines: [] });
  });

  it("warns of a Standard list, buy prices or an Insurance line missing or set", () => {
    expect(stateOf(ready({ standardSell: false }), "standard").state).toBe("warn");
    expect(stateOf(ready({ buyLists: 0 }), "buy").state).toBe("warn");
    expect(stateOf(ready({ insuranceLists: ["Alza FTL"] }), "insurance")).toMatchObject({ state: "warn", lines: ["Alza FTL"] });
    expect(stateOf(ready({ adrAdviser: false }), "adr")).toMatchObject({ state: "warn", detail: "Not named: no ADR order can be sent. Fine while no dangerous goods are carried (D28)." });
    expect(stateOf(ready({ emailConfigured: false }), "email").state).toBe("warn");
    // Only "todo" holds the go.
    expect(goChecklist(ready({ standardSell: false, buyLists: 0, adrAdviser: false, emailConfigured: false })).ready).toBe(true);
  });

  it("links only to pages the web app has: the Trucking settings page or a tab of the Trucking page", () => {
    const tabs = webTabKeys();
    expect(tabs).toContain("consignments");
    expect(existsSync(join(WEB_TRUCKING, "settings/page.tsx"))).toBe(true);
    const known = (href: string) => href === "/trucking/settings" || tabs.some((t) => href === `/trucking?tab=${t}`);
    const variants = [
      ready(),
      ready({ settings: { savedAt: null, savedBy: null }, carrierConditions: false, adrAdviser: false }),
      ready({ standardSell: false, buyLists: 0, activeServiceLevels: 0, insuranceLists: ["Alza FTL"], emailConfigured: false }),
    ];
    const hrefs = variants.flatMap((f) => goChecklist(f).items.map((i) => i.href)).filter((h): h is string => h !== null);
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((h) => !known(h))).toEqual([]);
    expect(hrefs).toEqual(expect.arrayContaining(["/trucking?tab=tariffs"]));
  });

  it("cuts a long list of lines", () => {
    const many = ready({ contractLists: Array.from({ length: 15 }, (_, i) => ({ name: `L${i}`, binding: false })) });
    const lines = stateOf(many, "customers").lines;
    expect(lines).toHaveLength(11);
    expect(lines.at(-1)).toBe("… and 5 more");
  });
});
