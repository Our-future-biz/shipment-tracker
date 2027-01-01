import { describe, expect, it } from "vitest";
import { DEPARTURE_KEPT, LINK_REASON_MAX, SAILING_CONTAINER_TYPES, SAILING_STAGES, VESSEL_MAX, checkSailingFacts, checkSailingInput, closedByCutoff, cutoffOnLeaving, cutoffPassed, cutoffsOf, datesBeforeLeaving, isSailingStage, linkAsksReason, linkReasonRefusal, linkRefusal, moveRefusal, oddInBox, otherDirection, sailingDetailsProblem, sailingEdit, sailingLate, sailingRemovalRefusal, sailingWeek, shipmentFactsDiff, stageChange, stageHasLeft } from "../lib/coLoadingSailing";

const PORTS = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" };
// A sailing made without them has one container and no cut-off.
const ONE_BOX = { containerCount: 1, cutoffDate: null, cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "", departureDate: null };
// The day the rules are judged on: every date below is read against it, never against the clock.
const TODAY = "2026-11-23";

describe("a Co-Loading sailing", () => {
  it("is saved trimmed, with its vessel and voyage", () => {
    expect(checkSailingInput({ vessel: "  MSC   Anna ", voyage: " 445W ", ...PORTS, pol: " Shanghai (CNSHA) " }, TODAY)).toEqual({
      values: { vessel: "MSC Anna", voyage: "445W", ...PORTS, ...ONE_BOX },
    });
  });

  it("takes the week it sails for a vessel not known yet, written WEEK 44, and then needs no voyage", () => {
    for (const typed of ["WEEK 44", "week 44", "Week44", "wk 44", "WK44", "w44", "Wk. 44"]) {
      expect(checkSailingInput({ vessel: typed, ...PORTS }, TODAY), typed).toEqual({ values: { vessel: "WEEK 44", voyage: "", ...PORTS, ...ONE_BOX } });
    }
    expect(checkSailingInput({ vessel: "week 3", voyage: "001E", ...PORTS }, TODAY)).toEqual({ values: { vessel: "WEEK 3", voyage: "001E", ...PORTS, ...ONE_BOX } });
    expect(sailingWeek("WEEK 0")).toBeNull();
    expect(sailingWeek("WEEK 54")).toBeNull();
    expect(sailingWeek("Westwood")).toBeNull();
  });

  it("needs a voyage with a named vessel", () => {
    expect(checkSailingInput({ vessel: "MSC Anna", voyage: "  ", ...PORTS }, TODAY)).toHaveProperty("error");
    expect(checkSailingInput({ vessel: "MSC Anna", ...PORTS }, TODAY)).toEqual({
      error: "Give the voyage, or write the week in Vessel (WEEK 44) while the vessel is not known.",
    });
  });

  it("needs the vessel, both ports, the HUB and a container type it knows", () => {
    expect(checkSailingInput({ vessel: " ", ...PORTS }, TODAY)).toEqual({ error: "Give the vessel, or the week it sails (WEEK 44)." });
    expect(checkSailingInput({ vessel: "x".repeat(VESSEL_MAX + 1), voyage: "1", ...PORTS }, TODAY)).toHaveProperty("error");
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, pol: "" }, TODAY)).toEqual({ error: "Give the Port of Loading." });
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, pod: "" }, TODAY)).toEqual({ error: "Give the Port of Discharge." });
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, hub: " " }, TODAY)).toEqual({ error: "Give the HUB." });
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, containerType: "40 HC" }, TODAY)).toEqual({ error: "Pick the container type." });
  });

  it("takes the container types quotes and shipments use", () => {
    expect(SAILING_CONTAINER_TYPES).toEqual(["20' DC", "20' RF", "20' OT", "20' HOT", "20' FR", "40' DC", "40' HC", "40' HRF", "40' OT", "40' HOT", "40' FR", "40' HFR", "45' HQ"]);
  });
});

