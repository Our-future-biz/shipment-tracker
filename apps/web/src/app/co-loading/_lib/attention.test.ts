import { describe, expect, it } from "vitest";
import type { BoxUtilization } from "./boxUtilization";
import { byCutoff, closingWarning, freeWords, lateSailingsFlag, linkScreeningWarning, onTheWater, sailingAttention, sailingListAttention, sailingPageAttention, sailingsAhead, serviceAttention, shipmentScreeningMark, shipmentScreeningMarks, tickedScreeningRead, tickedScreenings, waterAttention } from "./attention";

const TODAY = "2026-11-24";
const meter = (pct: number, state: "room" | "nearly_full" | "over" | "beyond" = "room") => ({ pct, state });
const fill = (more = {}) => ({ volume: meter(40), weight: meter(30), fullPct: 40, shipments: 3, missing: 0, ...more });
const sailing = (more = {}) => ({ cutoffDate: "2026-12-03", departureDate: "2026-12-10", fill: fill(), cancelled: 0, dangerous: 0, ...more });
const texts = (flags: { text: string }[]) => flags.map((f) => f.text);

describe("what needs a look on a sailing (Council Outlay 14, A7)", () => {
  it("is nothing on a sailing in good order, and nothing on one that has left", () => {
    expect(sailingAttention(sailing(), TODAY)).toEqual([]);
    expect(sailingAttention(sailing({ cutoffDate: "2026-11-10", departureDate: "2026-11-19", stage: "departed", fill: fill({ missing: 2 }) }), TODAY)).toEqual([]);
  });

  it("says first that a sailing is late, and keeps its other marks until it is set to Departed (CO31-0569, CO31-0717)", () => {
    const late = sailing({ cutoffDate: "2026-11-10", departureDate: "2026-11-19", fill: fill({ volume: meter(104, "over"), missing: 2 }), dangerous: 1, cancelled: 1, notTold: 1, screening: { unscreened: 2, hits: 1 } });
    expect(texts(sailingAttention(late, TODAY, false))).toEqual([
      "Departure date passed, still open",
      "1 party matched in screening",
      "Over the limit",
      "Cut-off passed 14 days ago",
      "2 without weight or volume",
      "1 dangerous shipment",
      "2 parties not screened",
      "No box costs yet",
      "1 cancelled shipment still linked",
      "1 shipment not told",
    ]);
    // Set to Departed, it shows what a left one does.
    expect(texts(sailingAttention({ ...late, stage: "departed" }, TODAY, false))).toEqual(["1 party matched in screening", "1 shipment not told"]);
  });

  it("judges one with no departure date by its cut-off, and says so (CO31-0572)", () => {
    expect(texts(sailingAttention(sailing({ cutoffDate: "2026-11-21", departureDate: null, dangerous: 1 }), TODAY))).toEqual(["Cut-off passed 3 days ago, still open", "1 dangerous shipment", "No departure date"]);
    expect(texts(sailingAttention(sailing({ cutoffDate: "2026-11-23", departureDate: null, stage: "closed" }), TODAY))).toEqual(["Cut-off passed yesterday, still closed for cargo", "No departure date"]);
  });

  it("marks a cut-off amber from 3 days before, and once passed while the sailing is Open", () => {
    expect(sailingAttention(sailing({ cutoffDate: "2026-11-26" }), TODAY)).toEqual([{ key: "cutoff", tone: "amber", text: "Cut-off in 2 days" }]);
    expect(sailingAttention(sailing({ cutoffDate: TODAY }), TODAY)).toEqual([{ key: "cutoff", tone: "amber", text: "Cut-off today" }]);
    expect(sailingAttention(sailing({ cutoffDate: "2026-11-21" }), TODAY)).toEqual([{ key: "cutoff", tone: "amber", text: "Cut-off passed 3 days ago" }]);
    expect(sailingAttention(sailing({ cutoffDate: "2026-11-28" }), TODAY)).toEqual([]);
  });

  it("counts the cargo not in the hub as the cut-off comes, red once it has passed with some missing (Council Outlay 19, K6)", () => {
    const at = (cutoffDate: string, missing: number, more = {}) => sailingAttention(sailing({ cutoffDate, inHub: { missing, of: 9 }, ...more }), TODAY);
    expect(at("2026-11-25", 3)).toEqual([{ key: "cutoff", tone: "amber", text: "Cut-off tomorrow · 3 of 9 not in the hub", missing: true }]);
    expect(at("2026-11-25", 0)).toEqual([{ key: "cutoff", tone: "amber", text: "Cut-off tomorrow · all in the hub" }]);
    const passed = { key: "cutoff", tone: "red", text: "Cut-off passed yesterday · 3 of 9 not in the hub", missing: true };
    expect([at("2026-11-23", 3), at("2026-11-23", 3, { stage: "closed" })]).toEqual([[passed], [passed]]);
    expect(at("2026-11-23", 0, { stage: "closed" })).toEqual([]);
    // Late by this very cut-off, which is said already: only the cargo is added.
    expect(texts(at("2026-11-23", 3, { departureDate: null }))).toEqual(["Cut-off passed yesterday, still open", "3 of 9 not in the hub", "No departure date"]);
  });

  it("names the handling agent's bookings that wait, on the sailing and on its service (Council Outlay 19, K4)", () => {
    expect(texts(sailingAttention(sailing({ fill: fill({ waiting: 2 }) }), TODAY))).toEqual(["2 agent bookings to answer"]);
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 0, agentWaiting: 1 }, 1))).toEqual(["Handling agent waits for 1 answer"]);
  });

  it("says nothing of a cut-off that has passed once the sailing is Closed for cargo (CO31-0560)", () => {
    expect(sailingAttention(sailing({ cutoffDate: "2026-11-21", stage: "closed" }), TODAY)).toEqual([]);
    // One still ahead is said as before.
    expect(texts(sailingAttention(sailing({ cutoffDate: "2026-11-26", stage: "closed" }), TODAY))).toEqual(["Cut-off in 2 days"]);
  });

  it("says what the box holds that wants a look, the most pressing first", () => {
    const flags = sailingAttention(sailing({ cutoffDate: "2026-11-25", departureDate: null, fill: fill({ weight: meter(104, "over"), missing: 4 }), cancelled: 1, dangerous: 2 }), TODAY);
    expect(texts(flags)).toEqual(["Over the limit", "Cut-off tomorrow", "4 without weight or volume", "2 dangerous shipments", "1 cancelled shipment still linked", "No departure date"]);
    expect(flags.map((f) => f.tone)).toEqual(["red", "amber", "amber", "amber", "slate", "slate"]);
  });

  it("tells managers of missing box costs only close to departure, and nobody else ever", () => {
    const soon = sailing({ cutoffDate: null, departureDate: "2026-11-27" });
    expect(texts(sailingAttention(soon, TODAY, false))).toEqual(["No box costs yet"]);
    expect(sailingAttention(soon, TODAY, true)).toEqual([]);
    expect(sailingAttention(soon, TODAY)).toEqual([]);
    expect(sailingAttention(sailing({ cutoffDate: null, departureDate: "2026-11-28" }), TODAY, false)).toEqual([]);
    expect(sailingAttention(sailing({ cutoffDate: null, departureDate: null }), TODAY, false).map((f) => f.key)).toEqual(["departure"]);
  });
});

