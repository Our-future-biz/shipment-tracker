import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import type { OceanLayout, OceanSurcharge } from "../interfaces/interfaces";
import { convertOcean } from "../lib/oceanConvert";
import { parseOceanLayout, surchargeLimits, tidyOceanLayout } from "../lib/oceanLayout";
import { oceanEquipmentOf, rateOffer, surchargeApplies, surchargeUnits, type OceanContainer } from "../lib/oceanPricing";
import type { CellValue, Sheet } from "../lib/sheet";

const sheet = (name: string, rows: Record<number, Record<string, CellValue>>, currencies: Record<number, Record<string, string>> = {}): Sheet => {
  const map = new Map(Object.entries(rows).map(([r, cells]) => [Number(r), cells]));
  return { name, rowCount: Math.max(...map.keys()), rows: map, links: [], currencies: new Map(Object.entries(currencies).map(([r, c]) => [Number(r), c])) };
};

const DRY = [
  { column: "D", equipment: "20DC" as const, label: "20' Box" },
  { column: "E", equipment: "40DC" as const, label: "40' Box" },
  { column: "F", equipment: "40HC" as const, label: "40' HQ" },
];

// An OOCL-like file: direct calls with POL groups, wing ports via hubs with a fixed POL group, and
// an Intra Europe block whose currency is only in the cells' format.
const FAR_EAST = sheet("Far East", {
  10: { B: "POL", C: "POD", D: "20' Box", E: "40' Box", F: "40' HQ" },
  11: { B: "HAM / RTM", C: "Shanghai", D: 25, E: 25, F: 25 },
  12: { B: "HAM / RTM", C: "Nansha  ( in t/s via PKG/SIN)", D: 25, E: 25 },
  13: {},
  14: { B: "EBS Emergency Bunker Surcharge", C: "USD 70/TEU" },
  47: { B: "POD", C: "transshipment via", D: "20' Box", E: "40' Box" },
  48: { B: "Fuqing, Fuzhou, Fujian, China", C: "Kaohsiung", D: 150, E: 275 },
  49: { B: "Fuqing, Fuzhou, Fujian, China", C: "Ningbo", D: 250, E: 425, F: "TBA" },
  50: { B: "Busan, South Korea", C: "Ningbo", D: 0, E: 90 },
});
const EUROPE = sheet(
  "Intra Europe",
  {
    10: { B: "POL", C: "POD", D: "20' Box", E: "40' Box", F: "40' HQ" },
    11: { B: "HAM", C: "Piraeus", D: 535, E: 570, F: 570 },
    12: { B: "HAM / RTM / ANR", C: "Ashdod (via Piraeus)", D: 1125, E: 1325, F: 1325, H: "no DG cargo" },
  },
  { 11: { D: "EUR", E: "EUR", F: "EUR" }, 12: { D: "USD", E: "USD", F: "USD" } },
);

const LAYOUT: OceanLayout = parseOceanLayout({
  name: "OOCL Export FAK",
  validFrom: "2026-05-01",
  validTo: "2026-05-31",
  tables: [
    { label: "Far East direct calls", sheet: "Far East", headerRow: 10, firstDataRow: 11, lastDataRow: null, pol: "B", polFixed: null, pod: "C", via: null, currency: null, currencyFixed: "USD", prices: DRY, note: null, podCountries: ["CN", "KR"] },
    { label: "Far East wing ports", sheet: "Far East", headerRow: 47, firstDataRow: 48, lastDataRow: null, pol: null, polFixed: "HAM / RTM", pod: "B", via: "C", currency: null, currencyFixed: "USD", prices: DRY, note: null, podCountries: ["CN", "KR"] },
    { label: "Intra Europe", sheet: "Intra Europe", headerRow: 10, firstDataRow: 11, lastDataRow: null, pol: "B", polFixed: null, pod: "C", via: null, currency: null, currencyFixed: "EUR", prices: DRY, note: "H", podCountries: ["GR", "IL"] },
  ],
  portCodes: { HAM: "DEHAM", RTM: "NLRTM", ANR: "BEANR" },
  surcharges: [],
  conditions: [],
  links: [],
});

