import { describe, expect, it } from "vitest";
import { pickupHref } from "@/lib/warehouseLinks";
import { DIRECTIONS, directionOf, directionOfHandling, directionOfVisit, GLOSSARY, handlingOfDirection, PIN_MADE_WHERE, releaseGatesText, TERMS } from "./glossary";

describe("direction mapping", () => {
  it("maps visits", () => {
    expect(directionOfVisit("příjem")).toBe("Inbound");
    expect(directionOfVisit("výdej")).toBe("Outbound");
    expect(directionOfVisit("")).toBe("");
  });
  it("maps handling both ways and leaves other values alone", () => {
    expect(directionOfHandling("Import")).toBe("Outbound");
    expect(directionOfHandling("Export")).toBe("Inbound");
    expect(directionOfHandling("Transit")).toBe("Transit");
    expect(handlingOfDirection("Outbound")).toBe("Import");
    expect(handlingOfDirection("Inbound")).toBe("Export");
    expect(handlingOfDirection("Transit")).toBe("Transit");
  });
});

describe("releaseGatesText", () => {
  it("reads clear / blocked / released for outbound, n/a for inbound", () => {
    expect(releaseGatesText({ visit: "příjem", armed: true, impRelease: null })).toBe("n/a — inbound");
    expect(releaseGatesText({ visit: "výdej", armed: true, impRelease: null })).toBe("Clear");
    expect(releaseGatesText({ visit: "výdej", armed: false, impRelease: null })).toBe("Blocked");
    expect(releaseGatesText({ visit: "výdej", armed: false, impRelease: "2026-10-14T08:00:00Z" })).toBe("Released");
  });
});