describe("linking a shipment to a sailing", () => {
  const SAILING = "sailing-1";
  const free = { jobNumber: "CZLCL00000299", serviceName: "ISHA", onSailing: null };

  it("takes the service's own shipments, by Service Name trimmed and in any case", () => {
    expect(linkRefusal(free, "ISHA", SAILING)).toBeNull();
    expect(linkRefusal({ ...free, serviceName: " isha " }, "ISHA", SAILING)).toBeNull();
    expect(linkRefusal({ ...free, serviceName: "Domestic" }, "ISHA", SAILING)).toBe(
      'CZLCL00000299 has the Service Name "Domestic": only ISHA shipments go on this sailing.',
    );
    expect(linkRefusal({ ...free, serviceName: "" }, "ISHA", SAILING)).toBe('CZLCL00000299 has the Service Name "none": only ISHA shipments go on this sailing.');
    // A service without a Service Name takes none.
    expect(linkRefusal(free, "", SAILING)).not.toBeNull();
    // Only what the box is for goes in: another mode of transport, or a full load in a consolidation box, is refused.
    const lcl = { ...free, freightMode: "Sea Freight", loadType: "Part Load" };
    expect(linkRefusal(lcl, "ISHA", SAILING, "sea_lcl")).toBeNull();
    expect(linkRefusal({ ...lcl, freightMode: "Air Freight" }, "ISHA", SAILING, "sea_lcl")).toBe("CZLCL00000299 is Air Freight: only Sea LCL shipments go on this sailing.");
    expect(linkRefusal({ ...lcl, loadType: "Full Load" }, "ISHA", SAILING, "sea_lcl")).toBe("CZLCL00000299 is Full Load: only Sea LCL shipments go on this sailing.");
    expect(linkRefusal({ ...lcl, loadType: "Full Load" }, "ISHA", SAILING, "sea_fcl")).toBeNull();
    expect(linkRefusal({ ...lcl, freightMode: "" }, "ISHA", SAILING, "sea_lcl")).toBeNull();
  });

  it("puts a shipment on one sailing at a time", () => {
    expect(linkRefusal({ ...free, onSailing: { id: SAILING, name: "WEEK 51" } }, "ISHA", SAILING)).toBe("CZLCL00000299 is on this sailing already.");
    expect(linkRefusal({ ...free, onSailing: { id: "other", name: "MSC Anna 445W" } }, "ISHA", SAILING)).toBe(
      "CZLCL00000299 is on MSC Anna 445W: remove it from there first.",
    );
  });

  it("puts no cancelled shipment on a sailing (CO31-1364)", () => {
    expect(linkRefusal({ ...free, status: "Cancelled Shipment" }, "ISHA", SAILING)).toBe("CZLCL00000299 is cancelled: a cancelled shipment does not go on a sailing.");
    expect(linkRefusal({ ...free, status: "Booking Confirmed" }, "ISHA", SAILING)).toBeNull();
  });
});

describe("a shipment of another kind than the box is for", () => {
  it("belongs in a sea consolidation box when it is sea freight and not a full load", () => {
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Consolidation" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "", loadType: "" }, "import")).toBeNull();
  });

  it("is remarked on by its mode of transport, or by having a container of its own", () => {
    expect(oddInBox("sea_lcl", { freightMode: "Air Freight", loadType: "Consolidation" }, "import")).toBe("Air Freight");
    expect(oddInBox("sea_lcl", { freightMode: "Road Freight", loadType: "Full Load" }, "import")).toBe("Road Freight");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Full Load" }, "import")).toBe("Full Load");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Project Shipment" }, "import")).toBe("Project Shipment");
  });

  it("reads the Freight Mode and the Load Type trimmed and in any case, as a job number's letters do", () => {
    expect(oddInBox("sea_lcl", { freightMode: " SEA FREIGHT ", loadType: "Consolidation" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "sea freight", loadType: "consolidation" }, "import")).toBeNull();
    expect(oddInBox("air", { freightMode: "air freight", loadType: "" }, "import")).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: " full load " }, "import")).toBe("Full Load");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "PROJECT SHIPMENT" }, "import")).toBe("Project Shipment");
    expect(linkRefusal({ jobNumber: "CZLCL00000001", serviceName: "ISHA", freightMode: "sea freight", loadType: "Consolidation", onSailing: null }, "ISHA", "s1", "sea_lcl")).toBeNull();
  });

  it("is an export shipment in an import box, or the other way round: linking it is refused, and one linked is remarked on (COL-2565)", () => {
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "Export" }, "import")).toBe("Export");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: " import " }, "export")).toBe("Import");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Consolidation", tradeDirection: "IMPORT" }, "import")).toBeNull();
    // No Trade Direction, or one that is neither (Cross Trade), is not judged; nor is a box whose direction is not known.
    for (const tradeDirection of ["", "Cross Trade", "Domestic", undefined]) expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "", tradeDirection }, "import"), String(tradeDirection)).toBeNull();
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "", tradeDirection: "Export" }, "")).toBeNull();
    // Another mode is still named first, and a full load in an LCL box after the direction.
    expect(oddInBox("sea_lcl", { freightMode: "Air Freight", loadType: "", tradeDirection: "Export" }, "import")).toBe("Air Freight");
    expect(oddInBox("sea_lcl", { freightMode: "Sea Freight", loadType: "Full Load", tradeDirection: "Export" }, "import")).toBe("Export");
    expect(otherDirection("export", "Import")).toBe("Import");
    const lcl = { jobNumber: "CZLCL00000299", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "Consolidation", onSailing: null };
    expect(linkRefusal({ ...lcl, tradeDirection: "Export" }, "ISHA", "s1", "sea_lcl", "import")).toBe("CZLCL00000299 is an export shipment: only import shipments go on this sailing.");
    expect(linkRefusal({ ...lcl, tradeDirection: "Import" }, "ISHA", "s1", "sea_lcl", "export")).toBe("CZLCL00000299 is an import shipment: only export shipments go on this sailing.");
    expect(linkRefusal({ ...lcl, tradeDirection: "Import" }, "ISHA", "s1", "sea_lcl", "import")).toBeNull();
    expect(linkRefusal({ ...lcl, tradeDirection: "" }, "ISHA", "s1", "sea_lcl", "import")).toBeNull();
  });

  it("goes by the service's own mode", () => {
    expect(oddInBox("sea_fcl", { freightMode: "Sea Freight", loadType: "Full Load" }, "import")).toBeNull();
    expect(oddInBox("air", { freightMode: "Air Freight", loadType: "" }, "import")).toBeNull();
    expect(oddInBox("air", { freightMode: "Sea Freight", loadType: "Consolidation" }, "import")).toBe("Sea Freight");
    expect(oddInBox("road", { freightMode: "Road Freight", loadType: "Full Load" }, "import")).toBeNull();
    expect(oddInBox("rail", { freightMode: "Road Freight", loadType: "" }, "import")).toBe("Road Freight");
  });
});