describe("convertOcean", () => {
  // The first table runs on into the wing ports: lastDataRow null, so it stops on its own at rows it cannot read.
  const layout = { ...LAYOUT, tables: [{ ...LAYOUT.tables[0]!, lastDataRow: 12 }, ...LAYOUT.tables.slice(1)] };
  const { rates, ports, findings } = convertOcean([FAR_EAST, EUROPE], layout);

  it("gives a rate per port of loading × port of discharge, with remarks in the note", () => {
    expect(rates.filter((r) => r.table === 0).map((r) => [r.polName, r.podName, r.prices, r.note])).toEqual([
      ["HAM", "Shanghai", { "20DC": 25, "40DC": 25, "40HC": 25 }, ""],
      ["RTM", "Shanghai", { "20DC": 25, "40DC": 25, "40HC": 25 }, ""],
      ["HAM", "Nansha", { "20DC": 25, "40DC": 25 }, "in t/s via PKG/SIN"],
      ["RTM", "Nansha", { "20DC": 25, "40DC": 25 }, "in t/s via PKG/SIN"],
    ]);
  });

  it("reads each transshipment option of a port, a fixed port of loading, and no price for text", () => {
    expect(rates.filter((r) => r.table === 1 && r.polName === "HAM").map((r) => [r.podName, r.via, r.prices])).toEqual([
      ["Fuqing", "Kaohsiung", { "20DC": 150, "40DC": 275 }],
      ["Fuqing", "Ningbo", { "20DC": 250, "40DC": 425 }],
      ["Busan", "Ningbo", { "40DC": 90 }],
    ]);
  });

  it("takes a row's currency from its cells' format before the table's", () => {
    expect(rates.filter((r) => r.table === 2).map((r) => [r.polName, r.podName, r.currency, r.note])).toEqual([
      ["HAM", "Piraeus", "EUR", ""],
      ["HAM", "Ashdod", "USD", "via Piraeus; no DG cargo"],
      ["RTM", "Ashdod", "USD", "via Piraeus; no DG cargo"],
      ["ANR", "Ashdod", "USD", "via Piraeus; no DG cargo"],
    ]);
  });

  it("lists each port name once with the country the file names and its table's countries", () => {
    expect(ports.find((p) => p.side === "pod" && p.name === "Fuqing")).toEqual({ side: "pod", name: "Fuqing", written: "Fuqing", countryHint: "CN", countries: ["CN", "KR"] });
    expect(ports.filter((p) => p.side === "pol").map((p) => p.name)).toEqual(["HAM", "RTM", "ANR"]);
  });

  it("stops approval for a price of 0 and warns of text where a price belongs", () => {
    expect(findings.map((f) => [f.level, f.code, f.rows])).toEqual([
      ["error", "price_not_positive", [50]],
      ["warning", "price_text", [49]],
      ["warning", "port_left_out", [48, 49]],
    ]);
  });

  it("refuses a row naming more port pairs than any tariff does, instead of multiplying them out", () => {
    const many = Array.from({ length: 11 }, (_, i) => `Port ${i}`).join(" / ");
    const wide = sheet("Far East", { 10: { B: "POL", C: "POD", D: "20' Box" }, 11: { B: many, C: many, D: 25 }, 12: { B: "HAM", C: "Shanghai", D: 30 } });
    const read = convertOcean([wide], { ...LAYOUT, tables: [LAYOUT.tables[0]!] });
    expect(read.rates.map((r) => r.rowNo)).toEqual([12]);
    expect(read.findings).toEqual([expect.objectContaining({ level: "error", code: "too_many_ports", rows: [11] })]);
  });
});