describe("what needs a look on a service", () => {
  it("names waiting shipments, and a weekly service with no sailing ahead", () => {
    expect(serviceAttention({ frequency: "weekly", waiting: 0 }, 2)).toEqual([]);
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 3 }, 1))).toEqual(["3 waiting for a sailing"]);
    // How much waits, from the typed totals (Council Outlay 19, K7).
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 3, waitingCbm: 12.44, waitingKg: 3400 }, 1))).toEqual(["3 waiting for a sailing · 12.4 cbm, 3,400 kg"]);
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 3, waitingCbm: 0, waitingKg: 800 }, 1))).toEqual(["3 waiting for a sailing · 800 kg"]);
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 0 }, 0))).toEqual(["No sailing ahead"]);
    expect(serviceAttention({ frequency: "bi_weekly", waiting: 2 }, 0).map((f) => [f.text, f.tone])).toEqual([["No sailing ahead", "amber"], ["2 waiting for a sailing", "amber"]]);
  });

  it("leaves a service that sails as needed alone until something waits", () => {
    expect(serviceAttention({ frequency: "ad_hoc", waiting: 0 }, 0)).toEqual([]);
    expect(texts(serviceAttention({ frequency: "ad_hoc", waiting: 1 }, 0))).toEqual(["No sailing ahead", "1 waiting for a sailing"]);
  });
});

