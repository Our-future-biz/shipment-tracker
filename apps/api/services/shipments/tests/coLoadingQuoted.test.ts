import { describe, expect, it } from "vitest";
import { quotedClosed, quotedNoRoom, quotedNote, quotedNotice, quotedSailingOf } from "../lib/coLoadingQuoted";

const SERVICE = "11111111-1111-4111-8111-111111111111";
const SAILING = "22222222-2222-4222-8222-222222222222";
const quote = (more: object = {}) => ({ serviceType: "Sea LCL", coLoadingServiceId: SERVICE, coLoadingSailing: { id: SAILING, serviceId: SERVICE, name: "WEEK 5" }, ...more });

describe("the sailing a quote was made for (Council Outlay 19, S6)", () => {
  it("is the one it names, of the service it names", () => {
    expect(quotedSailingOf(quote())).toEqual({ id: SAILING, serviceId: SERVICE, name: "WEEK 5" });
  });

  it("is none for another kind of quote, another service picked since, or a sailing that is no id", () => {
    expect(quotedSailingOf(quote({ serviceType: "Sea FCL" }))).toBeNull();
    expect(quotedSailingOf(quote({ coLoadingServiceId: SAILING }))).toBeNull();
    expect(quotedSailingOf(quote({ coLoadingSailing: { id: "x", serviceId: SERVICE } }))).toBeNull();
    expect(quotedSailingOf(quote({ coLoadingSailing: undefined }))).toBeNull();
    expect(quotedSailingOf(quote({ coLoadingSailing: [] }))).toBeNull();
    expect(quotedSailingOf(null)).toBeNull();
  });
});

describe("whether it still takes cargo", () => {
  const now = { day: "2027-01-28", time: "13:00" };
  const s = { stage: "open", cutoffDate: "2027-01-28", cutoffTime: "14:00", departureDate: "2027-02-02" };
  it("does until the hour of its cut-off", () => {
    expect(quotedClosed(s, now)).toBeNull();
    expect(quotedClosed(s, { ...now, time: "14:00" })).toBe("its cut-off has passed");
  });
  it("does not once it is closed, has left, or is late", () => {
    expect(quotedClosed({ ...s, stage: "closed" }, now)).toBe("it is closed for cargo");
    expect(quotedClosed({ ...s, stage: "departed" }, now)).toBe("it has left");
    expect(quotedClosed({ ...s, cutoffDate: null, departureDate: "2027-01-27" }, now)).toBe("its departure date has passed");
  });
});

describe("whether the cargo fits the planned box", () => {
  const box = { volume: { free: 5 }, weight: { free: 1000 } } as never;
  it("does up to the room left", () => {
    expect(quotedNoRoom(box, { volumeCbm: 5, weightKg: 1000 })).toBeNull();
  });
  it("says each figure that is over, a full box as no room", () => {
    expect(quotedNoRoom(box, { volumeCbm: 6.25, weightKg: 1200 })).toBe("it does not fit: 6.25 cbm for 5 cbm of room and 1,200 kg for 1,000 kg of room");
    expect(quotedNoRoom({ volume: { free: -2 }, weight: null } as never, { volumeCbm: 1, weightKg: 1 })).toBe("it does not fit: 1 cbm for 0 cbm of room");
  });
  it("cannot be told without the weight or the volume", () => {
    expect(quotedNoRoom(box, { volumeCbm: 0, weightKg: 10 })).toContain("no volume, so the room could not be checked");
    expect(quotedNoRoom(box, { volumeCbm: 0, weightKg: 0 })).toContain("no weight and no volume");
  });
});

describe("what the coordinators read", () => {
  const user = (id: string) => ({ id, email: `${id}@example.test`, displayName: id.toUpperCase() });
  const note = quotedNote("WEEK 5", "its cut-off has passed");
  it("names the sailing and why, and tags the coordinators", () => {
    const { message, tagged } = quotedNotice("CZ1", "Q1", note, [user("eva"), user("jan")], [user("boss")], "jan");
    expect(message).toContain("Quoted for WEEK 5, not put on it: its cut-off has passed.");
    expect(message).toContain("CZ1 (Q1) is on the waiting list");
    expect(message).toContain("@EVA");
    expect(tagged.map((u) => u.id)).toEqual(["eva"]);
  });
  it("tags the managers where no coordinator is named, and nobody else when the only coordinator made it", () => {
    expect(quotedNotice("CZ1", "Q1", note, [], [user("boss")], "jan").tagged.map((u) => u.id)).toEqual(["boss"]);
    expect(quotedNotice("CZ1", "Q1", note, [user("jan")], [user("boss")], "jan").tagged).toEqual([]);
  });
});