describe("convertOcean: currencies, ports of one name, checks", () => {
  const table = { ...LAYOUT.tables[0]!, note: "H", currency: null };
  const read = (rows: Record<number, Record<string, CellValue>>, over: Partial<OceanLayout["tables"][number]> = {}, formats: Record<number, Record<string, string>> = {}) =>
    convertOcean([sheet("Far East", { 10: { B: "POL", C: "POD" }, ...rows }, formats)], { ...LAYOUT, tables: [{ ...table, ...over }] });
  const codes = (r: ReturnType<typeof read>) => r.findings.map((f) => [f.level, f.code, f.rows]);

  it("keeps each price in its own currency: written with it, its format's, else the table's", () => {
    const read1 = read(
      { 11: { B: "HAM", C: "Shanghai", D: "735 EUR", E: 1110, F: 1200 }, 12: { B: "HAM", C: "Busan", D: "USD 730", E: 900 } },
      {},
      { 11: { E: "CHF" } },
    );
    expect(read1.rates.map((r) => [r.currency, r.prices, r.currencies])).toEqual([
      ["EUR", { "20DC": 735, "40DC": 1110, "40HC": 1200 }, { "40DC": "CHF", "40HC": "USD" }],
      ["USD", { "20DC": 730, "40DC": 900 }, undefined],
    ]);
    expect(codes(read1)).toEqual([["warning", "currencies_mixed", [11]]]);
  });

  it("takes a currency column before the cells' format", () => {
    const { rates } = read({ 11: { B: "HAM", C: "Shanghai", D: 735, E: 900, G: "€" } }, { currency: "G" }, { 11: { D: "USD" } });
    expect(rates.map((r) => [r.currency, r.currencies])).toEqual([["EUR", undefined]]);
  });

  it("keeps ports of one name in two countries apart, each named with its own", () => {
    const { rates, ports } = read({ 11: { B: "HAM", C: "Tripoli, Lebanon", D: 1100 }, 12: { B: "HAM", C: "Tripoli, Libya", D: 2300 }, 13: { B: "HAM", C: "Tripoli", D: 5 } }, { podCountries: [] });
    expect(rates.map((r) => [r.podName, r.prices["20DC"]])).toEqual([["Tripoli, Lebanon", 1100], ["Tripoli, Libya", 2300], ["Tripoli", 5]]);
    expect(ports.filter((p) => p.side === "pod").map((p) => [p.name, p.written, p.countryHint]).sort()).toEqual([
      ["Tripoli, Lebanon", "Tripoli", "LB"],
      ["Tripoli, Libya", "Tripoli", "LY"],
      ["Tripoli", "Tripoli", null],
    ]);
    // Named with its country only on one row: one port still, with the country known.
    const same = read({ 11: { B: "HAM", C: "Busan", D: 1 }, 12: { B: "RTM", C: "Busan, South Korea", D: 2 } });
    expect(same.ports.filter((p) => p.side === "pod")).toEqual([expect.objectContaining({ name: "Busan", countryHint: "KR" })]);
  });

  it("tells ports of one name apart by the only country of their tables", () => {
    const file = sheet("Far East", { 10: { B: "POL", C: "POD" }, 11: { B: "HAM", C: "Tripoli", D: 1 }, 12: { B: "HAM", C: "Tripoli", D: 2 } });
    const { rates } = convertOcean([file], { ...LAYOUT, tables: [{ ...table, lastDataRow: 11, podCountries: ["LB"] }, { ...table, firstDataRow: 12, podCountries: ["LY"] }] });
    expect(rates.map((r) => r.podName)).toEqual(["Tripoli, Lebanon", "Tripoli, Libya"]);
  });

  it.each([[["MX"], ["PA"], ["MX", "PA"]], [["MX", "PA"], ["MX", "PA", "CO"], []]])("names no two ports the same, whatever countries their tables have (%#)", (...countries) => {
    const rows = Object.fromEntries(countries.map((_, i) => [11 + i, { B: "HAM", C: "Manzanillo", D: 100 + i }]));
    const { rates, ports } = convertOcean([sheet("Far East", { 10: { B: "POL", C: "POD" }, ...rows })], {
      ...LAYOUT,
      tables: countries.map((podCountries, i) => ({ ...table, firstDataRow: 11 + i, lastDataRow: 11 + i, podCountries })),
    });
    const names = ports.filter((p) => p.side === "pod").map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    expect(rates).toHaveLength(3);
    for (const r of rates) expect(names).toContain(r.podName);
  });

  it("stops approval for a surcharge in a currency the app cannot convert, and reads RMB as CNY", () => {
    const surcharge = (currency: string) => parseOceanLayout(tidyOceanLayout({ ...LAYOUT, surcharges: [{ code: "THC", name: "Terminal handling", amount: 100, currency, basis: "container" }] })).surcharges[0]!;
    const found = (currency: string) => convertOcean([sheet("Far East", { 10: { B: "POL", C: "POD" }, 11: { B: "HAM", C: "Shanghai", D: 1 } })], { ...LAYOUT, tables: [table], surcharges: [surcharge(currency)] }).findings.filter((f) => f.code === "surcharge_currency");
    expect(found("EGP")).toEqual([expect.objectContaining({ level: "error", message: expect.stringContaining("EGP") })]);
    // Not in ČNB's daily fixing (AED), or no longer (BGN): no rate to convert it with.
    expect(found("AED")).toEqual([expect.objectContaining({ level: "error", message: expect.stringContaining("AED") })]);
    expect(found("BGN")).toEqual([expect.objectContaining({ level: "error", message: expect.stringContaining("BGN") })]);
    expect(surcharge("RMB").currency).toBe("CNY");
    expect(found("RMB")).toEqual([]);
  });

  it("says that a row with every price on request is left out, but not a heading without prices", () => {
    expect(codes(read({ 11: { B: "HAM", C: "Shanghai", D: 1 }, 12: { B: "HAM", C: "Busan", D: "on request", E: "on request" }, 13: { C: "Japan" } }))).toEqual([["warning", "rate_without_price", [12]]]);
  });

  it("warns of a route priced twice for the same container, not of one for another container or with another remark", () => {
    const rows = { 11: { B: "HAM", C: "Shanghai", D: 1 }, 12: { B: "HAM / RTM", C: "Shanghai", D: 2 }, 13: { B: "HAM", C: "Shanghai", E: 3 }, 14: { B: "HAM", C: "Shanghai", D: 4, H: "no DG" } };
    expect(codes(read(rows))).toEqual([["warning", "duplicate_rate", [12]]]);
  });

  it("reads a separator before three digits by the table's other prices, and says how", () => {
    const shown = read({ 11: { B: "HAM", C: "Shanghai", D: "1.110", E: "1.250,50" } });
    expect(shown.rates[0]!.prices).toEqual({ "20DC": 1110, "40DC": 1250.5 });
    expect(shown.findings).toEqual([expect.objectContaining({ code: "price_ambiguous", message: expect.stringContaining("as thousands") })]);
    const comma = read({ 11: { B: "HAM", C: "Shanghai", D: "1,110", E: "946,50" } });
    expect(comma.rates[0]!.prices).toEqual({ "20DC": 1110, "40DC": 946.5 });
    expect(codes(read({ 11: { B: "HAM", C: "Shanghai", D: "1,110" } }))).toEqual([["warning", "price_ambiguous", [11]]]);
  });

  it("warns of prices crossed out or commented in the file", () => {
    const marked = { ...sheet("Far East", { 11: { B: "HAM", C: "Shanghai", D: 1, E: 2 } }), crossedOut: new Map([[11, new Set(["D"])]]), commented: new Map([[11, new Set(["E"])]]) };
    const { findings: marks } = convertOcean([marked], { ...LAYOUT, tables: [table] });
    expect(marks.map((f) => [f.level, f.code, f.column])).toEqual([["warning", "price_crossed_out", "D"], ["warning", "price_comment", "E"]]);
  });

  it("stops approval without a start date and warns of no end date", () => {
    const { findings: checks } = convertOcean([sheet("Far East", { 11: { B: "HAM", C: "Shanghai", D: 1 } })], { ...LAYOUT, validFrom: null, validTo: null, tables: [table] });
    expect(checks.map((f) => [f.level, f.code])).toEqual([["error", "validity_missing"], ["warning", "no_end_date"]]);
  });
});

