import { describe, expect, it } from "vitest";
import { housesAwaitingPapers, masterJobMarks, masterJobState, type MarkFacts, type StateHouse, type StateMasterJob } from "../../lib/masterJobState";

// Where a master job stands and what on it needs a look (Council Outlay 17, step 3). Wednesday, 30 December 2026.
const TODAY = "2026-12-30";
const CANCELLED = "Cancelled Shipment";

const mj = (over: Partial<StateMasterJob> = {}): StateMasterJob => ({
  freightMode: "Sea Freight",
  tradeDirection: "Import",
  estimatedDeparture: null,
  actualDeparture: null,
  estimatedArrival: null,
  actualArrival: null,
  masterBolNumber: "HLCU123",
  masterBolType: "SWB",
  originalsReceivedDate: null,
  telexReleaseReceivedDate: null,
  personInCharge: "eva@firma.cz",
  ...over,
});
let n = 0;
const house = (over: Partial<StateHouse> = {}): StateHouse => ({
  id: `h${++n}`,
  status: "",
  invoicingStatus: "Not Invoiced",
  tradeDirection: "Import",
  freightMode: "Sea Freight",
  department: "",
  estimatedArrival: null,
  actualArrival: null,
  actualDeliveryDate: null,
  warehouseReceivedDate: null,
  mrn: "",
  customsDeadline: "",
  customsProcedure: "",
  ...over,
});
const marks = (job: StateMasterJob, houses: StateHouse[] = [], facts: Partial<MarkFacts> = {}) =>
  masterJobMarks(job, houses, { containerNumbers: ["TESU2061527"], documentsOf: new Map(), today: TODAY, holidays: [], ...facts });
const texts = (...args: Parameters<typeof marks>) => marks(...args).map((m) => m.text);

describe("the state of a master job (D7)", () => {
  const stage = (job: Partial<StateMasterJob>, houses: StateHouse[]) => {
    const s = masterJobState(mj(job), houses);
    return [s.stage, s.reached, s.of];
  };

  it("goes by its own dates while its shipments say nothing", () => {
    expect(stage({}, [])).toEqual(["booked", 0, 0]);
    expect(stage({ actualDeparture: "2026-12-01" }, [house()])).toEqual(["sailed", 0, 1]);
    expect(stage({ actualDeparture: "2026-12-01", actualArrival: "2026-12-20" }, [house()])).toEqual(["arrived", 0, 1]);
    expect(stage({ actualArrival: "2026-12-20" }, [])).toEqual(["arrived", 0, 0]);
  });

  it("counts the shipments in the warehouse, then the delivered ones, a cancelled one never", () => {
    const received = { warehouseReceivedDate: "2026-12-22" };
    expect(stage({ actualArrival: "2026-12-20" }, [house(received), house(received), house(), house({ ...received, status: CANCELLED })])).toEqual(["in_warehouse", 2, 3]);
    const delivered = { ...received, actualDeliveryDate: "2026-12-23" };
    expect(stage({}, [house(received), house(delivered)])).toEqual(["delivered", 1, 2]);
    expect(stage({}, [house(delivered), house(delivered)])).toEqual(["delivered", 2, 2]);
  });

  it("does not take an export's receipt before it sailed for one after it arrived", () => {
    expect(stage({ tradeDirection: "Export" }, [house({ warehouseReceivedDate: "2026-12-22" })])).toEqual(["booked", 0, 1]);
  });

  it("is Done once every shipment that is not cancelled is invoiced, and never with none or cancelled ones only", () => {
    const invoiced = { invoicingStatus: "Invoiced" };
    expect(stage({}, [house(invoiced), house({ status: CANCELLED })])).toEqual(["done", 0, 1]);
    expect(stage({}, [house(invoiced), house()])[0]).toBe("booked");
    expect(stage({}, [house({ status: CANCELLED })])).toEqual(["booked", 0, 0]);
  });
});