describe("a late sailing is not a sailing ahead (Co-Loading medium fault 9)", () => {
  const week = (vessel: string, departureDate: string | null, stage = "open") => ({ vessel, voyage: "", departureDate, stage });

  it("leaves out the ones past their departure date still Open or Closed for cargo, so 'No sailing ahead' shows", () => {
    const sailings = [week("WEEK 46", "2026-11-20"), week("WEEK 47", "2026-11-23", "closed"), week("WEEK 48", TODAY), week("WEEK 49", null)];
    expect(sailingsAhead(sailings, TODAY).map((s) => s.vessel)).toEqual(["WEEK 48", "WEEK 49"]);
    expect(texts(serviceAttention({ frequency: "weekly", waiting: 2 }, sailingsAhead(sailings.slice(0, 2), TODAY).length))).toEqual(["No sailing ahead", "2 waiting for a sailing"]);
  });

  it("still marks them on the service's tile", () => {
    expect(lateSailingsFlag([week("WEEK 47", "2026-11-23"), week("WEEK 48", "2026-12-01")], TODAY)).toEqual([{ key: "late", tone: "red", text: "WEEK 47: departure date passed" }]);
    expect(texts(lateSailingsFlag([week("WEEK 46", "2026-11-20"), week("WEEK 47", "2026-11-23", "closed")], TODAY))).toEqual(["2 sailings past their departure date"]);
    expect(lateSailingsFlag([week("WEEK 48", "2026-12-01")], TODAY)).toEqual([]);
  });

  it("takes one with no departure date as late once its cut-off has passed (CO31-0572)", () => {
    const undated = (vessel: string, cutoffDate: string | null) => ({ ...week(vessel, null), cutoffDate });
    const late = undated("WEEK 40", "2026-10-01");
    expect(sailingsAhead([late, undated("WEEK 48", TODAY), undated("WEEK 49", null)], TODAY).map((s) => s.vessel)).toEqual(["WEEK 48", "WEEK 49"]);
    expect(texts(lateSailingsFlag([late], TODAY))).toEqual(["WEEK 40: cut-off passed"]);
    expect(texts(lateSailingsFlag([late, undated("WEEK 41", "2026-10-08")], TODAY))).toEqual(["2 sailings past their cut-off"]);
    expect(texts(lateSailingsFlag([late, week("WEEK 47", "2026-11-23")], TODAY))).toEqual(["2 sailings past their departure date or cut-off"]);
  });
});

describe("closing a service with work under way (Co-Loading medium fault 3)", () => {
  const at = (vessel: string, stage: string) => ({ vessel, voyage: "", stage });

  it("names the sailings still Open or Closed for cargo and those on the water", () => {
    expect(closingWarning([at("WEEK 52", "open"), at("WEEK 51", "closed"), at("WEEK 48", "departed"), at("WEEK 47", "arrived"), at("WEEK 40", "devanned")], "import")).toBe(
      'It has sailings still Open or Closed for cargo: WEEK 52, WEEK 51; on the water: WEEK 48, WEEK 47. While the service is closed, they disappear from "Sailings to come" for everyone, managers too.',
    );
    // An arrived export box is off the water.
    expect(closingWarning([at("WEEK 48", "departed"), at("WEEK 47", "arrived")], "export")).toMatch(/on the water: WEEK 48\. .*it disappears/);
  });

  it("asks for the waiting bookings of its handling agent first, with or without sailings to name", () => {
    expect(closingWarning([], "import", 1)).toBe("1 request or file of the handling agent waits: accept or refuse it before the service is closed.");
    expect(closingWarning([at("WEEK 52", "open")], "import", 2)).toMatch(/^2 requests or files of the handling agent wait: accept or refuse them before the service is closed\. It has sailings still Open/);
  });

  it("says nothing without any, and counts the rest of many", () => {
    expect(closingWarning([at("WEEK 40", "devanned")], "import")).toBe("");
    expect(closingWarning(Array.from({ length: 12 }, (_, i) => at(`W${i + 1}`, "open")), "import")).toMatch(/W9, W10 and 2 more\./);
  });
});