describe("a refused layout", () => {
  const [table] = LAYOUT.tables;
  const surcharge = { name: "Booking fee", code: "BKF", amount: 25, currency: "EUR", basis: "bl", equipment: [], tables: [], countries: [], exceptCountries: [], ports: [], exceptPorts: [], condition: "always", charge: "other" };
  it.each([
    [{ tables: [{ ...table, via: "9" }] }, "Table 1: Via column must be a column letter"],
    [{ tables: [{ ...table, prices: [{ ...table!.prices[0], column: "9" }] }] }, "Table 1: Price 1 column must be a column letter"],
    [{ tables: [{ ...table, firstDataRow: table!.headerRow }] }, "Table 1: First rate row must come after the headings row"],
    [{ surcharges: [{ ...surcharge, amount: -1 }] }, "Surcharge 1: Amount "],
    [{ surcharges: [{ ...surcharge, tables: [9] }] }, "Surcharges name a rate table the layout does not have"],
    [{ links: [{ label: "x", url: "nonsense" }] }, "Link 1 address "],
    [{ portCodes: { HAM: "X" } }, "Port codes: HAM must be a UN/LOCODE"],
    [{ validFrom: "2026-05-02", validTo: "2026-05-01" }, "Valid to is before Valid from"],
  ])("names the field as the form does (%#)", (over, says) => {
    expect(() => parseOceanLayout({ ...LAYOUT, ...over })).toThrow(expect.objectContaining({ message: expect.stringContaining(`The tariff layout is not usable: ${says}`) }));
  });
});