describe("the marks of a master job (D10)", () => {
  it("says nothing of one in order", () => {
    expect(marks(mj({ estimatedDeparture: "2027-01-20", estimatedArrival: "2027-02-20" }))).toEqual([]);
  });

  it("asks for a date that is late by the Managers' days: two by sea, one by air", () => {
    expect(texts(mj({ actualDeparture: "2026-12-01", estimatedArrival: "2026-12-28", freightMode: "Sea Freight" }))).toEqual(["ETA 28.12. passed, no ATA"]);
    expect(texts(mj({ actualDeparture: "2026-12-01", estimatedArrival: "2026-12-29" }))).toEqual([]);
    expect(texts(mj({ actualDeparture: "2026-12-01", estimatedArrival: "2026-12-29", freightMode: "Air Freight" }))).toEqual(["ETA 29.12. passed, no ATA"]);
    expect(marks(mj({ tradeDirection: "Export", estimatedDeparture: "2026-12-28", estimatedArrival: "2027-02-01" }))).toEqual([
      { key: "etd_passed", tone: "red", text: "ETD 28.12. passed, no ATD", tab: "mbl" },
    ]);
  });

  it("gives the year of a date of another year", () => {
    expect(texts(mj({ actualDeparture: "2025-11-01", estimatedArrival: "2025-12-20" }))).toEqual(["ETA 20.12.2025 passed, no ATA"]);
  });

  it("says when only cancelled shipments are linked", () => {
    expect(texts(mj(), [house({ status: CANCELLED })])).toEqual(["Only cancelled shipments linked"]);
    expect(texts(mj(), [house({ status: CANCELLED }), house()])).toEqual([]);
  });

  it("does not ask for the ATD of an import that arrived, for any date once cargo is received, nor of a domestic truck", () => {
    const late = { estimatedDeparture: "2026-12-01", estimatedArrival: "2026-12-20" };
    expect(texts(mj({ ...late, actualArrival: "2026-12-21" }))).toEqual([]);
    expect(texts(mj(late), [house({ warehouseReceivedDate: "2026-12-22" })])).toEqual([]);
    expect(texts(mj({ ...late, tradeDirection: "Domestic", freightMode: "Road Freight" }))).toEqual([]);
  });

  it("asks an arriving import for its Master B/L and container number, red from one working day", () => {
    const bare = { masterBolNumber: " ", actualDeparture: "2026-12-01" };
    const soon = marks(mj({ ...bare, estimatedArrival: "2027-01-04" }), [], { containerNumbers: ["TESU2061527", ""] });
    expect(soon).toEqual([
      { key: "no_master_bol", tone: "amber", text: "ETA in 5 days · no Master B/L number", tab: "mbl" },
      { key: "no_container", tone: "amber", text: "ETA in 5 days · no container number", tab: "containers" },
    ]);
    expect(marks(mj({ ...bare, estimatedArrival: "2026-12-31" }), [], { containerNumbers: [] }).map((m) => m.tone)).toEqual(["red", "red"]);
    // Not yet, not for an export, and no container by air or as break bulk.
    expect(texts(mj({ ...bare, estimatedArrival: "2027-01-20" }))).toEqual([]);
    expect(texts(mj({ ...bare, estimatedArrival: "2027-01-04", tradeDirection: "Export" }))).toEqual([]);
    expect(texts(mj({ ...bare, estimatedArrival: "2026-12-31", freightMode: "Air Freight" }), [], { containerNumbers: [] })).toEqual(["ETA tomorrow · no MAWB number"]);
    expect(texts(mj({ actualDeparture: "2026-12-01", estimatedArrival: "2026-12-31", freightMode: "Sea Break Bulk" }), [], { containerNumbers: [] })).toEqual([]);
  });

  it("counts the shipments with no customs papers, of those not cancelled", () => {
    const eta = { estimatedArrival: "2027-01-04" };
    const houses = [house(eta), house(eta), house(eta), house({ ...eta, status: CANCELLED })];
    const full = ["Invoice", "Packing list"].map((documentType) => ({ documentType, customsStatus: "" }));
    const documentsOf = new Map([
      [houses[0]!.id, full],
      [houses[1]!.id, [full[0]!, { documentType: "Packing list", customsStatus: "declined" }]],
    ]);
    expect(housesAwaitingPapers(houses, TODAY, [])).toHaveLength(3);
    expect(marks(mj({ actualDeparture: "2026-12-01", ...eta }), houses, { documentsOf })).toEqual([
      { key: "papers", tone: "amber", text: "ETA in 5 days · 2 of 3 without customs paperwork", tab: "shipments" },
    ]);
  });

  it("stays red once it arrived, for the shipments neither delivered nor invoiced nor C-Goods", () => {
    const ata = { actualArrival: "2026-12-12" };
    const houses = [house(ata), house({ ...ata, actualDeliveryDate: "2026-12-15" }), house({ ...ata, invoicingStatus: "Invoiced" }), house({ ...ata, customsProcedure: "C-Goods" })];
    expect(marks(mj(ata), houses)).toEqual([{ key: "papers", tone: "red", text: "Arrived 12.12. · 1 of 4 without customs paperwork", tab: "shipments" }]);
  });

  it("asks for an original two working days before the ETA until the carrier's release is in hand", () => {
    const obl = { masterBolType: "OBL", actualDeparture: "2026-12-01", estimatedArrival: "2026-12-31" };
    expect(texts(mj(obl))).toEqual(["ETA tomorrow · original B/L not in hand"]);
    expect(texts(mj({ ...obl, telexReleaseReceivedDate: "2026-12-29" }))).toEqual([]);
    expect(texts(mj({ ...obl, estimatedArrival: "2027-01-11" }))).toEqual([]);
  });

  it("names an empty Handled By, and nothing at all once it is Done", () => {
    expect(marks(mj({ personInCharge: " " }))).toEqual([{ key: "nobody", tone: "red", text: "Nobody in Handled By", tab: "mbl" }]);
    expect(marks(mj({ personInCharge: "", estimatedArrival: "2026-12-01" }), [house({ invoicingStatus: "Invoiced" })])).toEqual([]);
  });
});