describe("the board's order and words", () => {
  it("goes by cut-off, then by departure where there is none, the ones with neither last", () => {
    const s = (id: string, cutoffDate: string | null, departureDate: string | null) => ({ id, cutoffDate, departureDate, createdAt: "2026-11-01T08:00:00Z" });
    expect(byCutoff([s("none", null, null), s("b", "2026-12-03", "2026-12-10"), s("a", "2026-11-26", "2026-12-03"), s("dep", null, "2026-11-30")]).map((x) => x.id)).toEqual(["a", "dep", "b", "none"]);
  });

  it("says the room left, or by how much a box is over", () => {
    expect(freeWords({ cbm: 55.82, kg: 24250 })).toBe("55.8 cbm · 24,250 kg");
    expect(freeWords({ cbm: -2.14, kg: 1200 })).toBe("over by 2.1 cbm · 1,200 kg");
    expect(freeWords({ cbm: -0.015, kg: -0.4 })).toBe("over by 0.015 cbm · over by 0.4 kg");
    expect(freeWords({ cbm: 0, kg: 0 })).toBe("0 cbm · 0 kg");
    expect(freeWords({ cbm: null, kg: 800 })).toBe("800 kg");
    expect(freeWords({ cbm: null, kg: null })).toBe("—");
  });
});

