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

// Ready for the go (Owl Council 3, step 8): what must be true before a company's Trucking pilot starts.
const ready = (over: Partial<GoFacts> = {}): GoFacts => ({
  today: "2026-11-27",
  switch: {
    mode: "on",
    cutoverDay: "2027-01-11",
    pilot: [
      { name: "Jana", role: "user", gone: false },
      { name: "Petr", role: "user", gone: false },
      { name: "Eva", role: "manager", gone: false },
      { name: "Lukas", role: "admin", gone: false },
      { name: "Iva", role: "manager", gone: false, finance: true },
    ],
    finance: [{ name: "Iva", role: "manager", gone: false }],
  },
  hauliers: ["A", "B", "C", "D"].map((name) => ({ name, status: "ok" as const, firstIssue: "", inUse: true })),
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
  emailConfigured: true,
  fuelByIndex: true,
  fuelIndexSet: true,
  insuranceLists: [],
  linkRuns: [{ haulierName: "HOPI", runs: 5 }],
  ...over,
});
const stateOf = (f: GoFacts, key: string) => goChecklist(f).items.find((i) => i.key === key)!;

describe("ready for the go", () => {
  it("is ready when everything is set up, read for the cut-over day", () => {
    const list = goChecklist(ready());
    expect(list.day).toBe("2027-01-11");
    expect(list.ready).toBe(true);
    expect(list.items.every((i) => i.state === "ok")).toBe(true);
  });

  it("holds the go while the switch is off, the settings are not confirmed, the conditions are missing or no level is offered", () => {
    const off = goChecklist(ready({ switch: { mode: "off", cutoverDay: "", pilot: [] } }));
    expect(off.day).toBe("2026-11-27");
    expect(off.ready).toBe(false);
    expect(off.items.filter((i) => i.state === "todo").map((i) => i.key)).toEqual(["switch", "pilot", "finance"]);
    expect(stateOf(ready({ settings: { savedAt: null, savedBy: null } }), "settings")).toMatchObject({ state: "todo", detail: expect.stringContaining("8 % / 300 CZK") });
    expect(stateOf(ready({ carrierConditions: false }), "conditions").state).toBe("todo");
    expect(stateOf(ready({ activeServiceLevels: 0 }), "levels").state).toBe("todo");
    expect(stateOf(ready({ fuelIndexSet: false }), "fuel")).toMatchObject({ state: "todo", detail: expect.stringContaining("01/2027") });
    expect(goChecklist(ready({ fuelByIndex: false })).items.some((i) => i.key === "fuel")).toBe(false);
  });

  it("counts the pilot desk: nobody named or too few managers is to look at, and so is a person who is gone", () => {
    expect(stateOf(ready({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: [] } }), "pilot").state).toBe("warn");
    const oneManager = ready({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: [{ name: "Jana", role: "user", gone: false }, { name: "Petr", role: "user", gone: false }, { name: "Eva", role: "manager", gone: false }] } });
    expect(stateOf(oneManager, "pilot")).toMatchObject({ state: "warn", detail: "2 dispatchers and 1 managers named; the pilot is 2–3 dispatchers and 2 managers (D1, D8)." });
    const gone = ready();
    gone.switch.pilot.push({ name: "Karel", role: "", gone: true });
    expect(stateOf(gone, "pilot")).toMatchObject({ state: "warn", lines: ["Karel: no longer a user who can work in Trucking"] });
  });

  // Test Council X-Q2 (a): finance works on Trucking's own pages, which only pilot people open.
  it("holds the go until finance is named on the pilot list, and says when none of them is a manager", () => {
    expect(stateOf(ready(), "finance")).toMatchObject({ state: "ok", detail: "1 named for the finance work, 1 of them a manager." });
    // A manager who also does finance is still one of the desk's managers (Review 3, minor 6); a finance clerk is no dispatcher.
    expect(stateOf(ready(), "pilot")).toMatchObject({ state: "ok", detail: "2 dispatchers and 3 managers named." });
    const twoAndTwo = ready();
    twoAndTwo.switch.pilot = [
      { name: "Jana", role: "user", gone: false },
      { name: "Petr", role: "user", gone: false },
      { name: "Eva", role: "manager", gone: false },
      { name: "Iva", role: "manager", gone: false, finance: true },
      { name: "Ota", role: "user", gone: false, finance: true },
    ];
    expect(stateOf(twoAndTwo, "pilot")).toMatchObject({ state: "ok", detail: "2 dispatchers and 2 managers named." });
    const desk = ready().switch.pilot.filter((p) => !p.finance);
    const none = ready({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: desk, finance: [] } });
    expect(stateOf(none, "finance")).toMatchObject({ state: "todo", detail: expect.stringContaining("Nobody is named for the finance work") });
    expect(goChecklist(none).ready).toBe(false);
    const clerk = ready({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: desk, finance: [{ name: "Ota", role: "user", gone: false }] } });
    expect(stateOf(clerk, "finance")).toMatchObject({ state: "warn", detail: "1 named, none a manager: approving a payment, Mark paid and the Pohoda export are a manager's." });
    const gone = ready({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: desk, finance: [{ name: "Iva", role: "", gone: true }] } });
    expect(stateOf(gone, "finance")).toMatchObject({ state: "todo", lines: ["Iva: no longer a user who can work in Trucking"] });
  });

  it("counts the hauliers ready and names the others with their first issue; one not in use is left out", () => {
    const f = ready({
      hauliers: [
        { name: "A", status: "ok", firstIssue: "", inUse: true },
        { name: "B", status: "warning", firstIssue: "The VAT register has never been checked", inUse: true },
        { name: "C", status: "blocked", firstIssue: "Not approved by a manager yet", inUse: true },
        { name: "D", status: "ok", firstIssue: "", inUse: false },
      ],
    });
    expect(stateOf(f, "hauliers")).toMatchObject({ state: "warn", detail: expect.stringMatching(/^1 ready/), lines: ["B: The VAT register has never been checked", "C: Not approved by a manager yet"] });
    expect(stateOf(ready({ hauliers: [] }), "hauliers").state).toBe("todo");
  });

  it("counts the customers' lists valid on the day, and warns of a Standard list, buy prices or an Insurance line missing or set", () => {
    const f = ready({ contractLists: [{ name: "Alza FTL", binding: true }, { name: "Bosch FTL", binding: false }] });
    expect(stateOf(f, "customers")).toMatchObject({ state: "warn", lines: ["Bosch FTL: no version valid on 11.01.2027"] });
    expect(stateOf(ready({ contractLists: [] }), "customers").state).toBe("todo");
    // A pilot customer's sales owner off the pilot list will not see "contract list ends" (Test Council S12-Q3).
    const lists = [
      { name: "Alza FTL", binding: true, salesOwner: { name: "Eva Malá", onPilot: false } },
      { name: "Bosch FTL", binding: true, salesOwner: { name: "Jan Novák", onPilot: true } },
      { name: "Ceva FTL", binding: true, salesOwner: null },
    ];
    expect(stateOf(ready({ contractLists: lists }), "customers")).toMatchObject({
      state: "warn",
      lines: ['Alza FTL: the customer\'s sales owner Eva Malá is not on the pilot list and will not see the "contract list ends" warning - add them with the switch'],
    });
    expect(stateOf(ready({ contractLists: lists.slice(1) }), "customers")).toMatchObject({ state: "ok", lines: [] });
    expect(stateOf(ready({ standardSell: false }), "standard").state).toBe("warn");
    expect(stateOf(ready({ buyLists: 0 }), "buy").state).toBe("warn");
    expect(stateOf(ready({ insuranceLists: ["Alza FTL"] }), "insurance")).toMatchObject({ state: "warn", lines: ["Alza FTL"] });
    expect(stateOf(ready({ adrAdviser: false }), "adr").state).toBe("warn");
    expect(stateOf(ready({ emailConfigured: false }), "email").state).toBe("warn");
    // Only "todo" holds the go.
    expect(goChecklist(ready({ standardSell: false, buyLists: 0, adrAdviser: false, emailConfigured: false })).ready).toBe(true);
  });

  it("holds the go until one real haulier ran five orders end to end through the link", () => {
    expect(stateOf(ready({ linkRuns: [] }), "rehearsal")).toMatchObject({ state: "todo", detail: expect.stringMatching(/^No order has run/) });
    expect(stateOf(ready({ linkRuns: [{ haulierName: "HOPI", runs: 3 }, { haulierName: "NADOKO", runs: 1 }] }), "rehearsal")).toMatchObject({
      state: "todo",
      detail: "HOPI ran 3 of 5 orders end to end through the link: confirmed there, POD uploaded there and checked by our team.",
      lines: ["NADOKO: 1"],
    });
    expect(goChecklist(ready({ linkRuns: [{ haulierName: "HOPI", runs: 3 }] })).ready).toBe(false);
  });

  it("links only to pages the web app has: the Trucking settings page or a tab of the Trucking page", () => {
    const tabs = webTabKeys();
    expect(tabs).toContain("consignments");
    expect(existsSync(join(WEB_TRUCKING, "settings/page.tsx"))).toBe(true);
    const known = (href: string) => href === "/trucking/settings" || tabs.some((t) => href === `/trucking?tab=${t}`);
    const variants = [
      ready(),
      ready({ switch: { mode: "off", cutoverDay: "", pilot: [], finance: [] }, settings: { savedAt: null, savedBy: null }, carrierConditions: false, adrAdviser: false }),
      ready({ standardSell: false, buyLists: 0, activeServiceLevels: 0, insuranceLists: ["Alza FTL"], linkRuns: [], emailConfigured: false, hauliers: [] }),
    ];
    const hrefs = variants.flatMap((f) => goChecklist(f).items.map((i) => i.href)).filter((h): h is string => h !== null);
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.filter((h) => !known(h))).toEqual([]);
    expect(hrefs).toEqual(expect.arrayContaining(["/trucking?tab=hauliers", "/trucking?tab=tariffs", "/trucking?tab=trips"]));
  });

  it("cuts a long list of lines", () => {
    const many = ready({ hauliers: Array.from({ length: 15 }, (_, i) => ({ name: `H${i}`, status: "blocked" as const, firstIssue: "Blocked", inUse: true })) });
    const lines = stateOf(many, "hauliers").lines;
    expect(lines).toHaveLength(11);
    expect(lines.at(-1)).toBe("… and 5 more");
  });
});