describe("a new sailing's containers and cut-off", () => {
  it("are saved as given", () => {
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, containerCount: 2, cutoffDate: "2026-10-26" }, TODAY)).toMatchObject({ values: { containerCount: 2, cutoffDate: "2026-10-26" } });
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, cutoffDate: "" }, TODAY)).toMatchObject({ values: { containerCount: 1, cutoffDate: null } });
  });

  it("are refused when they are wrong", () => {
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, containerCount: 0 }, TODAY)).toEqual({ error: "Give the number of containers, from 1 to 20." });
    expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, cutoffDate: "26.10.2026" }, TODAY)).toEqual({ error: "The cut-off is not a date." });
  });
});

describe("what Edit sailing changes", () => {
  it("takes 1 to 20 containers and a cut-off day, or none", () => {
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null }, TODAY)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 20, cutoffDate: "2026-12-14" }, TODAY)).toBeNull();
    // The departure date: a date, not before the cut-off; left out, it is not judged.
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-14", departureDate: "2026-12-18" }, TODAY)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: null }, TODAY)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: "18.12.2026" }, TODAY)).toBe("The departure date is not a date.");
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-19", departureDate: "2026-12-18" }, TODAY)).toBe("The cut-off cannot be after the departure date.");
    // A slip of the year is caught: more than two years from today either way.
    const far = "The departure date is more than two years from today: check the year.";
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: "2206-12-18" }, TODAY)).toBe(far);
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: "0202-12-18" }, TODAY)).toBe(far);
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: "2025-12-18" }, TODAY)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: "2028-11-01" }, TODAY)).toBeNull();
    for (const count of [0, 21, 1.5, Number.NaN]) expect(sailingDetailsProblem({ containerCount: count, cutoffDate: null }, TODAY), String(count)).toContain("from 1 to 20");
    for (const day of ["14.12.2026", "2026-13-40", "soon", ""]) expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: day }, TODAY), day).toBe("The cut-off is not a date.");
  });

  it("refuses a day that does not exist, which the database would refuse with a 500 (COL-2436)", () => {
    for (const day of ["2026-02-31", "2026-02-29", "2026-04-31"]) {
      expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: day }, TODAY), day).toBe("The cut-off is not a date.");
      expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: null, departureDate: day }, TODAY), day).toBe("The departure date is not a date.");
      expect(checkSailingInput({ vessel: "WEEK 44", ...PORTS, departureDate: day }, TODAY), day).toEqual({ error: "The departure date is not a date." });
    }
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2028-02-29" }, TODAY)).toBeNull();
  });

  it("checks the cut-off against the stored departure date when none is sent", () => {
    const stored = { departureDate: "2026-12-10" };
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-31" }, TODAY, stored)).toBe("The cut-off cannot be after the departure date.");
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-08" }, TODAY, stored)).toBeNull();
    // A departure date sent, null among it, is the one judged.
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-31", departureDate: null }, TODAY, stored)).toBeNull();
  });

  it("asks for the year only of a departure date that changes: a sailing that left long ago stays editable", () => {
    const left = { departureDate: "2024-10-01" };
    expect(sailingDetailsProblem({ containerCount: 2, cutoffDate: "2024-09-28", departureDate: "2024-10-01" }, TODAY, left)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 2, cutoffDate: null }, TODAY, left)).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 2, cutoffDate: null, departureDate: "2024-10-02" }, TODAY, left)).toBe("The departure date is more than two years from today: check the year.");
  });

  it("asks for the year of a cut-off too, unless it stays as it was or lies beside the departure", () => {
    const words = "The cut-off is more than two years from today: check the year.";
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2016-12-08" }, TODAY)).toBe(words);
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2036-12-08" }, TODAY)).toBe(words);
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2016-12-08", departureDate: "2026-12-10" }, TODAY)).toBe(words);
    expect(sailingDetailsProblem({ containerCount: 2, cutoffDate: "2016-12-08" }, TODAY, { departureDate: null, cutoffDate: "2016-12-08" })).toBeNull();
    expect(sailingDetailsProblem({ containerCount: 1, cutoffDate: "2024-09-27" }, TODAY, { departureDate: "2024-10-01", cutoffDate: null })).toBeNull();
  });
});