describe("customers not told, and the boxes on the water (Owl Council 2, S2, L6)", () => {
  const TODAY = "2026-11-26";

  it("marks a coming sailing whose rolled shipments' customers were not told, also beside a date that has passed", () => {
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", notTold: 2 }, TODAY)).toContainEqual({ key: "told", tone: "amber", text: "2 shipments not told" });
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-11-20", stage: "open", notTold: 1 }, TODAY).map((f) => f.key)).toEqual(["stage", "told"]);
    // All told, or the count was not read: no mark.
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", notTold: 0 }, TODAY).map((f) => f.key)).not.toContain("told");
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10" }, TODAY).map((f) => f.key)).not.toContain("told");
  });

  it("marks a box on the water for cargo left behind that is still on it, and for customers not told", () => {
    expect(waterAttention({ cutoffDate: null, departureDate: "2026-11-12", stage: "departed", shortShipped: 1, notTold: 3 }, TODAY)).toEqual([
      { key: "short", tone: "red", text: "1 short-shipped shipment still on it" },
      { key: "told", tone: "amber", text: "3 shipments not told" },
    ]);
    expect(waterAttention({ cutoffDate: null, departureDate: "2026-11-12", stage: "arrived", shortShipped: 0, notTold: 0 }, TODAY)).toEqual([]);
  });

  it("gives a sailing that has left, on its own page, the marks the board gives it on the water (COL-2295)", () => {
    const left = { cutoffDate: null, departureDate: "2026-11-12", stage: "departed", shortShipped: 1, notTold: 2 };
    expect(sailingAttention(left, TODAY)).toEqual(waterAttention(left, TODAY));
    expect(texts(sailingAttention(left, TODAY))).toEqual(["1 short-shipped shipment still on it", "2 shipments not told"]);
    // Not read yet: no mark rather than a 0.
    expect(sailingAttention({ ...left, shortShipped: 0, notTold: undefined }, TODAY)).toEqual([]);
  });

  it("drops the marks of the water once the sailing is Devanned, as the board does, but keeps a match in screening", () => {
    const left = { cutoffDate: null, departureDate: "2026-11-12", shortShipped: 1, notTold: 2 };
    expect(texts(sailingAttention({ ...left, stage: "arrived" }, TODAY))).toEqual(["1 short-shipped shipment still on it", "2 shipments not told"]);
    expect(sailingAttention({ ...left, stage: "devanned" }, TODAY)).toEqual([]);
    expect(texts(sailingAttention({ ...left, stage: "devanned", screening: { unscreened: 1, hits: 1 } }, TODAY))).toEqual(["1 party matched in screening"]);
  });

  it("keeps an Arrived box on the water only on an import service, as the board does (Test Council S1-Q3)", () => {
    const left = { cutoffDate: null, departureDate: "2026-11-12", shortShipped: 1, notTold: 2 };
    const water = ["1 short-shipped shipment still on it", "2 shipments not told"];
    // Departed: on the water, import or export.
    for (const direction of ["import", "export"]) {
      expect(onTheWater({ stage: "departed", direction })).toBe(true);
      expect(texts(sailingAttention({ ...left, stage: "departed", direction }, TODAY))).toEqual(water);
    }
    // Arrived: an import box's work goes on here; an export box was unpacked abroad - off the water, as off the board.
    expect(onTheWater({ stage: "arrived", direction: "import" })).toBe(true);
    expect(texts(sailingAttention({ ...left, stage: "arrived", direction: "import" }, TODAY))).toEqual(water);
    expect(onTheWater({ stage: "arrived", direction: "export" })).toBe(false);
    expect(sailingAttention({ ...left, stage: "arrived", direction: "export" }, TODAY)).toEqual([]);
    // Off the water, a match in screening still stays.
    expect(texts(sailingAttention({ ...left, stage: "arrived", direction: "export", screening: { unscreened: 0, hits: 1 } }, TODAY))).toEqual(["1 party matched in screening"]);
    // Devanned: off the water either way.
    for (const direction of ["import", "export"]) {
      expect(onTheWater({ stage: "devanned", direction })).toBe(false);
      expect(sailingAttention({ ...left, stage: "devanned", direction }, TODAY)).toEqual([]);
    }
    // Still to leave: not on the water.
    expect(onTheWater({ stage: "closed", direction: "import" })).toBe(false);
  });

  it("marks a sailing's page header with the board's own counts the sailing's read brings, never counted again from its box", () => {
    // Its box: a counted shipment marked Short-shipped, and a cancelled one - listed, not counted.
    const row = (more = {}) => ({ counted: true, dangerous: false, weightMissing: false, volumeMissing: false, loadState: "short_shipped", ...more });
    const box = { volume: null, weight: null, fullPct: null, totals: { shipments: 1 }, notCounted: 1, rows: [row(), row({ counted: false })] } as unknown as BoxUtilization;
    const read = { cutoffDate: null, departureDate: "2026-11-12", stage: "departed" as const, direction: "import" };
    // The server counted none short-shipped and two customers not told: the header says that, not what its box rows would make.
    expect(texts(sailingPageAttention({ ...read, shortShipped: 0, notTold: 2 }, box, null, TODAY))).toEqual(["2 shipments not told"]);
    expect(texts(sailingPageAttention({ ...read, shortShipped: 1 }, box, { unscreened: 0, hits: 1 }, TODAY))).toEqual(["1 party matched in screening", "1 short-shipped shipment still on it"]);
    // Not counted by the server (not read): no mark rather than a 0 or a count of the browser's own.
    expect(sailingPageAttention(read, box, null, TODAY)).toEqual([]);
    // An export box that has Arrived: off the water, so none of the board's water marks.
    expect(sailingPageAttention({ ...read, stage: "arrived", direction: "export", shortShipped: 1, notTold: 2 }, box, null, TODAY)).toEqual([]);
    // Still to come: its box gives the fill, the cancelled and the dangerous marks.
    const coming = { cutoffDate: "2026-12-03", departureDate: "2026-12-10", stage: "open" as const };
    const boxComing = { ...box, rows: [row({ dangerous: true, loadState: "booked" }), row({ counted: false })] } as unknown as BoxUtilization;
    expect(sailingPageAttention(coming, boxComing, null, TODAY).map((f) => f.key)).toEqual(["dangerous", "cancelled"]);
  });

  it("without the box, which could not be read, still gives the marks that do not need it, and no other", () => {
    const hit = { unscreened: 0, hits: 1 };
    const gone = { cutoffDate: null, departureDate: "2026-11-12", stage: "departed" as const, direction: "import", shortShipped: 1 };
    expect(sailingPageAttention(gone, null, hit, TODAY).map((f) => f.key)).toEqual(["screening-hit", "short"]);
    const coming = { ...sailing({ cutoffDate: "2026-11-20", fill: fill({ missing: 2 }), cancelled: 1, dangerous: 1 }), stage: "open" as const };
    expect(sailingPageAttention(coming, null, hit, TODAY).map((f) => f.key)).toEqual(["screening-hit", "cutoff"]);
  });
});