describe("tidyOceanLayout", () => {
  const fee = { name: "Booking fee", code: "BKF", amount: 25, currency: "EUR", basis: "bl" };
  const tidied = (surcharges: object[]) => parseOceanLayout(tidyOceanLayout({ ...LAYOUT, surcharges })).surcharges;

  it("keeps a surcharge's limit written by name: a country as its code, a port or an unknown one noted in its name", () => {
    expect(tidied([{ ...fee, ports: ["NGAPP", "Tin Can"], countries: ["China", "UK", "Middle East"] }])).toEqual([
      expect.objectContaining({ ports: ["NGAPP"], countries: ["CN", "GB"], name: "Booking fee [only for ports: Tin Can] [only for countries: Middle East]" }),
    ]);
    expect(surchargeLimits("Booking fee [only for ports: Tin Can; Busan] [not for countries: Atlantis]")).toEqual({ name: "Booking fee", unread: { ports: ["Tin Can", "Busan"], exceptCountries: ["Atlantis"] } });
    expect(surchargeLimits("EBS [2026]")).toEqual({ name: "EBS [2026]", unread: {} });
  });

  it("cuts no surcharge and no term off", () => {
    expect(tidied(Array.from({ length: 75 }, () => fee))).toHaveLength(75);
    const conditions = Array.from({ length: 55 }, (_, i) => `Term ${i}`);
    expect(parseOceanLayout(tidyOceanLayout({ ...LAYOUT, conditions })).conditions).toHaveLength(55);
    const many = parseOceanLayout(tidyOceanLayout({ ...LAYOUT, conditions: Array.from({ length: 201 }, (_, i) => `Term ${i}`) })).conditions;
    expect(many.slice(-2)).toEqual(["Term 198", "2 more conditions are not listed here: see the tariff file"]);
  });

  it("refuses a country code that does not exist", () => {
    expect(() => parseOceanLayout({ ...LAYOUT, tables: [{ ...LAYOUT.tables[0], podCountries: ["XX"] }] })).toThrow(expect.objectContaining({ message: expect.stringContaining("Table 1: Port of Discharge countries") }));
  });

  it("fills what the AI left out and drops codes that are no UN/LOCODE", () => {
    const layout = parseOceanLayout(
      tidyOceanLayout({
        ...LAYOUT,
        name: "",
        portCodes: { HAM: "deham", XXX: "Hamburg" },
        tables: [{ ...LAYOUT.tables[0], note: undefined, podCountries: undefined, via: undefined }],
        surcharges: [{ name: "EBS", code: "EBS", amount: 70, currency: "usd", basis: "teu", ports: ["NGAPP", "Lagos"] }],
      }),
    );
    expect(layout.name).toBe("Ocean tariff");
    expect(layout.portCodes).toEqual({ HAM: "DEHAM" });
    expect(layout.tables[0]).toMatchObject({ note: null, via: null, podCountries: [] });
    expect(layout.surcharges[0]).toMatchObject({ currency: "USD", equipment: [], tables: [], condition: "always", charge: "other", ports: ["NGAPP"], name: "EBS [only for ports: Lagos]" });
  });

  it("refuses a table without ports of loading or currency, and a surcharge for a table that is not there", () => {
    const bad = (change: object) => () => parseOceanLayout({ ...LAYOUT, ...change });
    expect(bad({ tables: [{ ...LAYOUT.tables[0], pol: null, polFixed: null }] })).toThrow(
      expect.objectContaining({ message: "The tariff layout is not usable: Table 1: Port of Loading column is missing: say which column holds the Ports of Loading, or what they are" }),
    );
    expect(bad({ tables: [{ ...LAYOUT.tables[0], pod: "C9" }] })).toThrow(expect.objectContaining({ message: "The tariff layout is not usable: Table 1: Port of Discharge column must be a column letter, e.g. C" }));
    expect(bad({ tables: [{ ...LAYOUT.tables[0], currencyFixed: null }] })).toThrow(expect.objectContaining({ message: expect.stringContaining("Table 1: Currency column") }));
    const ebs = { name: "EBS", code: "EBS", amount: 70, currency: "USD", basis: "teu", equipment: [], tables: [9], countries: [], exceptCountries: [], ports: [], exceptPorts: [], condition: "always", charge: "fcl_baf" };
    expect(bad({ surcharges: [ebs] })).toThrow(expect.objectContaining({ message: expect.stringContaining("Surcharges name a rate table") }));
    expect(bad({ surcharges: [{ ...ebs, tables: [0], countries: ["China"] }] })).toThrow(
      expect.objectContaining({ message: "The tariff layout is not usable: Surcharge 1: Only for Port of Discharge countries must be a country code, e.g. CN" }),
    );
  });

  it("refuses rows past the end of any sheet and a port key longer than any tariff's", () => {
    const bad = (change: object) => () => parseOceanLayout({ ...LAYOUT, ...change });
    expect(bad({ tables: [{ ...LAYOUT.tables[0], lastDataRow: 2_000_000 }] })).toThrow(expect.objectContaining({ message: expect.stringContaining("Table 1: Last rate row") }));
    const portCodes = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`P${i}`, "DEHAM"]));
    expect(bad({ portCodes })).toThrow(expect.objectContaining({ message: expect.stringContaining("Port codes list more than 300") }));
    expect(Object.keys(parseOceanLayout(tidyOceanLayout({ ...LAYOUT, portCodes })).portCodes)).toHaveLength(300);
  });
});

