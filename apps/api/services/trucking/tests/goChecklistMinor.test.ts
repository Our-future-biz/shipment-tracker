import { describe, expect, it } from "vitest";
import { goChecklist, goDay, type GoFacts } from "../lib/goChecklist";

// Minor findings of the system-28 mock-test run on Ready for the go (TRC-0118, TRC-0139).
const facts = (over: Partial<GoFacts> = {}): GoFacts => ({
  today: "2027-02-03",
  switch: {
    mode: "on",
    cutoverDay: "2027-01-11",
    pilot: [{ name: "Iva", role: "manager", gone: false, finance: true }],
    finance: [{ name: "Iva", role: "manager", gone: false }],
  },
  hauliers: [],
  contractLists: [{ name: "Alza FTL", binding: false }],
  standardSell: false,
  buyLists: 0,
  activeServiceLevels: 1,
  settings: { savedAt: null, savedBy: null },
  carrierConditions: true,
  adrAdviser: true,
  emailConfigured: true,
  fuelByIndex: false,
  fuelIndexSet: false,
  insuranceLists: [],
  linkRuns: [],
  ...over,
});
const itemOf = (f: GoFacts, key: string) => goChecklist(f).items.find((i) => i.key === key)!;

describe("ready for the go after the cut-over day", () => {
  it("reads the lists for the cut-over day while it is ahead, and for today once it has passed", () => {
    expect(goDay("on", "2027-01-11", "2026-12-15")).toBe("2027-01-11");
    expect(goDay("on", "2027-01-11", "2027-01-11")).toBe("2027-01-11");
    expect(goDay("on", "2027-01-11", "2027-02-03")).toBe("2027-02-03");
    expect(goDay("on", "", "2027-02-03")).toBe("2027-02-03");
    expect(goDay("off", "2027-03-01", "2027-02-03")).toBe("2027-02-03");
  });

  it("says 'today' for the price lists once the day has passed, and still names the cut-over day on the switch", () => {
    const list = goChecklist(facts());
    expect(list.day).toBe("2027-02-03");
    expect(itemOf(facts(), "standard").detail).toContain("valid today");
    expect(itemOf(facts(), "customers").lines[0]).toBe("Alza FTL: no version valid today");
    expect(itemOf(facts(), "switch").detail).toBe("From 11.01.2027.");
  });

  it("still names the cut-over day while it is ahead", () => {
    const ahead = facts({ today: "2026-12-15" });
    expect(goChecklist(ahead).day).toBe("2027-01-11");
    expect(itemOf(ahead, "standard").detail).toContain("valid on 11.01.2027");
  });
});

describe("finance named", () => {
  it("points at the Finance picker of the Company switch card", () => {
    const none = facts({ switch: { mode: "on", cutoverDay: "2027-01-11", pilot: [{ name: "Iva", role: "manager", gone: false }], finance: [] } });
    const detail = itemOf(none, "finance").detail;
    expect(detail).toContain("Name them under Finance (of the pilot people) on the Company switch card.");
    expect(detail).not.toContain("Tick Finance");
  });
});