describe("Edit sailing, judged on the sailing as it is", () => {
  const facts = { vessel: "WEEK 51", voyage: "", ...PORTS };
  const stored = { ...facts, containerCount: 1, cutoffDate: null, departureDate: null };
  const anyone = { today: TODAY, costedContainers: [], mayMoveCosts: false };

  it("gives the changes that move the box costs, for the record", () => {
    expect(sailingEdit(stored, { containerCount: 2, cutoffDate: null, departureDate: "2026-12-10" }, anyone)).toEqual({
      facts,
      changes: [
        { kind: "containers", oldAmount: 1, newAmount: 2, oldNote: "", newNote: "" },
        { kind: "departure", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-12-10" },
      ],
    });
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null }, anyone)).toEqual({ facts, changes: [] });
  });

  it("records a change of the cut-off too (Council Outlay 14)", () => {
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: "2026-12-01" }, anyone)).toEqual({
      facts,
      changes: [{ kind: "cutoff", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-12-01" }],
    });
  });

  it("lets a week become the real vessel, and a wrong port be put right, each change recorded", () => {
    const edit = sailingEdit(stored, { containerCount: 1, cutoffDate: null, vessel: "  MSC  Anna ", voyage: "445W", hub: "Brno (CZBRQ)" }, anyone);
    expect(edit).toEqual({
      facts: { ...facts, vessel: "MSC Anna", voyage: "445W", hub: "Brno (CZBRQ)" },
      changes: [
        { kind: "vessel", oldAmount: null, newAmount: null, oldNote: "WEEK 51", newNote: "MSC Anna" },
        { kind: "voyage", oldAmount: null, newAmount: null, oldNote: "", newNote: "445W" },
        { kind: "hub", oldAmount: null, newAmount: null, oldNote: "Praha (CZPRG)", newNote: "Brno (CZBRQ)" },
      ],
    });
  });

  it("checks the facts as a new sailing's are checked", () => {
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, vessel: "MSC Anna" }, anyone)).toEqual({
      invalid: "Give the voyage, or write the week in Vessel (WEEK 44) while the vessel is not known.",
    });
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, pol: "  " }, anyone)).toEqual({ invalid: "Give the Port of Loading." });
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, containerType: "40' XX" }, anyone)).toEqual({ invalid: "Pick the container type." });
  });

  it("lets only managers move the box costs once a container has some (K13); the cut-off and the vessel stay anyone's", () => {
    const costed = { ...anyone, costedContainers: [1] };
    const denied = "This sailing has box costs: only managers and admins change its container type or its number of containers.";
    expect(sailingEdit(stored, { containerCount: 2, cutoffDate: null }, costed)).toEqual({ denied });
    // The departure date is anyone's, box costs or not (Owl Council 2, L5): a vessel slips while the manager is away. The change is recorded.
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, departureDate: "2026-12-10" }, costed)).toMatchObject({ changes: [expect.objectContaining({ kind: "departure", newNote: "2026-12-10" })] });
    expect(sailingEdit(stored, { containerCount: 2, cutoffDate: null, departureDate: "2026-12-10" }, costed)).toEqual({ denied });
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, containerType: "20' DC" }, costed)).toEqual({ denied });
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: "2026-12-01", vessel: "MSC Anna", voyage: "445W" }, costed)).toHaveProperty("changes");
    expect(sailingEdit(stored, { containerCount: 2, cutoffDate: null, containerType: "20' DC" }, { ...costed, mayMoveCosts: true })).toHaveProperty("changes");
  });

  it("lets anyone change the container type while no box cost is set", () => {
    expect(sailingEdit(stored, { containerCount: 1, cutoffDate: null, containerType: "20' DC" }, anyone)).toMatchObject({
      changes: [{ kind: "container_type", oldNote: "40' HC", newNote: "20' DC" }],
    });
  });

  it("refuses details that cannot be saved, before who may change them", () => {
    expect(sailingEdit({ ...stored, departureDate: "2026-12-10" }, { containerCount: 1, cutoffDate: "2026-12-31" }, { ...anyone, costedContainers: [1] })).toEqual({
      invalid: "The cut-off cannot be after the departure date.",
    });
  });

  it("lets anyone move the departure date until the sailing has left, then managers only (Test Council S1-Q2 (b))", () => {
    const left = { ...stored, departureDate: "2026-11-20", stage: "departed" };
    expect(sailingEdit(left, { containerCount: 1, cutoffDate: null, departureDate: "2026-11-21" }, anyone)).toEqual({ denied: "This sailing has left: only managers and admins move its departure date, the day it left." });
    expect(sailingEdit(left, { containerCount: 1, cutoffDate: null, departureDate: "2026-11-21" }, { ...anyone, mayMoveCosts: true })).toMatchObject({ changes: [expect.objectContaining({ kind: "departure" })] });
    // The rest of a sailing that has left stays anyone's, and so does a date sent back as it is.
    expect(sailingEdit(left, { containerCount: 1, cutoffDate: null, departureDate: "2026-11-20", hub: "Brno (CZBRQ)" }, anyone)).toHaveProperty("changes");
    // Still Open or Closed for cargo with its date passed (it slipped): anyone moves it.
    expect(sailingEdit({ ...left, stage: "closed" }, { containerCount: 1, cutoffDate: null, departureDate: "2026-11-27" }, anyone)).toHaveProperty("changes");
  });

  it("moves the departure date of a sailing that has left to no day to come, as setting it to Departed refuses one", () => {
    const manager = { ...anyone, mayMoveCosts: true };
    const left = { ...stored, departureDate: "2026-11-20", stage: "departed" };
    const to = (departureDate: string, from: typeof left) => sailingEdit(from, { containerCount: 1, cutoffDate: null, departureDate }, manager);
    expect(to("2026-11-24", left)).toEqual({ invalid: "The actual departure cannot be after today." });
    expect(to(TODAY, left)).toHaveProperty("changes");
    // One stored so already does not lock the rest; one still to leave takes any day.
    expect(to("2026-12-01", { ...left, departureDate: "2026-12-01" })).toHaveProperty("changes");
    expect(to("2026-12-01", { ...left, stage: "closed" })).toHaveProperty("changes");
  });

  it("refuses taking off a container that got box costs after the dialog was opened: it never said so", () => {
    const three = { ...stored, containerCount: 3 };
    const take = (containerCount: number, costedContainers: number[], costsShown?: number[] | null) => sailingEdit(three, { containerCount, cutoffDate: null }, { today: TODAY, mayMoveCosts: true, costedContainers, costsShown });
    expect(take(2, [1, 3], [1])).toEqual({ invalid: expect.stringMatching(/^Container 3 got box costs while this dialog was open\. .*Nothing was saved/) });
    expect(take(1, [2, 3], [])).toEqual({ invalid: expect.stringMatching(/^Containers 2, 3 got box costs/) });
    // Shown, so said in the dialog; a container that stays; no container taken off; a caller that does not say.
    expect(take(2, [1, 3], [1, 3])).toHaveProperty("changes");
    expect(take(2, [1, 2], [])).toHaveProperty("changes");
    expect(take(3, [3], [])).toHaveProperty("changes");
    expect(take(2, [3], null)).toHaveProperty("changes");
    expect(take(2, [3])).toHaveProperty("changes");
  });

  it("never clears the departure date of a sailing that has left, for anyone: leaving required it", () => {
    for (const stage of ["departed", "arrived", "devanned"]) {
      const left = { ...stored, departureDate: "2026-11-20", stage };
      expect(sailingEdit(left, { containerCount: 1, cutoffDate: null, departureDate: null }, anyone), stage).toEqual({ invalid: DEPARTURE_KEPT });
      expect(sailingEdit(left, { containerCount: 1, cutoffDate: null, departureDate: null }, { ...anyone, mayMoveCosts: true }), stage).toEqual({ invalid: DEPARTURE_KEPT });
    }
    expect(DEPARTURE_KEPT).toBe("This sailing has left: its departure date is the day it left and cannot be cleared. Change it to another day instead.");
    // Left out, it stays; before it has left, it may be cleared; a stage not known is not judged.
    expect(sailingEdit({ ...stored, departureDate: "2026-11-20", stage: "departed" }, { containerCount: 1, cutoffDate: null }, anyone)).toHaveProperty("changes");
    expect(sailingEdit({ ...stored, departureDate: "2026-11-20", stage: "closed" }, { containerCount: 1, cutoffDate: null, departureDate: null }, anyone)).toMatchObject({ changes: [expect.objectContaining({ kind: "departure" })] });
    expect(sailingEdit({ ...stored, departureDate: "2026-11-20" }, { containerCount: 1, cutoffDate: null, departureDate: null }, anyone)).toHaveProperty("changes");
  });
});

