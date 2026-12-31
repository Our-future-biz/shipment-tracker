import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { bookingForm, bookingOverWords, bookingProblem, bookingRequest, chargeWords, withShipment, type BookingForm, acceptWords, acceptedNote, figuresDiffer, goodsDiffer, refuseWords } from "./agentBooking";
import { breakEvenMark, fillWords, waitingPartWords, type BoxMeter } from "./boxUtilization";

const ready: BookingForm = { ...bookingForm(null), shipper: "Tools", consignee: "Trade", colli: 4, weightKg: 1200, volumeCbm: 5.5 };
const meter = (used: number, waiting?: number): BoxMeter => ({ used, limit: 60, max: 76, pct: Math.floor((used / 60) * 100), free: 60 - used, state: "room", ...(waiting ? { waiting } : {}) });

describe("the agent's booking form", () => {
  it("is sent once its cargo is whole; the parties of a shipment picked are not typed", () => {
    expect(bookingProblem(ready, false)).toBeNull();
    expect(bookingProblem({ ...ready, shipper: "" }, false)).toBe("Give the shipper.");
    expect(bookingProblem({ ...ready, shipper: "" }, true)).toBeNull();
    expect(bookingProblem({ ...ready, volumeCbm: null }, false)).toMatch(/volume/);
    expect(bookingProblem({ ...ready, dangerous: true }, false)).toMatch(/UN number/);
    expect(bookingProblem({ ...ready, dangerous: true, adrUn: "UN 1263", adrClass: "3" }, false)).toBeNull();
  });

  it("takes a dangerous goods class only as the server does", () => {
    const withClass = (adrClass: string) => bookingProblem({ ...ready, dangerous: true, adrUn: "1263", adrClass }, false);
    for (const adrClass of ["3", " 6.1 ", "1.4G", "1.4g"]) expect(withClass(adrClass), adrClass).toBeNull();
    for (const adrClass of ["", "10", "0", "3.", "class 3"]) expect(withClass(adrClass), adrClass).toBe("Dangerous goods: give the class (e.g. 3 or 6.1).");
  });

  it("asks a routed shipment for its money, leaves out rows nobody typed in, and sends none for a nominated one", () => {
    const routed: BookingForm = { ...ready, kind: "routed" };
    expect(bookingProblem(routed, false)).toMatch(/revenue, its collectables or both/);
    const filled: BookingForm = { ...routed, charges: [{ key: 1, type: "collectable", what: "Origin charges", amount: 300, currency: "USD" }, ...routed.charges] };
    expect(bookingProblem(filled, false)).toBeNull();
    expect(bookingRequest(filled).charges).toEqual([{ type: "collectable", what: "Origin charges", amount: 300, currency: "USD" }]);
    expect(bookingProblem({ ...routed, charges: [{ key: 1, type: "revenue", what: "", amount: 5, currency: "EUR" }] }, false)).toMatch(/^Revenue: say what it is for/);
    expect(bookingRequest({ ...filled, kind: "nominated" }).charges).toEqual([]);
  });

  it("fills in a shipment picked, with an unknown figure left empty, and empties again without it", () => {
    const s: interfaces.AgentShipmentToBook = { id: "s1", jobNumber: "CZ1", shipper: "A", consignee: "B", cargoDescription: "Shoes", colli: 3, weightKg: 0, volumeCbm: 2, dangerous: true };
    expect(withShipment(ready, s)).toMatchObject({ shipmentId: "s1", shipper: "A", colli: 3, weightKg: null, volumeCbm: 2, dangerous: true });
    expect(withShipment(withShipment(ready, s), null)).toMatchObject({ shipmentId: null, shipper: "", colli: null, dangerous: false });
    // The UN number and class typed for the cargo before are not this one's.
    const typed: BookingForm = { ...ready, dangerous: true, adrUn: "1263", adrClass: "3" };
    expect(withShipment(typed, s)).toMatchObject({ dangerous: true, adrUn: "", adrClass: "" });
    expect(withShipment(typed, null)).toMatchObject({ dangerous: false, adrUn: "", adrClass: "" });
  });

  it("warns of a box it would overfill, counting a changed booking once", () => {
    const box = { volume: meter(58), weight: null };
    expect(bookingOverWords(box, { weightKg: null, volumeCbm: 1 }, null)).toBeNull();
    expect(bookingOverWords(box, { weightKg: null, volumeCbm: 5 }, null)).toBe("This would bring the box's volume to 105%, over its limit. You can still send it.");
    expect(bookingOverWords(box, { weightKg: null, volumeCbm: 5 }, { weightKg: 1, volumeCbm: 4 })).toBeNull();
  });

  it("says an amount with its kind", () => {
    expect(chargeWords({ type: "revenue", what: "Ocean freight", amount: 1250, currency: "EUR" })).toBe("Revenue · Ocean freight: 1,250.00 EUR");
  });
});