const surcharge = (over: Partial<OceanSurcharge>): OceanSurcharge => ({
  name: "EBS Emergency Bunker Surcharge",
  code: "EBS",
  amount: 70,
  currency: "USD",
  basis: "teu",
  equipment: ["dry"],
  tables: [0, 1],
  countries: [],
  exceptCountries: ["TW"],
  ports: [],
  exceptPorts: [],
  condition: "always",
  charge: "fcl_baf",
  ...over,
});

describe("pricing a rate", () => {
  const containers: OceanContainer[] = [
    { type: "20' DC", qty: 1, equipment: "20DC", index: 0 },
    { type: "40' HC", qty: 2, equipment: "40HC", index: 2 },
  ];
  const ctx = { table: 0, podCode: "CNSHA", dangerous: false };

  it("knows the quote's container types", () => {
    expect(["20' DC", "40' GP", "40' HC", "20' RF", "40' HRF", "40' OT", "45' HQ"].map(oceanEquipmentOf)).toEqual(["20DC", "40DC", "40HC", "20RF", "40RF", null, null]);
  });

  it("counts a surcharge's units: TEU (a 40' is 2), containers, or 1 per B/L; only of its equipment", () => {
    expect(surchargeUnits(surcharge({}), containers)).toBe(5);
    expect(surchargeUnits(surcharge({ basis: "container" }), containers)).toBe(3);
    expect(surchargeUnits(surcharge({ basis: "bl" }), containers)).toBe(1);
    expect(surchargeUnits(surcharge({ equipment: ["reefer"] }), containers)).toBe(0);
  });

  it("adds a surcharge only to its tables, countries and ports, and only when its condition holds", () => {
    expect(surchargeApplies(surcharge({}), ctx)).toBe("yes");
    expect(surchargeApplies(surcharge({}), { ...ctx, table: 2 })).toBe("no");
    expect(surchargeApplies(surcharge({}), { ...ctx, podCode: "TWKHH" })).toBe("no");
    expect(surchargeApplies(surcharge({ ports: ["NGAPP"] }), ctx)).toBe("no");
    expect(surchargeApplies(surcharge({ condition: "dangerous" }), ctx)).toBe("no");
    expect(surchargeApplies(surcharge({ condition: "dangerous" }), { ...ctx, dangerous: true })).toBe("yes");
    expect(surchargeApplies(surcharge({ condition: "manual_booking" }), ctx)).toBe("manual");
  });

  it("finds a port of discharge by either of its codes: the carrier code and its port's (review of user council step 3, M2)", () => {
    // The quote on CNSHA, the surcharge written for CNSGH, and the other way round.
    expect(surchargeApplies(surcharge({ ports: ["CNSGH"] }), ctx)).toBe("yes");
    expect(surchargeApplies(surcharge({ ports: ["CNSHA"] }), { ...ctx, podCode: "CNSGH" })).toBe("yes");
    expect(surchargeApplies(surcharge({ exceptPorts: ["CNSGH"] }), ctx)).toBe("no");
    expect(surchargeApplies(surcharge({ exceptPorts: ["CNSHA"] }), { ...ctx, podCode: "CNSGH" })).toBe("no");
    // Another Shanghai code (CNSHG "Shanghai Pt") is no twin.
    expect(surchargeApplies(surcharge({ ports: ["CNSHG"] }), ctx)).toBe("no");
  });

  it("prices every container, adds the surcharges and totals each currency", () => {
    const offer = rateOffer({ prices: { "20DC": 25, "40HC": 30 }, currency: "USD" }, containers, [surcharge({}), surcharge({ name: "AMS", code: "AMS", amount: 25, currency: "EUR", basis: "bl", equipment: [], charge: "ams_ens" }), surcharge({ name: "DOC", code: "DOC", amount: 75, currency: "EUR", basis: "bl", equipment: [], condition: "manual_booking" })], ctx);
    expect(offer).toEqual({
      ok: true,
      lines: [
        { type: "20' DC", qty: 1, equipment: "20DC", index: 0, price: 25, amount: 25, currency: "USD" },
        { type: "40' HC", qty: 2, equipment: "40HC", index: 2, price: 30, amount: 60, currency: "USD" },
      ],
      currency: "USD",
      freight: 85,
      surcharges: [
        { name: "EBS Emergency Bunker Surcharge", code: "EBS", charge: "fcl_baf", basis: "teu", units: 5, rate: 70, total: 350, currency: "USD" },
        { name: "AMS", code: "AMS", charge: "ams_ens", basis: "bl", units: 1, rate: 25, total: 25, currency: "EUR" },
      ],
      manual: ["DOC"],
      totals: [
        { currency: "USD", amount: 435 },
        { currency: "EUR", amount: 25 },
      ],
    });
  });

  it("adds up each currency by itself when containers are priced in several", () => {
    const rate = { prices: { "20DC": 700, "40HC": 1110 }, currency: "USD", currencies: { "40HC": "EUR" } };
    const offer = rateOffer(rate, containers, [], ctx);
    expect(offer).toMatchObject({ currency: "USD", freight: 700, totals: [{ currency: "USD", amount: 700 }, { currency: "EUR", amount: 2220 }] });
    // Only the container in the other currency: that is the offer's.
    expect(rateOffer(rate, [containers[1]!], [], ctx)).toMatchObject({ currency: "EUR", freight: 2220, totals: [{ currency: "EUR", amount: 2220 }] });
  });

  it("names the first container a rate has no price for", () => {
    expect(rateOffer({ prices: { "20DC": 25 }, currency: "USD" }, containers, [], ctx)).toEqual({ ok: false, missing: "40' HC" });
  });
});