describe("the cut-off of a sailing that leaves", () => {
  it("moves to the day it left when it was after it, and stays otherwise", () => {
    expect(cutoffOnLeaving("2026-11-25", "2026-11-22")).toBe("2026-11-22");
    expect(cutoffOnLeaving("2026-11-22", "2026-11-22")).toBeNull();
    expect(cutoffOnLeaving("2026-11-20", "2026-11-22")).toBeNull();
    expect(cutoffOnLeaving(null, "2026-11-22")).toBeNull();
  });
});

describe("removing a sailing made by mistake", () => {
  const empty = { linkedShipments: 0, costedContainers: [] };

  it("is for managers and admins", () => {
    expect(sailingRemovalRefusal(empty, false)).toEqual({ denied: "Only managers and admins remove a sailing." });
    expect(sailingRemovalRefusal(empty, true)).toBeNull();
  });

  it("is refused while the sailing holds a shipment or a box cost", () => {
    expect(sailingRemovalRefusal({ ...empty, linkedShipments: 1 }, true)).toEqual({ refused: "This sailing has 1 shipment linked: move or remove it first." });
    expect(sailingRemovalRefusal({ ...empty, linkedShipments: 3 }, true)).toEqual({ refused: "This sailing has 3 shipments linked: move or remove them first." });
    expect(sailingRemovalRefusal({ ...empty, costedContainers: [1] }, true)).toEqual({ refused: "This sailing has box costs: clear them first." });
  });

  it("names the cancelled shipments among those linked: the list of sailings does not count them", () => {
    expect(sailingRemovalRefusal({ ...empty, linkedShipments: 1, cancelledShipments: 1 }, true)).toEqual({ refused: "This sailing still has 1 cancelled shipment linked: move or remove it on Linked shipments first." });
    expect(sailingRemovalRefusal({ ...empty, linkedShipments: 2, cancelledShipments: 2 }, true)).toEqual({ refused: "This sailing still has 2 cancelled shipments linked: move or remove them on Linked shipments first." });
    expect(sailingRemovalRefusal({ ...empty, linkedShipments: 3, cancelledShipments: 1 }, true)).toEqual({ refused: "This sailing has 3 shipments linked (1 of them cancelled): move or remove them first." });
  });

  it("is refused while it has a live Master Job, saying where to unlink it; a deleted one holds nothing", () => {
    expect(sailingRemovalRefusal({ ...empty, masterJob: "MCZCONSOL00000030" }, true)).toEqual({ refused: "This sailing has the Master Job MCZCONSOL00000030: unlink it on Linked shipments first." });
    expect(sailingRemovalRefusal({ ...empty, masterJob: null }, true)).toBeNull();
  });
});