describe("a box with agent bookings waiting", () => {
  it("says their part, and breaks even by the loaded cargo alone", () => {
    expect(waitingPartWords("volume", meter(30, 10))).toBe("of it 10 cbm in agent bookings waiting");
    expect(waitingPartWords("volume", meter(30))).toBe("");
    expect(breakEvenMark("volume", meter(30, 10), 1.5)?.words).toMatch(/^Break-even at 30 cbm,/);
    expect(fillWords({ volume: { pct: 50, state: "room" }, weight: null, fullPct: 50, shipments: 1, missing: 0, waiting: 2 })).toBe("Volume 50% · 1 shipment · 2 agent bookings waiting, counted in");
  });
});

describe("our people's answer", () => {
  const b = { id: "b", kind: "routed" as const, jobNumber: "", shipper: "Tools", consignee: "Trade", reference: "", colli: 4, weightKg: 1200, volumeCbm: 5, freightTons: 5, dangerous: false, adr: "", bookedByName: "Wang", agentName: "Sino", cargoDescription: "", charges: [{ type: "revenue" as const, what: "Freight", amount: 1, currency: "EUR" }], notCounted: "", shipment: null, inBox: false, declaredGoods: "none" as const, ownAdr: [], bookedAt: "", updatedAt: "" };
  it("says what accepting does: who pays, and where the money goes", () => {
    const words = acceptWords(b).join(" ");
    expect(words).toMatch(/Customer and Agent: Sino/);
    expect(words).toMatch(/Revenue becomes selling lines/);
    expect(words).not.toMatch(/Collectables/);
    expect(acceptWords({ ...b, kind: "nominated", charges: [] }).join(" ")).toMatch(/The customer stays empty/);
    expect(acceptWords({ ...b, charges: [{ type: "collectable", what: "Origin", amount: 1, currency: "EUR" }] }).join(" ")).toMatch(/Collect for agent.*not in Earnings/);
  });
  it("says where the shipment's own figures are others than the agent booked", () => {
    const own = { id: "s", colli: 4, weightKg: 1500, volumeCbm: 5 };
    expect(figuresDiffer(b)).toBeNull();
    expect(figuresDiffer({ ...b, shipment: { ...own, weightKg: 1200 } })).toBeNull();
    expect(figuresDiffer({ ...b, shipment: own })).toMatch(/1,500 kg, not 1,200 kg/);
    expect(acceptWords({ ...b, jobNumber: "CZ1", shipment: own })).toEqual(["CZ1 goes in the box, with its own figures."]);
  });
  it("names nobody as Person in Charge of the new shipment when a superadmin accepts", () => {
    expect(acceptWords(b)[0]).toMatch(/with you as its Person in Charge/);
    expect(acceptWords(b, true)[0]).toMatch(/with no Person in Charge: name one on the shipment/);
  });
  it("says what becomes of a booking whose shipment is in the box already, accepted or refused", () => {
    const here = { ...b, jobNumber: "CZ1", shipment: { id: "s", colli: 4, weightKg: 1200, volumeCbm: 5 }, inBox: true };
    expect(acceptWords(here)).toEqual(["CZ1 is in the box already: the agent sees its booking as accepted, and nothing else in the box changes."]);
    expect(refuseWords(here)).toBe("CZ1 stays in the box, where one of us put it: only the booking is refused.");
    expect(refuseWords({ ...here, inBox: false })).toBe("Its cargo leaves the box's figures at once. CZ1 itself stays as it is.");
    expect(refuseWords(b)).toBe("Its cargo leaves the box's figures at once.");
  });
  it("says what becomes of the dangerous goods the agent declared on our shipment", () => {
    const ours = { ...b, jobNumber: "CZ1", shipment: { id: "s", colli: 4, weightKg: 1200, volumeCbm: 5 }, dangerous: true, adr: "UN 1263 · class 3" };
    expect(acceptWords({ ...ours, declaredGoods: "write" })[1]).toBe("The dangerous goods the agent declared, UN 1263 · class 3, are written on CZ1.");
    expect(acceptWords({ ...ours, declaredGoods: "mark" })[1]).toMatch(/several cargo lines: put UN 1263 · class 3 on the right one yourself/);
    const differs = { ...ours, declaredGoods: "differs" as const, ownAdr: ["UN 1950 · class 2"] };
    expect(acceptWords(differs)).toHaveLength(1);
    expect(goodsDiffer(differs)).toBe("CZ1 names UN 1950 · class 2, the agent declared UN 1263 · class 3. The shipment keeps its own: check with the agent which is right.");
    expect(goodsDiffer(ours)).toBeNull();
  });
});

it("tells the agent when an accepted shipment is not in the box any more", () => {
  expect(acceptedNote({ shipmentIs: "in_box" })).toBe("");
  expect(acceptedNote({ shipmentIs: "off_sailing" })).toMatch(/no longer on this sailing/);
  expect(acceptedNote({ shipmentIs: "cancelled" })).toMatch(/cancelled/);
});