describe("the parties' sanctions screening on a sailing (Owl Council 2, C9)", () => {
  const TODAY = "2026-11-26";

  it("marks a coming sailing red for a party that matched and amber for those not screened", () => {
    const flags = sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", dangerous: 1, screening: { unscreened: 2, hits: 1 } }, TODAY);
    expect(flags.map((f) => [f.key, f.tone, f.text])).toEqual([
      ["screening-hit", "red", "1 party matched in screening"],
      ["dangerous", "amber", "1 dangerous shipment"],
      ["screening", "amber", "2 parties not screened"],
    ]);
  });

  it("keeps a match on a sailing that has left and on the water, but no longer asks for the screening of the rest", () => {
    const gone = { cutoffDate: null, departureDate: "2026-11-20", stage: "departed", screening: { unscreened: 3, hits: 2 } };
    expect(texts(sailingAttention(gone, TODAY))).toEqual(["2 parties matched in screening"]);
    expect(texts(waterAttention(gone, TODAY))).toEqual(["2 parties matched in screening"]);
    // Late, not yet Departed: the rest is still asked for (CO31-0569).
    expect(texts(sailingAttention({ ...gone, stage: "open" }, TODAY))).toEqual(["Departure date passed, still open", "2 parties matched in screening", "3 parties not screened"]);
  });

  it("marks nothing when all are screened, or while the screening is not known yet", () => {
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", screening: { unscreened: 0, hits: 0 } }, TODAY)).toEqual([]);
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", screening: null }, TODAY)).toEqual([]);
  });

  it("says the screening could not be read wherever a match would show, with a match known all the same (Test Council S2-15)", () => {
    const unread = { unscreened: 0, hits: 0, read: false };
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-12-10", screening: unread }, TODAY)).toEqual([{ key: "screening-unread", tone: "amber", text: "Screening could not be read" }]);
    // On a sailing that has left, on one whose date passed, and on the water: where a match is kept, so is this.
    const gone = { cutoffDate: null, departureDate: "2026-11-20", stage: "departed", screening: { ...unread, hits: 1 } };
    expect(texts(sailingAttention(gone, TODAY))).toEqual(["1 party matched in screening", "Screening could not be read"]);
    expect(texts(waterAttention(gone, TODAY))).toEqual(["1 party matched in screening", "Screening could not be read"]);
    expect(texts(sailingAttention({ ...gone, stage: "open" }, TODAY))).toEqual(["Departure date passed, still open", "1 party matched in screening", "Screening could not be read"]);
  });
});