describe("moving a shipment to another sailing", () => {
  const from = { id: "a", serviceId: "s1" };
  const TODAY = "2026-11-25";
  const to = (more = {}) => ({ id: "b", serviceId: "s1", stage: "open", departureDate: null as string | null, ...more });

  it("goes to another sailing of the same service, with a reason", () => {
    expect(moveRefusal(from, to(), "Box full, rolled to next week", TODAY)).toBeNull();
  });

  it("is refused without a target, to the same sailing, to another service, or without a reason", () => {
    expect(moveRefusal(from, null, "x", TODAY)).toBe("The sailing to move it to was not found.");
    expect(moveRefusal(from, to({ id: "a" }), "x", TODAY)).toBe("Pick another sailing to move it to.");
    expect(moveRefusal(from, to({ serviceId: "s2" }), "x", TODAY)).toBe("A shipment moves only to another sailing of the same service.");
    expect(moveRefusal(from, to(), "   ", TODAY)).toBe("Say why the shipment is moved.");
    expect(moveRefusal(from, to(), "   ", TODAY, true)).toBe("Say why the shipments are moved.");
    expect(moveRefusal(from, to(), "x".repeat(301), TODAY)).toContain("at most 300");
  });

  it("goes only to a sailing still to come: not one that has left by its stage or by its date (Council Outlay 14, A1)", () => {
    expect(moveRefusal(from, to({ stage: "departed" }), "x", TODAY)).toBe("The sailing to move it to is set to Departed: a shipment moves only to a sailing still to come.");
    expect(moveRefusal(from, to({ stage: "devanned", departureDate: "2026-12-20" }), "x", TODAY)).toContain("is set to Devanned");
    expect(moveRefusal(from, to({ departureDate: "2026-11-24" }), "x", TODAY)).toBe("The sailing to move it to left on 24.11.2026: a shipment moves only to a sailing still to come.");
    // Its day of departure, and a sailing closed for cargo, still count as to come.
    expect(moveRefusal(from, to({ departureDate: TODAY }), "x", TODAY)).toBeNull();
    expect(moveRefusal(from, to({ stage: "closed" }), "x", TODAY)).toBeNull();
  });
});