describe("glossary", () => {
  it("explains the pick-up PIN", () => {
    expect(TERMS.pickupPin).toBe("Pick-up PIN");
    const entry = GLOSSARY.find((g) => g.term === TERMS.pickupPin);
    expect(entry?.meaning).toMatch(/Six digits/);
    expect(entry?.meaning).toMatch(/Pick-up PIN verified/);
    // Made where the gate reads it: the job's Warehouse tab, whose Pick-up is this module's for a position (Q17).
    expect(entry?.meaning).toMatch(/job's Warehouse tab → Pick-up/);
    expect(entry?.meaning).toMatch(/never read by the gate/);
  });

  it("says where the PIN is made and links the job's Warehouse tab", () => {
    expect(PIN_MADE_WHERE).toBe("Operations make the PIN on the job's Warehouse tab → Pick-up.");
    expect(pickupHref("5519a0c2-0000-4000-8000-000000000001")).toBe("/shipments/5519a0c2-0000-4000-8000-000000000001?tab=warehouse&sub=pickup");
  });

  it("explains the new references, archiving and voiding", () => {
    expect(GLOSSARY.find((g) => g.term === TERMS.warehouseRef)?.meaning).toMatch(/WCZ2026000001/);
    expect(GLOSSARY.find((g) => g.term === TERMS.archived)?.meaning).toMatch(/only by a manager/);
    // Test Council S3-04: the void no longer sends people to Shipments (the fence refuses them there).
    expect(GLOSSARY.find((g) => g.term === TERMS.voidStamp)?.meaning).toMatch(/the gate takes that day back on the shipment/);
    expect(GLOSSARY.find((g) => g.term === TERMS.voidStamp)?.meaning).not.toMatch(/correct it in Shipments/);
  });

  it("explains floor mode, the offline queue and dock slots", () => {
    expect(TERMS.floorMode).toBe("Floor mode");
    expect(GLOSSARY.find((g) => g.term === TERMS.floorMode)?.meaning).toMatch(/phone camera/);
    const waiting = GLOSSARY.find((g) => g.term === TERMS.waitingToSend)?.meaning;
    expect(waiting).toMatch(/PIN check and the WH release need a connection/);
    expect(waiting).toMatch(/12 hours/);
    expect(GLOSSARY.find((g) => g.term === TERMS.dockSlot)?.meaning).toMatch(/cannot be booked twice/);
  });
});

describe("containers, the tally, stuffing and the re-weigh", () => {
  const meaning = (term: string) => GLOSSARY.find((g) => g.term === term)?.meaning ?? "";
  it("explains the re-weigh as the warehouse means VGM", () => {
    expect(TERMS.reweigh).toBe("Re-weigh (VGM)");
    expect(meaning(TERMS.reweigh)).toMatch(/every LCL shipment/);
    expect(meaning(TERMS.reweigh)).toMatch(/more than the tolerance \(5 % unless changed in Warehouse settings\) off/);
    expect(meaning(TERMS.reweigh)).toMatch(/latest counts/);
  });
  it("explains the tick-off as the receipt and the stuffed container's gate-out as the release", () => {
    expect(meaning(TERMS.tickOff)).toMatch(/free time starts/);
    expect(meaning(TERMS.tickOff)).toMatch(/WCZ reference/);
    expect(meaning(`${TERMS.containerGateIn} / ${TERMS.containerGateOut}`)).toMatch(/storage clock stops/);
    expect(meaning(`${TERMS.stuffed} / ${TERMS.closeContainer}`)).toMatch(/seal number/);
    expect(meaning(TERMS.stuffingPlan)).toMatch(/capacity/);
    expect(meaning(TERMS.lifecycle)).toMatch(/Expected → Arrived/);
  });
  it("says where the storage clock starts and stops with containers", () => {
    const free = meaning("Free time / storage");
    expect(free).toMatch(/tick-off at the stripping tally/);
    expect(free).toMatch(/gate-out of the export container/);
  });
});

describe("glossary — stock, KPIs and supplier e-mail", () => {
  it("explains the customs deadline, the bonded register and manual lines", () => {
    expect(GLOSSARY.find((g) => g.term === TERMS.customsDeadline)?.meaning).toMatch(/90 days/);
    expect(GLOSSARY.find((g) => g.term === TERMS.customsDeadline)?.meaning).toMatch(/UCC art\. 149/);
    expect(GLOSSARY.find((g) => g.term === TERMS.customsWarehouse)?.meaning).toMatch(/no 90-day limit/);
    expect(GLOSSARY.find((g) => g.term === TERMS.bondedRegister)?.meaning).toMatch(/discharged/);
    expect(GLOSSARY.find((g) => g.term === TERMS.manualLine)?.meaning).toMatch(/picker/);
  });

  it("states where each KPI starts and stops", () => {
    expect(GLOSSARY.find((g) => g.term === TERMS.dwellTime)?.meaning).toMatch(/WH release/);
    expect(GLOSSARY.find((g) => g.term === TERMS.gateToReceipt)?.meaning).toMatch(/tally tick/);
    expect(GLOSSARY.find((g) => g.term === TERMS.reweighVarianceRate)?.meaning).toMatch(/5 %/);
  });

  it("explains Warehouse settings and recorded-only sends", () => {
    expect(GLOSSARY.find((g) => g.term === TERMS.warehouseSettings)?.meaning).toMatch(/only a manager/);
    expect(GLOSSARY.find((g) => g.term === TERMS.supplierEmail)?.meaning).toMatch(/Retry/);
    expect(GLOSSARY.find((g) => g.term === TERMS.recordedOnly)?.meaning).toMatch(/nothing is e-mailed/);
  });
});

describe("Domestic positions", () => {
  it("show as Domestic (in → out) and map back to the stored handling", () => {
    expect(directionOf({ visit: "příjem", handling: "Domestic" })).toBe("Domestic (in → out)");
    expect(directionOf({ visit: "příjem", handling: "Export" })).toBe("Inbound");
    expect(directionOf({ visit: "výdej", handling: "Import" })).toBe("Outbound");
    expect(directionOfHandling("Domestic")).toBe("Domestic (in → out)");
    expect(handlingOfDirection("Domestic (in → out)")).toBe("Domestic");
    expect(DIRECTIONS).toContain("Domestic (in → out)");
    // The Direction filter offers the same words the grid shows.
    expect(DIRECTIONS.map(handlingOfDirection)).toEqual(["Export", "Import", "Domestic"]);
    expect(GLOSSARY.find((g) => g.term.includes(TERMS.domestic))?.meaning).toMatch(/gate-in is its receipt/);
  });

  it("count their release gates (they leave through the WH release); other inbound cargo stays n/a", () => {
    expect(releaseGatesText({ visit: "příjem", handling: "Domestic", armed: true, impRelease: null })).toBe("Clear");
    expect(releaseGatesText({ visit: "příjem", handling: "Domestic", armed: true, impRelease: "2026-10-15T08:00:00Z" })).toBe("Released");
    expect(releaseGatesText({ visit: "příjem", handling: "Export", armed: true, impRelease: null })).toBe("n/a — inbound");
  });
});

describe("short, not arrived and capacity", () => {
  const meaning = (term: string) => GLOSSARY.find((g) => g.term === term)?.meaning ?? "";
  it("says Short is received with the colli counted and Not arrived is not received", () => {
    const m = meaning(`${TERMS.short} / ${TERMS.notArrived}`);
    expect(m).toMatch(/Short: the house is received with the colli counted/);
    expect(m).toMatch(/colli that did not come become a Short exception that holds the cargo/);
    expect(m).toMatch(/Not arrived: the house is not received; a Short exception for every piece/);
    expect(m).not.toMatch(/It stays in the container's list and is not received/);
  });
  it("gives the planning volume from the one table, not the old figures", () => {
    const m = meaning(TERMS.capacity);
    expect(m).toMatch(/inside volume × the planning share set in Co-Loading Settings \(85 % unless changed\)/);
    expect(m).toMatch(/40' HC 64\.9 cbm \/ 26,200 kg/);
    expect(m).not.toMatch(/76 cbm|31 cbm|28 200/);
  });
});