describe("a shipment's screening where people decide (Test Council S2-Q2)", () => {
  const party = (name: string, state: string, more = {}) => ({ name, customerId: "c1" as string | null, roles: ["Customer"], state, ...more });
  const matched = { parties: [party("Acme s.r.o.", "match"), party("Ningbo Tools", "none", { customerId: null, roles: ["Shipper"] })], hits: 1, unscreened: 1 };

  it("is red beside a shipment carrying a party that matched, naming it", () => {
    expect(shipmentScreeningMark(matched)).toEqual({ tone: "red", text: "Screening match", detail: "Acme s.r.o. (Customer): Match" });
    expect(shipmentScreeningMark({ parties: [party("Beta", "possible_match")], hits: 1, unscreened: 0 })).toMatchObject({ tone: "red", text: "Possible match" });
  });

  it("is amber for parties not screened, a name typed by hand said as such, and nothing when all are clear or not known yet", () => {
    expect(shipmentScreeningMark({ parties: [party("Ningbo Tools", "none", { customerId: null, roles: ["Shipper"] }), party("Old Friend", "due")], hits: 0, unscreened: 2 })).toEqual({
      tone: "amber",
      text: "2 parties not screened",
      detail: "Ningbo Tools (Shipper, typed by hand): Not screened; Old Friend (Customer): Screening due again",
    });
    expect(shipmentScreeningMark({ parties: [party("Acme", "clear")], hits: 0, unscreened: 0 })).toBeNull();
    expect(shipmentScreeningMark(undefined)).toBeNull();
  });

  it("warns in Link shipments of the ticked shipments with a match, or that the screening could not be read", () => {
    expect(linkScreeningWarning([{ jobNumber: "CZLCL1", screening: matched }, { jobNumber: "CZLCL2", screening: { parties: [], hits: 0, unscreened: 0 } }], true)).toEqual({
      tone: "red",
      text: "CZLCL1 carries a party that matched in sanctions screening (Acme s.r.o.). One listed party holds the whole box - have it looked at before the cargo goes in.",
    });
    expect(linkScreeningWarning([{ jobNumber: "CZLCL1", screening: matched }, { jobNumber: "CZLCL3", screening: matched }], true)?.text).toMatch(/^CZLCL1, CZLCL3 carry parties that matched in sanctions screening \(Acme s\.r\.o\.\)\./);
    expect(linkScreeningWarning([{ jobNumber: "CZLCL2" }], false)).toMatchObject({ tone: "amber", text: expect.stringContaining("could not be read") });
    expect(linkScreeningWarning([], false)).toBeNull();
    expect(linkScreeningWarning([{ jobNumber: "CZLCL2", screening: { parties: [], hits: 0, unscreened: 0 } }], true)).toBeNull();
  });

  it("judges a ticked shipment by its screening as read now, else as read when it was ticked - a tick outlives a new search", () => {
    const clear = { parties: [], hits: 0, unscreened: 0 };
    const kept = { s1: { jobNumber: "CZLCL1", screening: clear }, s2: { jobNumber: "CZLCL2", screening: matched } };
    // s1 is listed by the search now, and matched since; s2 is not listed: kept as ticked; s3 was never seen.
    expect(tickedScreenings(["s1", "s2", "s3"], new Map([["s1", matched]]), kept)).toEqual([
      { jobNumber: "CZLCL1", screening: matched },
      { jobNumber: "CZLCL2", screening: matched },
      { jobNumber: "s3", screening: null },
    ]);
    expect(linkScreeningWarning(tickedScreenings(["s2"], new Map(), kept), true)?.tone).toBe("red");
  });

  it("knows the ticked shipments' screening only when each came with one read from the Customer Database (Test Council S2-15)", () => {
    const clear = { parties: [], hits: 0, unscreened: 0 };
    expect(tickedScreeningRead([{ screening: { ...clear, read: true } }, { screening: clear }])).toBe(true);
    expect(tickedScreeningRead([{ screening: { ...clear, read: true } }, { screening: { ...clear, read: false } }])).toBe(false);
    // Left out by the list: not known, which is not "all clear".
    expect(tickedScreeningRead([{ screening: null }])).toBe(false);
    expect(linkScreeningWarning([{ jobNumber: "CZLCL2", screening: { ...clear, read: false } }], tickedScreeningRead([{ screening: { ...clear, read: false } }]))?.tone).toBe("amber");
  });

  it("keeps a match known for a name typed by hand red on the shipment's page while the Customer Database cannot be read, beside 'not read' (Review 2, minor 8)", () => {
    // Not read: the API answers only the matches recorded for typed names, with nothing counted as not screened.
    const unread = { parties: [party("Ningbo Tools Co", "match", { customerId: null, roles: ["Shipper"] })], hits: 1, unscreened: 0 };
    expect(shipmentScreeningMarks(unread, false)).toEqual({ known: { tone: "red", text: "Screening match", detail: "Ningbo Tools Co (Shipper, typed by hand): Match" }, notRead: true });
    // Not read and nothing known: only "not read" - never "all clear".
    expect(shipmentScreeningMarks({ parties: [], hits: 0, unscreened: 0 }, false)).toEqual({ known: null, notRead: true });
    expect(shipmentScreeningMarks(null, false)).toEqual({ known: null, notRead: true });
    // Read: the mark as before, and no "not read".
    expect(shipmentScreeningMarks(matched, true)).toEqual({ known: shipmentScreeningMark(matched), notRead: false });
    expect(shipmentScreeningMarks({ parties: [party("Acme", "clear")], hits: 0, unscreened: 0 }, true)).toEqual({ known: null, notRead: false });
  });
});

