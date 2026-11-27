import { describe, expect, it } from "vitest";
import { stopTimesProblem, waitingOver, waitingText } from "./stopTimes";

// Stop times and the waiting over the free time (Owl Council 3, R8).
describe("waiting at a stop", () => {
  const stop = { actualArrival: "2026-11-27T08:00:00Z", actualDeparture: "2026-11-27T10:15:00Z" };
  it("works out the minutes and says them", () => {
    expect(waitingOver(stop, 120)).toEqual({ minutes: 135, over: 15 });
    expect(waitingText(stop, 120)).toBe("Stood 2 h 15 min — 15 min over the free 2 h");
    expect(waitingText({ ...stop, actualDeparture: "2026-11-27T08:45:00Z" }, 30)).toBe("Stood 45 min — 15 min over the free 30 min");
    expect(waitingText({ ...stop, actualDeparture: "2026-11-27T09:00:00Z" }, 120)).toBe("Stood 1 h — within the free 2 h");
    expect(waitingText({ actualArrival: stop.actualArrival, actualDeparture: null }, 120)).toBe("");
  });

  it("checks the times before they are saved", () => {
    const now = new Date("2026-11-27T12:00:00Z");
    expect(stopTimesProblem(stop.actualArrival, stop.actualDeparture, now)).toBeNull();
    expect(stopTimesProblem(null, stop.actualDeparture, now)).toBe("Give when the truck arrived before when it left");
    expect(stopTimesProblem(stop.actualDeparture, stop.actualArrival, now)).toBe("The truck cannot leave before it arrived");
    expect(stopTimesProblem("2026-11-27T13:00:00Z", null, now)).toBe("A time cannot be in the future");
  });
});
