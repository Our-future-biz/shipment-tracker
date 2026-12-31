import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { agentAge, addUp, askedOf, boxesFor, countsOf, overPlanWords, placesOf, proposalStart, routeWords, shipmentsWords, statusCounts, stillWithAgent, tickedAll, ticksFull } from "./agentQueue";

const sailing = (more: Partial<interfaces.AgentSailing>) => ({ id: "s", serviceId: "a", stage: "open", departureDate: null, pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC", ...more }) as interfaces.AgentSailing;

describe("the agent's queue", () => {
  it("counts only the statuses something stands at, in the order cargo goes", () => {
    expect(statusCounts([{ status: "loaded" }, { status: "waiting_box" }, { status: "loaded" }])).toEqual([{ status: "waiting_box", count: 1 }, { status: "loaded", count: 2 }]);
  });

  it("counts from the server's figures when the list is cut short, and says what is still with the agent", () => {
    const shipments = [{ status: "waiting_box", serviceId: "a" }, { status: "sailed", serviceId: "a" }, { status: "loaded", serviceId: "b" }] as interfaces.AgentQueueShipment[];
    expect(countsOf({ shipments, counts: null }, "a")).toEqual([{ status: "waiting_box", count: 1 }, { status: "sailed", count: 1 }]);
    expect(stillWithAgent({ shipments, counts: null }, "a")).toBe(1);
    const counts = [{ serviceId: "a", status: "sailed", count: 600 }, { serviceId: "a", status: "in_box", count: 40 }, { serviceId: "b", status: "in_box", count: 9 }] as interfaces.AgentQueueCount[];
    expect(countsOf({ shipments, counts }, "a")).toEqual([{ status: "in_box", count: 40 }, { status: "sailed", count: 600 }]);
    expect([stillWithAgent({ shipments, counts }, "a"), stillWithAgent(null, "a")]).toEqual([40, 0]);
  });

  it("offers the service's open boxes whose departure has not passed, without the one the cargo is in", () => {
    const all = [sailing({ id: "1" }), sailing({ id: "2", stage: "closed" }), sailing({ id: "3", serviceId: "b" }), sailing({ id: "4", departureDate: "2026-12-30" }), sailing({ id: "5", departureDate: "2026-12-31" })];
    expect(boxesFor(all, "a", "2026-12-31").map((s) => s.id)).toEqual(["1", "5"]);
    expect(boxesFor(all, "a", "2026-12-31", "1").map((s) => s.id)).toEqual(["5"]);
  });

  it("warns over the planned limit, by how much", () => {
    const added = addUp([{ weightKg: 1000, volumeCbm: 4 }, { weightKg: 500, volumeCbm: 2 }]);
    expect(added).toEqual({ shipments: 2, weightKg: 1500, volumeCbm: 6 });
    expect(overPlanWords({ cbm: 6, kg: 1500 }, added)).toBeNull();
    expect(overPlanWords({ cbm: 5, kg: 1000 }, added)).toMatch(/by 1 cbm and 500 kg\./);
    expect(overPlanWords({ cbm: null, kg: null }, added)).toBeNull();
    expect(overPlanWords({ cbm: -3, kg: null }, { weightKg: 10, volumeCbm: 0 })).toBeNull();
  });

  it("starts a proposed box from the service's last sailing, with no vessel or dates", () => {
    const all = [sailing({}), sailing({ pod: "Rotterdam" }), sailing({ serviceId: "b", pod: "Gdansk" })];
    expect(proposalStart(all, "a")).toMatchObject({ vessel: "", pol: "Shanghai", pod: "Rotterdam", cutoffDate: null });
    expect(proposalStart([], "a")).toMatchObject({ pol: "", containerType: "", containerCount: 1 });
    expect(placesOf(all, "a", "pod")).toEqual(["Hamburg", "Rotterdam"]);
  });

  it("says a service's route without a lone arrow", () => {
    expect([routeWords({ origin: "Shanghai", destination: "Praha" }), routeWords({ origin: "", destination: "Praha" }), routeWords({ origin: "", destination: "" })]).toEqual(["Shanghai → Praha", "Praha", ""]);
  });

  it("ticks no more than the server takes at once", () => {
    const ids = Array.from({ length: 201 }, (_, i) => String(i));
    expect(tickedAll(ids)).toEqual(ids.slice(0, 200));
    expect([ticksFull(199), ticksFull(200)]).toEqual([false, true]);
  });

  it("counts what waits on a service", () => {
    expect(askedOf([{ serviceId: "a", asked: 1, proposals: 2 }, { serviceId: "b", asked: 5, proposals: 0 }], "a")).toBe(3);
    expect([shipmentsWords(1), shipmentsWords(2)]).toEqual(["1 shipment", "2 shipments"]);
  });
});

describe("how long a shipment has stood with the agent", () => {
  const today = "2026-12-31";
  const at = (more: object) => ({ status: "waiting_box" as const, receivedOn: null, sailing: null, ...more });
  const box = (cutoffDate: string | null) => ({ id: "b", name: "WEEK 2", stage: "open", cutoffDate, departureDate: null });
  it("is marked after three days received without a box, and once its box's cut-off has passed", () => {
    expect(agentAge(at({}), "2026-12-26", today)).toEqual({ tone: "plain", text: "Confirmed 5 days ago" });
    expect([agentAge(at({}), today, today)?.text, agentAge(at({}), "", today)]).toEqual(["Confirmed today", null]);
    expect(agentAge(at({ receivedOn: "2026-12-28" }), "2026-12-01", today)).toEqual({ tone: "amber", text: "Received, 3 days without a box" });
    expect(agentAge(at({ receivedOn: "2026-12-29" }), "2026-12-01", today)).toBeNull();
    expect(agentAge(at({ status: "in_box", sailing: box("2026-12-29") }), "2026-12-01", today)).toEqual({ tone: "red", text: "Cut-off passed 2 days ago, not marked Loaded" });
    for (const quiet of [at({ status: "in_box", sailing: box(today) }), at({ status: "in_box", sailing: box(null) }), at({ status: "loaded", sailing: box("2026-12-29") }), at({ status: "sailed", sailing: box("2026-12-29") })]) expect(agentAge(quiet, "2026-12-01", today)).toBeNull();
  });
});