describe("a sailing that has arrived, and what is to be put right by hand (Council Outlay 19, K3, T2)", () => {
  const left = (more = {}) => sailing({ cutoffDate: "2026-10-20", departureDate: "2026-10-25", stage: "departed", direction: "import", ...more });

  it("marks one still at Departed once its ETA has passed, the carrier's before the one worked out", () => {
    expect(texts(waterAttention(left({ etaPort: "2026-11-21" }), TODAY))).toEqual(["ETA passed 3 days ago, still Departed"]);
    expect(texts(waterAttention(left({ etaPort: "2026-11-23" }), TODAY))).toEqual(["ETA passed yesterday, still Departed"]);
    expect(waterAttention(left({ etaPort: TODAY }), TODAY)).toEqual([]);
    expect(waterAttention(left({ etaPort: "2026-11-21", masterJobArrival: { estimatedArrival: "2026-11-30", actualArrival: null, availableAtHub: null } }), TODAY)).toEqual([]);
    expect(waterAttention(left({ stage: "arrived", etaPort: "2026-11-21" }), TODAY)).toEqual([]);
  });

  it("says the day it arrived once the Master Job holds it", () => {
    const held = { estimatedArrival: "2026-11-19", actualArrival: "2026-11-20", availableAtHub: null };
    expect(texts(waterAttention(left({ etaPort: "2026-11-21", masterJobArrival: held }), TODAY))).toEqual(["Arrived 20.11.2026, still Departed"]);
  });

  it("marks what is to be put right red on every sailing, coming, on the water or done", () => {
    for (const s of [sailing({ toPutRight: 2 }), left({ toPutRight: 2 }), left({ toPutRight: 2, stage: "devanned" })]) expect(sailingAttention(s, TODAY)).toEqual([{ key: "put-right", tone: "red", text: "2 to put right by hand" }]);
    expect(sailingAttention(sailing({ toPutRight: 0 }), TODAY)).toEqual([]);
  });
});

describe("bookings to confirm (Council Outlay 19, S4)", () => {
  it("is a mark of its own on a sailing to come, and none on one that left", () => {
    const s = { cutoffDate: null, departureDate: "2026-12-10", toConfirm: 2, notTold: 1 };
    expect(sailingAttention(s, TODAY).map((f) => f.text)).toEqual(expect.arrayContaining(["1 shipment not told", "2 bookings to confirm"]));
    expect(sailingAttention({ ...s, toConfirm: 0 }, TODAY).map((f) => f.key)).not.toContain("confirm");
  });
});

describe("dangerous goods nobody named, and export cargo without its MRN (Council Outlay 19, C4, C5)", () => {
  const texts = (more: object) => sailingAttention({ stage: "open", departureDate: "2027-02-10", cutoffDate: "2027-02-01", ...more } as Parameters<typeof sailingAttention>[0], "2027-01-01").map((f) => `${f.tone}: ${f.text}`);
  it("says both in amber; the MRN only near the cut-off, or once the box is closed", () => {
    expect(texts({ dangerous: 3, dangerousUnnamed: 1 })).toContain("amber: 3 dangerous shipments · 1 without UN, class");
    expect(texts({ dangerous: 1, dangerousUnnamed: 0 })).toContain("amber: 1 dangerous shipment");
    const mrn = { exportMrn: { missing: 4, of: 12 } };
    const said = "amber: 4 of 12 without export MRN";
    expect(texts(mrn)).not.toContain(said);
    expect(texts({ ...mrn, cutoffDate: "2027-01-02" })).toContain(said);
    expect(texts({ ...mrn, stage: "closed" })).toContain(said);
    expect(texts({ ...mrn, stage: "departed" })).not.toContain(said);
  });
});

describe("the marks in a service's list of sailings (Council Outlay 19, T1)", () => {
  it("are the board's, without what the row shows itself", () => {
    const over = sailing({ cutoffDate: "2026-11-23", fill: fill({ volume: meter(120, "over") }), screening: { unscreened: 2, hits: 1 }, notTold: 1, toPutRight: 1, inHub: { missing: 2, of: 3 }, dangerous: 1 });
    expect(sailingListAttention(over, TODAY).map((f) => f.key)).toEqual(["screening-hit", "put-right", "cutoff", "told"]);
    expect(sailingListAttention(sailing(), TODAY)).toEqual([]);
    expect(sailingListAttention(sailing({ stage: "departed", shortShipped: 1 }), TODAY)).toEqual(waterAttention(sailing({ stage: "departed", shortShipped: 1 }), TODAY));
    expect(texts(sailingListAttention(sailing({ departureDate: "2026-11-20", cutoffDate: null }), TODAY))).toEqual(["Departure date passed, still open"]);
  });
});
