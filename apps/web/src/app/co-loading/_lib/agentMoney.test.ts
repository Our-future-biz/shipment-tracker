import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { bookingRequest, bookingForm, chargeForms, bookingProblem } from "./agentBooking";
import { acceptCostWords, againstCost, agentChargeOptions, goesToKind, goesToWords, boxCostWords, canAdd, changedWords, chargeNote, chargeStatusText, chargePlace, chargeText, pickedProblem, totalLines, unusualWords, versionsShown } from "./agentMoney";

const cost = (more: Partial<interfaces.AgentCostToDecide>): interfaces.AgentCostToDecide => ({ id: "c", serviceId: "s", sailing: { id: "x", name: "MSC ANNA 041E" }, jobNumber: "CZ1", containerNo: 0, what: "CFS", amount: 60, currency: "USD", status: "waiting", reason: "", askedAt: "", decidedAt: null, updatedAt: "", shipmentId: "j", shipper: "", askedByName: "", boxCost: null, ...more });

describe("a charge picked from the list", () => {
  it("says its plain name with the note, and gives the note back", () => {
    expect([chargeText("ocean_freight", ""), chargeText("ocean_freight", " week 2 "), chargeText("other", "Fumigation")]).toEqual(["Ocean freight", "Ocean freight – week 2", "Fumigation"]);
    for (const [code, note] of [["ocean_freight", ""], ["ocean_freight", "a – b"], ["other", "Fumigation"]] as const) expect(chargeNote(code, chargeText(code, note))).toBe(note);
    expect(chargeNote("ocean_freight", "Something else")).toBe("Something else");
  });

  it("is offered as sea LCL has it, with Other", () => {
    const codes = agentChargeOptions().map((o) => o.value);
    expect(codes).toEqual(expect.arrayContaining(["ocean_freight", "cfs_origin", "other"]));
    expect(codes).not.toContain("fcl_thc_destination");
  });

  it("needs a pick, a note for Other and an amount", () => {
    expect(pickedProblem({ code: "", note: "x", amount: 5 })).toMatch(/list/);
    expect(pickedProblem({ code: "other", note: " ", amount: 5 })).toMatch(/note/);
    expect(pickedProblem({ code: "cfs_origin", note: "", amount: 0 })).toMatch(/above 0/);
    expect(pickedProblem({ code: "cfs_origin", note: "", amount: 5 })).toBeNull();
  });

  it("leaves a booking from before the list as it was worded", () => {
    const old = [{ type: "revenue" as const, what: "Freight all in", amount: 100, currency: "EUR" }];
    const form = { ...bookingForm(null), kind: "routed" as const, shipper: "A", consignee: "B", colli: 1, weightKg: 1, volumeCbm: 1, dangerous: false, charges: chargeForms(old) };
    expect(bookingProblem(form, false)).toBeNull();
    expect(bookingRequest(form).charges).toEqual(old);
  });
});

describe("the agent's money", () => {
  const agreed = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
  it("says what we made of an agreed amount, naming nobody", () => {
    expect(changedWords({ ...agreed, changed: null })).toBeNull();
    expect(changedWords({ ...agreed, changed: { now: 90, currency: "EUR", at: "2027-01-04T10:00:00Z" } })).toMatch(/^Now .*90.*changed by us on/);
    expect(changedWords({ ...agreed, changed: { now: null, currency: "EUR", at: "2027-01-04T10:00:00Z" } })).toMatch(/^Taken off by us on/);
  });

  it("says where a charge goes, and what stands there", () => {
    expect([chargePlace(cost({})), chargePlace(cost({ containerNo: 2, jobNumber: "" }))]).toEqual(["CZ1", "Container 2 of MSC ANNA 041E"]);
    expect(acceptCostWords(cost({}))).toMatch(/estimated cost on Costs Breakdown of CZ1/);
    // Invoiced already: agreed as a cost after invoicing (Council Outlay 19, F2).
    expect(acceptCostWords(cost({ invoiced: true }))).toMatch(/^CZ1 is invoiced to the customer already.*Expected list/);
    expect([chargeStatusText({ status: "accepted" }), chargeStatusText({ status: "accepted", afterInvoicing: true })]).toEqual(["Accepted", "Agreed, send your invoice"]);
    const box = cost({ shipmentId: null, containerNo: 1, boxCost: { kind: "origin", amount: 50, currency: "EUR", isDefault: true } });
    expect(acceptCostWords(box)).toBe("It goes into the origin box cost of container 1 of MSC ANNA 041E.");
    expect(boxCostWords(box)).toMatch(/50.*the service's default/);
    expect([canAdd(box), canAdd({ ...box, currency: "EUR" }), canAdd({ ...box, boxCost: null })]).toEqual([false, true, true]);
    expect(boxCostWords({ boxCost: { kind: "origin", amount: null, currency: "", isDefault: false } })).toBeNull();
  });

  it("adds up a booking and names a currency that is not the agent's", () => {
    const money = { totals: [{ currency: "EUR", revenue: 100, collectable: 20, czk: 3000 }, { currency: "CNY", revenue: 0, collectable: 5, czk: null }], unusual: ["CNY"], usual: ["EUR", "USD"] };
    const [eur, cny] = totalLines(money);
    expect(eur).toMatch(/^EUR: revenue .*collectable .*about/);
    expect(cny).toMatch(/^CNY: collectable .*no ČNB rate/);
    expect(unusualWords(money)).toMatch(/^CNY is not a currency we bill this agent in \(EUR, USD\)/);
    expect(unusualWords({ ...money, unusual: [] })).toBeNull();
  });

  it("shows the versions of the amounts once there is more than one, the last first", () => {
    const v = (byName: string) => ({ at: "", byName, byAgent: true, charges: [agreed] });
    expect(versionsShown([v("a")])).toEqual([]);
    expect(versionsShown(undefined)).toEqual([]);
    expect(versionsShown([v("a"), v("b")]).map((x) => x.byName)).toEqual(["b", "a"]);
  });
});

describe("the box cost a container's charge goes into (Council Outlay 19, F1)", () => {
  const costs = [
    { kind: "origin" as const, amount: 50, currency: "USD", isDefault: true },
    { kind: "ocean" as const, amount: null, currency: "", isDefault: false },
    { kind: "destination" as const, amount: 20, currency: "EUR", isDefault: false },
  ];
  const charge = { shipmentId: null, goesTo: "ocean" as const, boxCost: costs[1]!, boxCosts: costs };
  it("is the one its charge code names until the manager picks another", () => {
    expect(goesToKind(charge, null)).toBe("ocean");
    expect(goesToKind(charge, "destination")).toBe("destination");
    expect(goesToKind({ ...charge, goesTo: "extra" }, null)).toBeNull();
    expect(goesToKind({ ...charge, goesTo: "extra" }, "origin")).toBe("origin");
    expect(goesToKind({ ...charge, shipmentId: "job" }, "origin")).toBeNull();
    // An older API names no cost: the one it gives stands.
    expect(goesToKind({ shipmentId: null, boxCost: costs[0]! }, null)).toBe("origin");
  });
  it("is read against the cost picked", () => {
    expect(againstCost(charge, "destination").boxCost).toEqual(costs[2]);
    expect(againstCost(charge, null).boxCost).toBeNull();
  });
  it("says where it goes, and that an extra goes to the Master Job", () => {
    expect(goesToWords({ goesTo: "ocean" })).toMatch(/goes to Ocean Freight/);
    expect(goesToWords({ goesTo: "extra" })).toMatch(/enter it on the Master Job/);
    expect(goesToWords({})).toBe("");
  });
});