describe("a sailing's facts beside one of its shipments (Council Outlay 14, A3)", () => {
  const CANCELLED = "Cancelled Shipment";
  const named = { vessel: "MSC Anna", voyage: "445W", ...PORTS, containerCount: 1, cutoffDate: "2026-12-03", departureDate: "2026-12-10" };
  const job = (more = {}) => ({ status: "Booked [IMP]", masterJobId: null, vessel: "", voyage: "", estimatedDeparture: null, closingDate: null, actualDeparture: null, pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", ...more });

  it("gives the vessel, the voyage, and the departure as ETD - never the cut-off, which is not the carrier's closing", () => {
    expect(shipmentFactsDiff(named, job(), CANCELLED)).toEqual({
      changes: [
        { field: "vessel", label: "Vessel", old: "", next: "MSC Anna" },
        { field: "voyage", label: "Voyage", old: "", next: "445W" },
        { field: "estimatedDeparture", label: "ETD", old: "", next: "2026-12-10" },
      ],
      mismatches: [],
      skipped: null,
    });
  });

  it("changes nothing on a shipment that agrees, and says what it would overwrite on one that differs", () => {
    expect(shipmentFactsDiff(named, job({ vessel: "MSC Anna", voyage: "445W", estimatedDeparture: "2026-12-10", closingDate: "2026-12-03" }), CANCELLED).changes).toEqual([]);
    expect(shipmentFactsDiff(named, job({ vessel: "MSC Anna", voyage: "445W", estimatedDeparture: "2026-12-08", closingDate: "2026-12-03" }), CANCELLED).changes).toEqual([
      { field: "estimatedDeparture", label: "ETD", old: "2026-12-08", next: "2026-12-10" },
    ]);
    // The same vessel and voyage in other capitals are no other ones.
    expect(shipmentFactsDiff(named, job({ vessel: "Msc ANNA", voyage: "445w", estimatedDeparture: "2026-12-10", closingDate: "2026-12-03" }), CANCELLED).changes).toEqual([]);
  });

  it("never writes a week as a vessel, and never blanks what the sailing does not have", () => {
    const week = { ...named, vessel: "WEEK 51", voyage: "", cutoffDate: null, departureDate: null };
    expect(shipmentFactsDiff(week, job({ vessel: "MSC Old", voyage: "001E", estimatedDeparture: "2026-12-01", closingDate: "2026-11-25" }), CANCELLED).changes).toEqual([]);
    expect(shipmentFactsDiff({ ...week, departureDate: "2026-12-17" }, job(), CANCELLED).changes.map((c) => c.field)).toEqual(["estimatedDeparture"]);
  });

  it("leaves a shipment in a master job, a cancelled one and a departed one alone, and says why", () => {
    expect(shipmentFactsDiff(named, job({ masterJobId: "m1" }), CANCELLED).skipped).toBe("In a master job: its vessel and dates come from there.");
    expect(shipmentFactsDiff(named, job({ masterJobId: "m1" }), CANCELLED).fromMasterJob).toBe(true);
    expect(shipmentFactsDiff(named, job({ masterJobId: "m1", actualDeparture: "2026-12-10" }), CANCELLED)).not.toHaveProperty("fromMasterJob");
    expect(shipmentFactsDiff(named, job({ status: CANCELLED }), CANCELLED).skipped).toBe("Cancelled.");
    // Left behind, it is not in this box: "The sailing moved" and the copy write nothing to it.
    expect(shipmentFactsDiff(named, job({ loadState: "short_shipped" }), CANCELLED).skipped).toBe("Short-shipped: it is not in this box.");
    expect(shipmentFactsDiff(named, job({ loadState: "loaded" }), CANCELLED).skipped).toBeNull();
    expect(shipmentFactsDiff(named, job({ actualDeparture: "2026-12-10" }), CANCELLED).skipped).toBe("Has departed already.");
  });

  it("names a port that differs and never copies it; the same port written another way is the same", () => {
    expect(shipmentFactsDiff(named, job({ pol: "Ningbo (CNNGB)", pod: "HAMBURG (deham)" }), CANCELLED).mismatches).toEqual([{ label: "Port of Loading", shipment: "Ningbo (CNNGB)", sailing: "Shanghai (CNSHA)" }]);
    expect(shipmentFactsDiff(named, job({ pol: "", pod: "" }), CANCELLED).mismatches).toEqual([]);
  });
});

describe("a sailing's stage (Council Outlay 14, C3)", () => {
  it("records a change of stage in words, and nothing for the stage it has", () => {
    expect(stageChange("open", "closed")).toEqual({ change: { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Open", newNote: "Closed for cargo" } });
    // Set back after a mistake: any order is taken.
    expect(stageChange("departed", "open")).toEqual({ change: { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Departed", newNote: "Open" } });
    expect(stageChange("arrived", "arrived")).toEqual({ change: null });
    expect(stageChange("open", "sunk")).toHaveProperty("error");
    expect(stageChange("open", undefined)).toHaveProperty("error");
  });

  it("asks for a reason to link from Closed for cargo on", () => {
    expect(linkReasonRefusal("open", undefined)).toBeNull();
    expect(linkReasonRefusal("open", "")).toBeNull();
    expect(linkReasonRefusal("closed", "  ")).toBe("This sailing is closed for cargo: say why the shipment still goes on it.");
    expect(linkReasonRefusal("departed", undefined)).toContain("departed");
    expect(linkReasonRefusal("closed", "Carrier took it late")).toBeNull();
    expect(linkReasonRefusal("closed", "x".repeat(LINK_REASON_MAX + 1))).toContain(`${LINK_REASON_MAX} characters`);
  });

  it("knows which stages mean the sailing has left", () => {
    expect(SAILING_STAGES.filter(stageHasLeft)).toEqual(["departed", "arrived", "devanned"]);
    expect(isSailingStage("closed")).toBe(true);
    expect(isSailingStage("Closed")).toBe(false);
  });

  it("is late past its departure date, without one past its cut-off, until it is set to Departed (CO31-0572)", () => {
    const late = (departureDate: string | null, cutoffDate: string | null, stage = "open") => sailingLate({ departureDate, cutoffDate, stage }, "2026-11-24");
    expect([late("2026-11-23", null), late(null, "2026-11-23"), late(null, "2026-11-23", "closed")]).toEqual([true, true, true]);
    expect([late("2026-12-01", "2026-11-20"), late(null, "2026-11-24"), late(null, null), late(null, "2026-11-23", "departed")]).toEqual([false, false, false, false]);
  });
});

describe("a week that does not exist", () => {
  it("is said to be no week, instead of asking for a voyage (group run 9 Dec, S24-095)", () => {
    expect(checkSailingFacts({ vessel: "WEEK 54", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC" })).toEqual({
      error: "Week 54 does not exist: write a week from 1 to 53 (WEEK 44).",
    });
  });
});

// Test run MJ31, fault 95: Departed set by mistake kept its day as the planned Departure and Cut-off once set back to Open.
describe("datesBeforeLeaving", () => {
  const left = new Date("2026-12-29T09:00:00.000Z");
  const record = [
    { kind: "stage", oldNote: "Departed", newNote: "Arrived", changedAt: new Date("2026-12-30T09:00:00.000Z") },
    { kind: "stage", oldNote: "Closed for cargo", newNote: "Departed · goes ahead", changedAt: left },
    { kind: "departure", oldNote: "2027-01-08", newNote: "2026-12-29", changedAt: left },
    { kind: "cutoff", oldNote: "2027-01-06", newNote: "2026-12-29", changedAt: left },
    // An older change of the plan is not what leaving wrote over.
    { kind: "departure", oldNote: "2027-01-01", newNote: "2027-01-08", changedAt: new Date("2026-12-20T09:00:00.000Z") },
  ];

  it("gives back the planned dates the latest leaving wrote over, whatever stage it has come to since", () => {
    expect(datesBeforeLeaving(record, { departureDate: "2026-12-29", cutoffDate: "2026-12-29" })).toEqual({ departureDate: "2027-01-08", cutoffDate: "2027-01-06", cutoffTime: "" });
    // With the hour it had.
    expect(datesBeforeLeaving(record.map((r) => (r.kind === "cutoff" ? { ...r, oldNote: "2027-01-06 14:00" } : r)), { departureDate: "2026-12-29", cutoffDate: "2026-12-29" })).toMatchObject({ cutoffDate: "2027-01-06", cutoffTime: "14:00" });
  });

  it("keeps a date changed by hand since, and a cut-off that would then be after the departure", () => {
    expect(datesBeforeLeaving(record, { departureDate: "2026-12-30", cutoffDate: "2026-12-29" })).toEqual({});
    expect(datesBeforeLeaving(record, { departureDate: "2026-12-29", cutoffDate: "2026-12-28" })).toEqual({ departureDate: "2027-01-08" });
  });

  it("clears a departure date that was not planned, and changes nothing when leaving moved no date", () => {
    const unplanned = [record[1]!, { ...record[2]!, oldNote: "" }];
    expect(datesBeforeLeaving(unplanned, { departureDate: "2026-12-29", cutoffDate: null })).toEqual({ departureDate: null });
    expect(datesBeforeLeaving([record[1]!, record[4]!], { departureDate: "2027-01-08", cutoffDate: null })).toEqual({});
    expect(datesBeforeLeaving([], { departureDate: "2027-01-08", cutoffDate: null })).toEqual({});
  });
});

describe("two cut-offs, each with an hour (Council Outlay 19, K12)", () => {
  const now = { day: "2026-12-20", time: "14:00" };
  const at = (cutoffDate: string | null, cutoffTime = "", stage = "open") => ({ stage, cutoffDate, cutoffTime });

  it("pass at their hour, and without one at the end of their day", () => {
    expect([at("2026-12-20", "13:59"), at("2026-12-20", "14:00"), at("2026-12-20", "14:01"), at("2026-12-20"), at("2026-12-19"), at(null)].map((s) => cutoffPassed(s, now))).toEqual([true, true, false, false, true, false]);
  });

  it("close an Open sailing for linking: a reason is asked, never a refusal", () => {
    expect([closedByCutoff(at("2026-12-19"), now), closedByCutoff(at("2026-12-19", "", "closed"), now)]).toEqual([true, false]);
    expect([linkAsksReason(at("2026-12-19"), now), linkAsksReason(at("2026-12-21"), now), linkAsksReason(at("2026-12-21", "", "closed"), now)]).toEqual([true, false, true]);
    expect(linkReasonRefusal("open", " ", true)).toBe("The cut-off of this sailing has passed: say why the shipment still goes on it.");
    expect(linkReasonRefusal("open", "Carrier took it", true)).toBeNull();
    expect(linkReasonRefusal("open", undefined)).toBeNull();
  });

  it("keep their hour with their day: left out it stays, and goes when the day changes", () => {
    const stored = { cutoffDate: "2026-12-20", cutoffTime: "14:00", docsCutoffDate: "2026-12-18", docsCutoffTime: "12:00" };
    expect(cutoffsOf({ cutoffDate: "2026-12-20" }, stored)).toEqual(stored);
    expect(cutoffsOf({ cutoffDate: "2026-12-21" }, stored)).toMatchObject({ cutoffDate: "2026-12-21", cutoffTime: "", docsCutoffTime: "12:00" });
    expect(cutoffsOf({ cutoffDate: null, docsCutoffDate: null }, stored)).toEqual({ cutoffDate: null, cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "" });
  });

  it("are refused with a wrong hour, an hour without its day, and documents after the departure", () => {
    const problem = (more: object) => sailingDetailsProblem({ containerCount: 1, cutoffDate: "2026-12-14", departureDate: "2026-12-18", ...more }, TODAY);
    expect(problem({ cutoffTime: "14:00", docsCutoffDate: "2026-12-18", docsCutoffTime: "09:30" })).toBeNull();
    expect(problem({ cutoffTime: "25:00" })).toBe("The hour of the cut-off is not a time: write it as 14:00.");
    expect(problem({ docsCutoffTime: "09:30" })).toBe("Give the day of the documents cut-off too, or clear its hour.");
    expect(problem({ docsCutoffDate: "2026-12-19" })).toBe("The documents cut-off cannot be after the departure date.");
  });
});
