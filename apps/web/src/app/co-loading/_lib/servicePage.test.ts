import { describe, expect, it } from "vitest";
import { olderWords, sailingGroups, serviceTabLabel, serviceTabOf, serviceTabsFor, settingsSectionsFor } from "./servicePage";

const TODAY = "2027-01-15";
const s = (id: string, stage: string, departureDate: string | null, more: object = {}) => ({ id, stage, direction: "import", departureDate, cutoffDate: null, createdAt: "2026-01-01T00:00:00Z", ...more });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("a service's page", () => {
  it("opens on Work, and has an Agent tab only with a handling agent", () => {
    expect(serviceTabsFor(true).map((t) => t.key)).toEqual(["work", "agent", "shipments", "figures"]);
    expect(serviceTabsFor(false).map((t) => t.key)).toEqual(["work", "shipments", "figures"]);
    expect([serviceTabOf(null, true), serviceTabOf("nonsense", true), serviceTabOf("agent", false), serviceTabOf("agent", true)]).toEqual(["work", "work", "work", "agent"]);
    expect([serviceTabLabel({ label: "Agent" }, 0), serviceTabLabel({ label: "Agent" }, 3)]).toEqual(["Agent", "Agent (3)"]);
  });

  it("keeps only the name, the money and Reopen in a closed service's Settings", () => {
    expect(settingsSectionsFor(false)).toHaveLength(8);
    expect(settingsSectionsFor(true).map((x) => x.label)).toEqual(["Service", "Money", "Reopen service"]);
  });

  it("puts the late ones and those with an agent's booking first, then those to come, on the water, and done", () => {
    const groups = sailingGroups(
      [s("done", "devanned", "2026-10-01"), s("later", "open", "2027-02-01"), s("soon", "open", "2027-01-20"), s("late", "open", "2027-01-10"), s("water", "departed", "2027-01-02"), s("asked", "devanned", "2026-11-01", { agentBookings: 1 })],
      TODAY,
    );
    expect(ids(groups.ahead).slice(0, 2).sort()).toEqual(["asked", "late"]);
    expect(ids(groups.ahead).slice(2)).toEqual(["soon", "later"]);
    expect(ids(groups.water)).toEqual(["water"]);
    expect(ids(groups.done)).toEqual(["done"]);
  });

  it("says how many older ones a click shows", () => {
    expect([1, 5, 20, 34].map(olderWords)).toEqual(["Show the 1 older sailing", "Show the 5 older sailings", "Show the 20 older sailings", "Show 20 older sailings (34 in all)"]);
  });
});
