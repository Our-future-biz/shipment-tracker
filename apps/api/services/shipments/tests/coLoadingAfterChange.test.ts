import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { sailingMovedNotice } from "../lib/coLoadingRoll";
import { stageOfferOf } from "../lib/coLoadingSailing";
import { toPutRight } from "../lib/coLoadingTodo";

// What follows a change of a sailing (Council Outlay 19, step 2): the line in a shipment's chat, the stage offered, and
// which notes of a step are kept to be put right by hand.

describe("the line in the chat of a shipment whose sailing moved", () => {
  const people = { jobNumber: "CZLCL1", personInCharge: "pic@x.cz", salesPerson: "sales@x.cz" };
  const users = [
    { id: "u-pic", email: "pic@x.cz", displayName: "Petra" },
    { id: "u-sales", email: "sales@x.cz", displayName: "Standa" },
  ];

  it("says what really changed and tags its people, never the one who writes", () => {
    const notice = sailingMovedNotice(people, "WEEK 51", { vessel: "", estimatedDeparture: "2026-12-05", estimatedArrival: null }, { vessel: "MSC Anna", estimatedDeparture: "2026-12-10", estimatedArrival: "2027-01-09" }, users, "u-pic");
    expect(notice!.message).toBe("CZLCL1: its Co-Loading sailing WEEK 51 was changed. Vessel none → MSC Anna, ETD 05.12.2026 → 10.12.2026, ETA none → 09.01.2027.\nCheck whether the customer is to be told.\n@Standa");
    expect(notice!.tagged.map((u) => u.id)).toEqual(["u-sales"]);
  });

  it("is none when nothing changed on the shipment", () => {
    expect(sailingMovedNotice(people, "WEEK 51", { vessel: "A" }, { vessel: "A", voyage: "" }, users, "u-pic")).toBeNull();
  });
});

describe("the stage others have reported", () => {
  it("offers Arrived by the Master Job's arrival and Devanned by our warehouse, only after it left", () => {
    expect(stageOfferOf("departed", "2027-01-03", false, "2027-01-05")).toEqual({ stage: "arrived", why: "Its Master Job holds the arrival 03.01.2027." });
    expect(stageOfferOf("departed", "2027-01-03", true, "2027-01-05")?.stage).toBe("devanned");
    expect(stageOfferOf("arrived", "2027-01-03", true, "2027-01-05")?.stage).toBe("devanned");
    expect(stageOfferOf("arrived", "2027-01-03", false, "2027-01-05")).toBeNull();
    expect(stageOfferOf("departed", "2027-01-09", false, "2027-01-05")).toBeNull();
    for (const stage of ["open", "closed", "devanned"]) expect(stageOfferOf(stage, "2027-01-03", true, "2027-01-05")).toBeNull();
  });
});

describe("what is to be put right by hand", () => {
  it("keeps what was not written, each once, and not what was only told", () => {
    const left = ["CZ1: the actual departure was not written - Only its Person in Charge can change it.", "CZ2 carries the actual departure 01.12.2026: left as it is.", "No ETA of WEEK 52 was written to CZ3: its service's transit days could not be read. Set it yourself."];
    expect(
      toPutRight([
        ...left,
        left[0]!,
        " ",
        "CZ4: taken off it as the box's - Vessel, ETD.",
        "CZ4: taken off it as the box's - Vessel. It stays on the Master Job.",
        "CZ5 is in another Master Job: its actual departure comes from there.",
        "2 shipments are still on the Master Job of WEEK 51: its Master B/L and dates keep being written to them.",
        "CZ6: its ATD 01.12.2026 was taken off - it did not sail in WEEK 51.",
        "CZ7 was taken off this sailing meanwhile: the actual departure 01.12.2026 was not left on it.",
        "The sailing has no departure date: no actual departure was cleared.",
      ]),
    ).toEqual(left);
  });
});
