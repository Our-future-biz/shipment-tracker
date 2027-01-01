import { describe, expect, it } from "vitest";
import { CONTAINER_TYPES } from "@/lib/cargo";
// The server's list of the types a sailing takes (shipments lib/coLoadingSailing): pure, so it is read here.
import { DEPARTURE_NOT_YET, LINK_AT_ONCE_MAX as SERVER_LINK_MAX, SAILING_CONTAINER_TYPES } from "../../../../../api/services/shipments/lib/coLoadingSailing";
import { sailingAttention } from "./attention";
import { arrivalWords, atdDoneWords, closedByCutoff, closedWords, cutoffState, cutoffText, cutoffWords, datesBackWords, departureNotYet, droppedCostsWords, halfDayProblem, isoWeek, lateWords, leftMeanwhileWords, LINK_AT_ONCE_MAX, linkNeedsReason, masterJobKeepsSailing, mayMoveDeparture, nextSailingAfter, nextSailingStart, noNextWords, putBackLocked, quoteBackOf, rebaseEdit, SAILING_STAGES, SAILING_TABS, sailingDeparted, sailingEditOf, sailingFormError, sailingHref, sailingsInOrder, sailingTabOf, sailingTabsFor, sailingTitle, sailingWeek, sameSailingWords, slippedBeforeWords, stageBehind, stageHasLeft, stageOf, statusBeforeDeparture, stillToLink, tooManyWords, voyageNeeded, weekMismatchWords } from "./sailings";

const FILLED = {
  vessel: "MSC Anna",
  voyage: "445W",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  hub: "Praha (CZPRG)",
  containerType: "40' HC",
};

describe("halfDayProblem", () => {
  const none = { cutoffDate: null, departureDate: "" };
  it("holds a date typed in part, which reads as none, back from being saved as none (MJ31-3874)", () => {
    expect(halfDayProblem({ departureDate: true }, none, "departureDate")).toMatch(/not complete/);
    expect(halfDayProblem({ departureDate: true }, none, "cutoffDate")).toBeNull();
  });
  it("lets an empty date and a whole one through, also one the form was given meanwhile", () => {
    expect(halfDayProblem({}, none, "cutoffDate")).toBeNull();
    expect(halfDayProblem({ cutoffDate: false }, none, "cutoffDate")).toBeNull();
    expect(halfDayProblem({ cutoffDate: true }, { cutoffDate: "2027-01-06" }, "cutoffDate")).toBeNull();
  });
});

describe("a Co-Loading sailing", () => {
  it("takes the week it sails as the vessel, written in any of the usual ways", () => {
    for (const typed of ["WEEK 44", "week 44", "Week44", "wk 44", "w44", "Wk. 44"])
      expect(sailingWeek(typed), typed).toBe("WEEK 44");
    for (const typed of ["MSC Anna", "WEEK 0", "WEEK 54", "Westwood", ""])
      expect(sailingWeek(typed), typed).toBeNull();
  });

  it("needs a voyage with a vessel's name, not with a week", () => {
    expect(voyageNeeded("MSC Anna")).toBe(true);
    expect(voyageNeeded("week 44")).toBe(false);
    expect(sailingFormError(FILLED)).toBeNull();
    // The cut-off may not be after the departure date; either alone, or the same day, is fine.
    expect(sailingFormError({ ...FILLED, cutoffDate: "2026-12-19", departureDate: "2026-12-18" })).toBe("The cut-off cannot be after the departure date.");
    expect(sailingFormError({ ...FILLED, cutoffDate: "2026-12-18", departureDate: "2026-12-18" })).toBeNull();
    expect(sailingFormError({ ...FILLED, cutoffDate: "2026-12-19", departureDate: null })).toBeNull();
    expect(sailingFormError({ ...FILLED, voyage: " " })).toBe(
      "Give the voyage, or write the week in Vessel (WEEK 44) while the vessel is not known.",
    );
    expect(sailingFormError({ ...FILLED, vessel: "WEEK 44", voyage: "" })).toBeNull();
  });

  it("says a week that does not exist is not one, instead of asking for a voyage", () => {
    expect(sailingFormError({ ...FILLED, vessel: "WEEK 54", voyage: "" })).toBe("Week 54 does not exist: write a week from 1 to 53 (WEEK 44).");
    expect(sailingFormError({ ...FILLED, vessel: "wk 0", voyage: "" })).toBe("Week 0 does not exist: write a week from 1 to 53 (WEEK 44).");
    expect(sailingFormError({ ...FILLED, vessel: "WEEK 53", voyage: "" })).toBeNull();
  });

  it("needs the vessel, both ports, the HUB and the container type", () => {
    expect(sailingFormError({ ...FILLED, vessel: "" })).toBe(
      "Give the vessel, or the week it sails (WEEK 44).",
    );
    expect(sailingFormError({ ...FILLED, pol: "" })).toBe("Give the Port of Loading.");
    expect(sailingFormError({ ...FILLED, pod: "" })).toBe("Give the Port of Discharge.");
    expect(sailingFormError({ ...FILLED, hub: "" })).toBe("Give the HUB.");
    expect(sailingFormError({ ...FILLED, containerType: "" })).toBe("Pick the container type.");
  });

  it("offers the container types the server takes (api lib/coLoadingSailing SAILING_CONTAINER_TYPES)", () => {
    // The server's own list, not a copy of it: a type added or dropped on either side fails here.
    expect([...CONTAINER_TYPES]).toEqual([...SAILING_CONTAINER_TYPES]);
    expect(CONTAINER_TYPES).toHaveLength(13);
  });
});

describe("a sailing's page", () => {
  it("is under its service's, named by its vessel and voyage", () => {
    expect(sailingHref({ id: "s1", serviceId: "svc" })).toBe("/co-loading/svc/sailings/s1");
    expect(sailingTitle({ vessel: "MSC Anna", voyage: "445W" })).toBe("MSC Anna 445W");
    expect(sailingTitle({ vessel: "WEEK 44", voyage: "" })).toBe("WEEK 44");
  });

  it("has Box utilization, Linked shipments and Earnings, opening on the first", () => {
    expect(SAILING_TABS.map((t) => t.label)).toEqual([
      "Box utilization",
      "Linked shipments",
      "Checklist and history",
      "Earnings",
    ]);
    expect(sailingTabOf("log", false)).toBe("log");
    expect(sailingTabOf(null)).toBe("box");
    expect(sailingTabOf("earnings")).toBe("earnings");
    expect(sailingTabOf("nonsense")).toBe("box");
    // Earnings is the managers' tab: nobody else sees it or opens it by its address.
    expect(sailingTabsFor(true).map((t) => t.key)).toEqual(["box", "shipments", "log", "earnings"]);
    expect(sailingTabsFor(false).map((t) => t.key)).toEqual(["box", "shipments", "log"]);
    expect(sailingTabOf("earnings", false)).toBe("box");
  });
});

describe("the order of a service's sailings (Council Outlay 14, A2)", () => {
  const TODAY = "2026-11-24";
  const s = (vessel: string, departureDate: string | null, createdAt = "2026-11-01T08:00:00Z") => ({ vessel, departureDate, createdAt });

  it("counts a sailing as left only once its departure date is before today", () => {
    expect(sailingDeparted(s("a", "2026-11-23"), TODAY)).toBe(true);
    expect(sailingDeparted(s("a", TODAY), TODAY)).toBe(false);
    expect(sailingDeparted(s("a", null), TODAY)).toBe(false);
  });

  it("lists the ones to come by departure, the soonest first and the undated last, whenever they were typed in", () => {
    const list = [s("WEEK 53", null, "2026-11-05T08:00:00Z"), s("WEEK 52", "2026-12-24", "2026-11-01T08:00:00Z"), s("WEEK 51", "2026-12-17", "2026-11-20T08:00:00Z"), s("WEEK 54", null, "2026-11-02T08:00:00Z")];
    expect(sailingsInOrder(list, TODAY).coming.map((x) => x.vessel)).toEqual(["WEEK 51", "WEEK 52", "WEEK 54", "WEEK 53"]);
    expect(sailingsInOrder(list, TODAY).departed).toEqual([]);
  });

  it("puts the ones that left apart, the last to leave first", () => {
    const list = [s("WEEK 45", "2026-11-05"), s("WEEK 47", "2026-11-19"), s("WEEK 48", TODAY)];
    const { coming, departed } = sailingsInOrder(list, TODAY);
    expect(coming.map((x) => x.vessel)).toEqual(["WEEK 48"]);
    expect(departed.map((x) => x.vessel)).toEqual(["WEEK 47", "WEEK 45"]);
  });
});

describe("a cut-off beside today", () => {
  const TODAY = "2026-11-24";
  it("is said in days", () => {
    expect(cutoffWords("2026-11-24", TODAY)).toBe("today");
    expect(cutoffWords("2026-11-25", TODAY)).toBe("tomorrow");
    expect(cutoffWords("2026-11-23", TODAY)).toBe("yesterday");
    expect(cutoffWords("2026-12-03", TODAY)).toBe("in 9 days");
    expect(cutoffWords("2026-11-18", TODAY)).toBe("6 days ago");
    expect(cutoffWords(null, TODAY)).toBe("");
  });

  it("says what stands against cargo going on a sailing: closed for cargo, its cut-off passed", () => {
    expect(lateWords({ stage: "closed", cutoffDate: "2026-11-18" }, TODAY)).toBe("closed for cargo, cut-off passed 6 days ago");
    expect(lateWords({ stage: "open", cutoffDate: "2026-11-23" }, TODAY)).toBe("cut-off passed yesterday");
    expect(lateWords({ stage: "open", cutoffDate: TODAY }, TODAY)).toBe("");
    expect(lateWords({ stage: "open", cutoffDate: null }, TODAY)).toBe("");
  });

  it("turns amber from 3 days before and red once passed (D9)", () => {
    expect(cutoffState("2026-11-28", TODAY)).toBe("far");
    expect(cutoffState("2026-11-27", TODAY)).toBe("near");
    expect(cutoffState(TODAY, TODAY)).toBe("near");
    expect(cutoffState("2026-11-23", TODAY)).toBe("passed");
    expect(cutoffState(null, TODAY)).toBe("");
  });
});

describe("what Edit sailing sends", () => {
  const details = { containerCount: 1, cutoffDate: null, cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "", departureDate: null };
  it("sends only the facts that changed, trimmed, with the details always", () => {
    expect(sailingEditOf(FILLED, { ...FILLED, ...details })).toEqual(details);
    expect(sailingEditOf({ ...FILLED, vessel: "WEEK 51", voyage: "" }, { ...FILLED, vessel: " MSC Anna ", ...details, cutoffDate: "2026-12-03" })).toEqual({
      ...details,
      cutoffDate: "2026-12-03",
      vessel: "MSC Anna",
      voyage: "445W",
    });
  });
});

describe("the next sailing, pre-filled (Council Outlay 14, A4)", () => {
  const last = { vessel: "WEEK 51", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", containerCount: 2, cutoffDate: "2026-12-10", departureDate: "2026-12-17", createdAt: "2026-11-20T08:00:00Z" };

  it("knows the ISO week of a day", () => {
    expect(isoWeek("2026-12-17")).toBe(51);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-07")).toBe(1);
    expect(isoWeek("2027-01-03")).toBe(53);
  });

  it("has nothing to start from on a service with no sailing", () => {
    expect(nextSailingStart([], "weekly", "2026-11-24")).toBeNull();
  });

  it("takes the last sailing's ports and box, and moves the week and the dates on by a week", () => {
    expect(nextSailingStart([{ ...last, vessel: "WEEK 50", departureDate: "2026-12-10", cutoffDate: "2026-12-03" }, last], "weekly", "2026-11-24")).toEqual({
      from: "WEEK 51",
      values: { vessel: "WEEK 52", voyage: "", pol: last.pol, pod: last.pod, hub: last.hub, containerType: "40' HC", containerCount: 2, cutoffDate: "2026-12-17", cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "", departureDate: "2026-12-24" },
    });
    // Both cut-offs keep their hour.
    expect(nextSailingStart([{ ...last, cutoffTime: "14:00", docsCutoffDate: "2026-12-09", docsCutoffTime: "12:00" }], "weekly", "2026-11-24")?.values).toMatchObject({ cutoffTime: "14:00", docsCutoffDate: "2026-12-16", docsCutoffTime: "12:00" });
  });

  it("moves on by two weeks on a bi-weekly service, into the next year's weeks", () => {
    expect(nextSailingStart([{ ...last, vessel: "WEEK 53", cutoffDate: null, departureDate: "2026-12-31" }], "bi_weekly", "2026-11-24")?.values).toMatchObject({ vessel: "WEEK 2", cutoffDate: null, departureDate: "2027-01-14" });
  });

  it("counts the week on without dates, back to 1 after the year's last week", () => {
    const undated = { ...last, cutoffDate: null, departureDate: null };
    // 2026 has 53 weeks, 2027 has 52.
    expect(nextSailingStart([{ ...undated, vessel: "WEEK 52" }], "weekly", "2026-11-24")?.values).toMatchObject({ vessel: "WEEK 53", cutoffDate: null, departureDate: null });
    expect(nextSailingStart([{ ...undated, vessel: "WEEK 53" }], "weekly", "2026-11-24")?.values).toMatchObject({ vessel: "WEEK 1" });
    expect(nextSailingStart([{ ...undated, vessel: "WEEK 52", createdAt: "2027-11-20T08:00:00Z" }], "weekly", "2027-11-24")?.values).toMatchObject({ vessel: "WEEK 1" });
    // Opened in January 2027, WEEK 53 is of the year before: WEEK 1 is not skipped (CO31-0984).
    expect(nextSailingStart([{ ...undated, vessel: "WEEK 53" }], "weekly", "2027-01-05")?.values).toMatchObject({ vessel: "WEEK 1" });
  });

  it("never offers a week that is over from an old week without dates (CO31-0983)", () => {
    const old = { ...last, vessel: "WEEK 40", cutoffDate: null, departureDate: null, createdAt: "2026-09-20T08:00:00Z" };
    // 25 November 2026 is in week 48.
    expect(nextSailingStart([old], "weekly", "2026-11-25")?.values.vessel).toBe("WEEK 48");
    // Every other week from week 40: 42, 44, 46, 48.
    expect(nextSailingStart([old], "bi_weekly", "2026-11-25")?.values.vessel).toBe("WEEK 48");
    expect(nextSailingStart([old], "bi_weekly", "2026-11-30")?.values.vessel).toBe("WEEK 50");
  });

  it("starts from a sailing with no date yet when it was made after the last dated one, not from an old one", () => {
    const week52 = { ...last, vessel: "WEEK 52", cutoffDate: null, departureDate: null, createdAt: "2026-11-23T08:00:00Z" };
    expect(nextSailingStart([last, week52], "weekly", "2026-11-24")?.from).toBe("WEEK 52");
    expect(nextSailingStart([last, { ...week52, vessel: "WEEK 30", createdAt: "2026-07-01T08:00:00Z" }], "weekly", "2026-11-24")?.from).toBe("WEEK 51");
  });

  it("carries no vessel's name over, and no week or dates on a service that sails as needed", () => {
    expect(nextSailingStart([{ ...last, vessel: "MSC Anna" }], "weekly", "2026-11-24")?.values).toMatchObject({ vessel: "", voyage: "", departureDate: "2026-12-24" });
    expect(nextSailingStart([last], "ad_hoc", "2026-11-24")?.values).toMatchObject({ vessel: "", cutoffDate: null, departureDate: null, pol: last.pol, containerCount: 2 });
  });

  it("after a pause, goes on week by week until the departure is today or later - never a sailing that has left", () => {
    // A weekly service whose last sailing left on 1 October: on 25 November the next one is the week of 26 November.
    const old = { ...last, vessel: "WEEK 40", cutoffDate: "2026-09-28", departureDate: "2026-10-01" };
    const start = nextSailingStart([old], "weekly", "2026-11-25")!;
    expect(start.values).toMatchObject({ vessel: "WEEK 48", cutoffDate: null, departureDate: "2026-11-26" });
    // Its cut-off would be 23 November: past already, so it is left empty (CO31-0982); one of today still stands.
    expect(nextSailingStart([old], "weekly", "2026-11-23")?.values.cutoffDate).toBe("2026-11-23");
    expect(sailingDeparted({ departureDate: start.values.departureDate, stage: "open" }, "2026-11-25")).toBe(false);
    // A departure of today itself is still to come.
    expect(nextSailingStart([old], "weekly", "2026-11-26")?.values.departureDate).toBe("2026-11-26");
    // Bi-weekly: on by 14 days at a time.
    expect(nextSailingStart([old], "bi_weekly", "2026-11-25")?.values).toMatchObject({ departureDate: "2026-11-26", vessel: "WEEK 48" });
    // With only a cut-off, the cut-off is what must not be past; the week is counted on by as many steps.
    expect(nextSailingStart([{ ...old, departureDate: null }], "weekly", "2026-11-25")?.values).toMatchObject({ cutoffDate: "2026-11-30", departureDate: null, vessel: "WEEK 49" });
  });
});

describe("what the sailing's dialogs warn of (system-31 run)", () => {
  it("a week that is not the week of the departure date (CO31-0968)", () => {
    expect(weekMismatchWords("week 10", "2027-01-01")).toBe("The Vessel says WEEK 10, but the departure date is in week 53. Check which one is right.");
    expect(weekMismatchWords("WEEK 53", "2027-01-01")).toBeNull();
    expect(weekMismatchWords("MSC Anna", "2027-01-01")).toBeNull();
    expect(weekMismatchWords("WEEK 10", null)).toBeNull();
  });

  it("a sailing the service has already: the same vessel or week, and voyage (CO31-0810, CO31-0985)", () => {
    const TODAY = "2026-12-29";
    const made = (vessel: string, voyage = "", more: object = {}) => ({ vessel, voyage, cutoffDate: null, departureDate: null, createdAt: "2026-12-20T08:00:00Z", ...more });
    const all = [made("WEEK 2"), made("MSC Anna", "445W"), made("WEEK 10", "", { departureDate: "2026-03-05", createdAt: "2026-02-01T08:00:00Z" })];
    expect(sameSailingWords(made("wk 2"), all, TODAY)).toBe("This service already has the sailing WEEK 2. Check that you are not making it twice.");
    expect(sameSailingWords(made(" msc  anna ", "445w"), all, TODAY)).toMatch(/already has the sailing MSC Anna 445W/);
    // Another voyage, another week, the same week of another year, or nothing typed yet: no warning.
    for (const other of [made("MSC Anna", "446W"), made("WEEK 3"), made("WEEK 10", "", { departureDate: "2027-03-11" }), made("WEEK 10"), made("")]) expect(sameSailingWords(other, all, TODAY)).toBeNull();
  });

  it("containers with box costs taken off, one or more (CO31-0999)", () => {
    expect(droppedCostsWords([3])).toMatch(/^Container 3 has box costs/);
    expect(droppedCostsWords([2, 3])).toMatch(/^Containers 2, 3 have box costs/);
  });

  it("a sailing that has left moved to a day to come, in the server's words (CO31-0647)", () => {
    const left = { stage: "departed", departureDate: "2026-12-20" };
    expect(departureNotYet(left, "2027-01-05", "2026-12-29")).toBe(DEPARTURE_NOT_YET);
    expect(departureNotYet(left, "2026-12-29", "2026-12-29")).toBeNull();
    expect(departureNotYet({ ...left, stage: "open" }, "2027-01-05", "2026-12-29")).toBeNull();
    // One stored so already does not stop the rest from being saved.
    expect(departureNotYet({ ...left, departureDate: "2027-01-05" }, "2027-01-05", "2026-12-29")).toBeNull();
  });
});

describe("the sailing cargo is rolled to (Council Outlay 14, A9)", () => {
  const TODAY = "2026-11-24";
  const s = (id: string, departureDate: string | null, createdAt = "2026-11-01T08:00:00Z") => ({ id, departureDate, createdAt });
  // "later" has no date yet and was made after the others.
  const all = [s("w48", "2026-11-26"), s("w49", "2026-12-03"), s("w50", "2026-12-10"), s("w47", "2026-11-19"), s("later", null, "2026-11-20T08:00:00Z")];

  it("is the first one to leave after this one", () => {
    expect(nextSailingAfter(all[1]!, all, TODAY)?.id).toBe("w50");
    expect(nextSailingAfter(all[2]!, all, TODAY)?.id).toBe("later");
  });

  it("is the soonest one still to come for a sailing that has left", () => {
    expect(nextSailingAfter(all[3]!, all, TODAY)?.id).toBe("w48");
  });

  it("is, for a sailing with no date, one made after it - never an earlier week", () => {
    const week52 = s("w52", null, "2026-11-23T08:00:00Z");
    const week53 = s("w53", null, "2026-11-24T08:00:00Z");
    expect(nextSailingAfter(week52, [week52, week53], TODAY)?.id).toBe("w53");
    expect(nextSailingAfter(week53, [week52, week53], TODAY)).toBeNull();
  });

  it("is, for a dated sailing, never an undated one made before it - an earlier week", () => {
    const week44 = s("w44", null, "2026-10-01T08:00:00Z");
    const week45 = s("w45", "2026-11-30", "2026-10-08T08:00:00Z");
    expect(nextSailingAfter(week45, [week44, week45], TODAY)).toBeNull();
    // It is still to come, though: it is not said that there is none.
    expect(noNextWords(week45, [week44, week45], TODAY)).toContain("pick another one with Move to another sailing");
    // One made after it still is.
    const week46 = s("w46", null, "2026-10-15T08:00:00Z");
    expect(nextSailingAfter(week45, [week44, week45, week46], TODAY)?.id).toBe("w46");
  });

  it("is never one with no departure date whose cut-off has passed, which can still be picked by hand (CO31-0572)", () => {
    const late = { ...s("late", null, "2026-11-02T08:00:00Z"), cutoffDate: "2026-11-20" };
    expect(nextSailingAfter(all[2]!, [all[2]!, late], TODAY)).toBeNull();
    expect(noNextWords(all[2]!, [all[2]!, late], TODAY)).toContain("pick another one with Move to another sailing");
  });

  it("is none when nothing else is to come", () => {
    expect(nextSailingAfter(all[0]!, [all[0]!, all[3]!], TODAY)).toBeNull();
    expect(noNextWords(all[0]!, [all[0]!, all[3]!], TODAY)).toBe("This service has no other sailing still to come: create the next one on the service's page.");
  });
});

describe("a sailing's stage (Council Outlay 14, C3)", () => {
  const TODAY = "2026-11-24";
  it("reads a sailing with no stage as open, and knows the stages that have left", () => {
    expect(stageOf({})).toBe("open");
    expect(stageOf({ stage: "nonsense" })).toBe("open");
    expect(SAILING_STAGES.filter((stage) => stageHasLeft({ stage }))).toEqual(["departed", "arrived", "devanned"]);
    expect(SAILING_STAGES.filter((stage) => linkNeedsReason({ stage }))).toEqual(["closed", "departed", "arrived", "devanned"]);
  });

  it("counts a sailing as left by its stage or by its date", () => {
    expect(sailingDeparted({ departureDate: null, stage: "departed" }, TODAY)).toBe(true);
    expect(sailingDeparted({ departureDate: "2026-12-01", stage: "arrived" }, TODAY)).toBe(true);
    expect(sailingDeparted({ departureDate: "2026-12-01", stage: "closed" }, TODAY)).toBe(false);
    expect(sailingDeparted({ departureDate: "2026-11-20", stage: "open" }, TODAY)).toBe(true);
    // Left by hand with no date: among the departed, first.
    const order = sailingsInOrder(
      [
        { id: "a", departureDate: "2026-11-10", createdAt: "1", stage: "departed" },
        { id: "b", departureDate: null, createdAt: "2", stage: "departed" },
        { id: "c", departureDate: null, createdAt: "3", stage: "closed" },
      ],
      TODAY,
    );
    expect(order.coming.map((s) => s.id)).toEqual(["c"]);
    expect(order.departed.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("says when the date has passed and the stage was not moved on", () => {
    expect(stageBehind({ departureDate: "2026-11-20", stage: "open" }, TODAY)).toBe(true);
    expect(stageBehind({ departureDate: "2026-11-20", stage: "departed" }, TODAY)).toBe(false);
    expect(stageBehind({ departureDate: "2026-11-24", stage: "closed" }, TODAY)).toBe(false);
    // With no departure date its cut-off decides; it has not left by it (CO31-0572).
    const undated = { departureDate: null, cutoffDate: "2026-11-20", stage: "open" };
    expect(stageBehind(undated, TODAY)).toBe(true);
    expect(sailingDeparted(undated, TODAY)).toBe(false);
    expect(stageBehind({ ...undated, departureDate: "2026-12-01" }, TODAY)).toBe(false);
    expect(stageBehind({ ...undated, cutoffDate: null }, TODAY)).toBe(false);
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-11-20", stage: "closed" }, TODAY)).toEqual([{ key: "stage", tone: "red", text: "Departure date passed, still closed for cargo" }]);
    expect(sailingAttention({ cutoffDate: null, departureDate: "2026-11-20", stage: "departed" }, TODAY)).toEqual([]);
  });

  it("knows a shipment status from before departure", () => {
    expect(statusBeforeDeparture("Booking Confirmation Pending [EXP]")).toBe(true);
    expect(statusBeforeDeparture("All Done - Waiting To Be Shipped [IMP]")).toBe(true);
    expect(statusBeforeDeparture("Pre-Alert Sent [EXP]")).toBe(false);
    expect(statusBeforeDeparture(null)).toBe(false);
  });
});

describe("Test Council S1/S2 on a sailing's own words", () => {
  const fmt = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

  it("says what a box's arrival is read from: planned, estimated from its departure date, or the Master Job's ETA or ATA (S2-12, Review money minor 10)", () => {
    // Gone without the carrier's word: estimated from its departure date - for a sailing that left before
    // "Departed" wrote the day it left, that is still the planned day, so not "from the day it left".
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-28", stage: "departed" }, fmt)).toBe("ETA 21.12.2026 · at hub 28.12.2026 (estimated from its departure date)");
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-28", stage: "departed" }, fmt, { estimatedArrival: null, actualArrival: null, availableAtHub: null })).toBe(
      "ETA 21.12.2026 · at hub 28.12.2026 (estimated from its departure date)",
    );
    // Before it leaves: the planned ETA.
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: null, stage: "closed" }, fmt)).toBe("planned ETA 21.12.2026");
    // Once the Master Job carries the carrier's ETA, that is shown - before leaving too - with the hub day from it.
    const carrier = { estimatedArrival: "2026-12-23", actualArrival: null, availableAtHub: "2026-12-28" };
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-28", stage: "departed" }, fmt, carrier)).toBe("carrier's ETA 23.12.2026 · at hub 28.12.2026");
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: null, stage: "closed" }, fmt, carrier)).toBe("carrier's ETA 23.12.2026 · at hub 28.12.2026");
    // The ATA, once there, before the ETA.
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: "2026-12-28", stage: "arrived" }, fmt, { estimatedArrival: "2026-12-23", actualArrival: "2026-12-22", availableAtHub: null })).toBe("ATA 22.12.2026");
    // An older API's Master Job, with neither field: worked out as before.
    expect(arrivalWords({ etaPort: "2026-12-21", availableAtHub: null, stage: "open" }, fmt, {})).toBe("planned ETA 21.12.2026");
  });

  it("lets anyone move the departure date until the sailing has left, then a manager only (S1-Q2)", () => {
    expect(mayMoveDeparture({ stage: "closed" }, false)).toBe(true);
    expect(mayMoveDeparture({ stage: "departed" }, false)).toBe(false);
    expect(mayMoveDeparture({ stage: "arrived" }, true)).toBe(true);
  });

  it("counts the older slipped sailings in words (S1-09)", () => {
    expect(slippedBeforeWords(0)).toBe("");
    expect(slippedBeforeWords(1)).toBe("1 older sailing is still Open or Closed for cargo with a departure date (or, without one, a cut-off) more than 60 days ago: set it to Departed, or correct the date, on the service's page.");
    expect(slippedBeforeWords(3)).toContain("3 older sailings are");
  });

  it("takes a colleague's change into Edit sailing where nothing was typed, keeps what was, and names it (S1-10)", () => {
    const shown = { vessel: "WEEK 51", voyage: "", pol: "A", pod: "B", hub: "C", containerType: "40' HC", containerCount: 1, cutoffDate: "2026-12-01", departureDate: null as string | null };
    const now = { ...shown, cutoffDate: "2026-12-03", departureDate: "2026-12-08" };
    // The person typed a new vessel and voyage, and left the dates alone.
    const form = { ...shown, vessel: "MSC ANNA", voyage: "445W", cutoffDate: "2026-12-01", departureDate: "" };
    const rebased = rebaseEdit(form, shown, now);
    expect(rebased.form).toEqual({ ...form, cutoffDate: "2026-12-03", departureDate: "2026-12-08" });
    expect(rebased.shown).toBe(now);
    expect(rebased.changed).toEqual([
      { field: "cutoffDate", label: "Cut-off", now: "2026-12-03" },
      { field: "departureDate", label: "Departure date", now: "2026-12-08" },
    ]);
    // A field both changed keeps what this person typed: the next save puts it over theirs, which they now see.
    expect(rebaseEdit({ ...form, cutoffDate: "2026-12-02" }, shown, now).form.cutoffDate).toBe("2026-12-02");
    expect(rebaseEdit(form, shown, shown).changed).toEqual([]);
  });

  it("puts a typed field back to its stored value once it is locked, and leaves the rest as typed", () => {
    const shown = { vessel: "WEEK 51", voyage: "", pol: "A", pod: "B", hub: "C", containerType: "40' HC", containerCount: 1, cutoffDate: null as string | null, departureDate: null as string | null };
    const form = { ...shown, vessel: "MSC ANNA", containerCount: 2, cutoffDate: "", departureDate: "2026-12-10" };
    const now = { ...shown, departureDate: "2026-12-08" };
    // Box costs were entered: the number of containers goes back, the date typed stays.
    const costed = putBackLocked(form, shown, now, { box: true, departure: false });
    expect(costed.form).toEqual({ ...form, containerCount: 1 });
    expect(costed.back).toEqual([{ field: "containerCount", label: "Containers", now: "1" }]);
    // It left: its date goes back, and the next save is judged against it.
    const left = putBackLocked(form, shown, now, { box: false, departure: true });
    expect(left.form).toEqual({ ...form, departureDate: "2026-12-08" });
    expect(left.shown.departureDate).toBe("2026-12-08");
    expect(left.back).toEqual([{ field: "departureDate", label: "Departure date", now: "2026-12-08" }]);
    // Nothing locked, or nothing typed in what is: nothing is put back.
    expect(putBackLocked(form, shown, now, { box: false, departure: false }).back).toEqual([]);
    expect(putBackLocked({ ...form, containerCount: 1, departureDate: "" }, shown, now, { box: true, departure: true }).back).toEqual([]);
  });

  it("says why a sailing with a Master Job is not removed, before trying", () => {
    expect(masterJobKeepsSailing("MCZCONSOL00000030")).toBe("This sailing has the Master Job MCZCONSOL00000030: unlink it on Linked shipments first.");
    expect(masterJobKeepsSailing(null)).toBeNull();
    expect(masterJobKeepsSailing(undefined)).toBeNull();
  });
});

describe("the way back from a sailing to the quote it was opened from", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("carries the quote in the sailing's address", () => {
    expect(sailingHref({ id: "s1", serviceId: "v1" }, "QCZLCL20261204003")).toBe("/co-loading/v1/sailings/s1?quote=QCZLCL20261204003");
    expect(sailingHref({ id: "s1", serviceId: "v1" })).toBe("/co-loading/v1/sailings/s1");
  });

  it("reads a quote's reference back, variants and revisions too", () => {
    expect(quoteBackOf(q("quote=QCZLCL20261204003"))).toBe("QCZLCL20261204003");
    expect(quoteBackOf(q("tab=earnings&quote=QCZ20261204003-2-R1"))).toBe("QCZ20261204003-2-R1");
  });

  it("leads nowhere for anything that is not a quote's reference", () => {
    expect(quoteBackOf(q(""))).toBeNull();
    expect(quoteBackOf(q("quote=https://evil.example"))).toBeNull();
    expect(quoteBackOf(q("quote=CZLCL00000299"))).toBeNull();
  });
});

// Test run MJ31, fault 95.
describe("the planned dates a sailing set back got again", () => {
  const day = (d: string) => d.split("-").reverse().join(".");
  const left = { departureDate: "2026-12-29", cutoffDate: "2026-12-29" };
  it("are named, each that moved, and nothing when none did", () => {
    expect(datesBackWords(left, { departureDate: "2027-01-08", cutoffDate: "2027-01-06" }, day)).toBe(" · departure date back to 08.01.2027, cut-off back to 06.01.2027");
    expect(datesBackWords(left, { departureDate: null, cutoffDate: "2026-12-29" }, day)).toBe(" · departure date cleared: none was planned");
    expect(datesBackWords(left, left, day)).toBe("");
  });
});

describe("what a stage change did to the actual departure", () => {
  it("says how many shipments, and nothing for a sailing with none", () => {
    expect(atdDoneWords({ written: 3, notes: [] })).toBe(" · actual departure written to 3 shipments");
    expect(atdDoneWords({ written: 0, cleared: 1, notes: [] })).toBe(" · actual departure cleared on 1 shipment");
    expect(atdDoneWords({ written: 0, notes: [] })).toBe("");
    expect(atdDoneWords({ written: 0, cleared: 0, notes: [] })).toBe("");
    expect(atdDoneWords(undefined)).toBe("");
  });

  it("keeps the 0 when something is to be put right by hand", () => {
    expect(atdDoneWords({ written: 0, notes: ["The actual departure was not written to …"] })).toBe(" · actual departure written to 0 shipments");
  });
});

describe("the ticks left after a refused link", () => {
  const jobs: Record<string, string> = { a: "CZLCL00000001", b: "CZLCL00000002", c: "CZLCL00000012" };
  const left = (selected: string[], offered: string[], now: string[], refusal: string) => stillToLink(selected, offered.map((id) => ({ id })), now.map((id) => ({ id })), refusal, (id) => jobs[id]);

  it("drops the shipment a colleague linked meanwhile and keeps the free one", () => {
    expect(left(["a", "b"], ["a", "b"], ["b"], "CZLCL00000001 is on WEEK 51: remove it from there first.")).toEqual(["b"]);
  });

  it("drops one ticked in another search when the refusal names it, and keeps the others of that search", () => {
    expect(left(["a", "b", "c"], ["b"], ["b"], "CZLCL00000001 is on this sailing already.")).toEqual(["b", "c"]);
  });

  it("keeps every tick when all are still free: the refusal was for something else", () => {
    expect(left(["a", "b"], ["a", "b"], ["a", "b"], "CZLCL00000001 is Full Load: this box is not for it.")).toEqual(["a", "b"]);
  });

  it("says how many to untick over what one link takes, as the server counts it", () => {
    expect(LINK_AT_ONCE_MAX).toBe(SERVER_LINK_MAX);
    expect(tooManyWords(200)).toBeNull();
    expect(tooManyWords(203)).toBe("203 shipments are ticked: at most 200 are linked at once. Untick 3, and link the rest after.");
  });
});

describe("the ticked shipments that left the sailing while their dialog was open", () => {
  const opened = [{ id: "a", jobNumber: "CZ1" }, { id: "b", jobNumber: "CZ2" }];
  it("names them, and says when none is left", () => {
    expect(leftMeanwhileWords(opened, opened)).toBeNull();
    expect(leftMeanwhileWords(opened, [{ id: "a" }])).toBe("CZ2 is no longer on this sailing: it was moved or taken off meanwhile.");
    expect(leftMeanwhileWords(opened, [])).toBe("CZ1, CZ2 are no longer on this sailing: they were moved or taken off meanwhile. Nothing is left to do here.");
  });
});

describe("a cut-off with an hour (Council Outlay 19, K12)", () => {
  const DAY = "2026-12-20";
  const s = (cutoffDate: string | null, cutoffTime = "", stage = "open") => ({ stage, cutoffDate, cutoffTime });

  it("passes at its hour, and without one at the end of its day", () => {
    expect([cutoffState(DAY, DAY, "14:00", "13:59"), cutoffState(DAY, DAY, "14:00", "14:00"), cutoffState(DAY, DAY, "", "23:59")]).toEqual(["near", "passed", "near"]);
    expect(cutoffWords(DAY, DAY, "14:00")).toBe("today at 14:00");
    expect(cutoffText(DAY, "14:00", (d) => d)).toBe("2026-12-20 14:00");
    expect(cutoffText(null, "", (d) => d)).toBe("");
  });

  it("then closes an Open sailing for linking, with a reason asked; its stage stays as it is", () => {
    expect(closedByCutoff(s(DAY, "14:00"), DAY, "15:00")).toBe(true);
    expect(closedByCutoff(s(DAY, "14:00", "closed"), DAY, "15:00")).toBe(false);
    expect([linkNeedsReason(s(DAY, "14:00"), DAY, "15:00"), linkNeedsReason(s(DAY, "14:00"), DAY, "13:00"), linkNeedsReason(s(null, "", "closed"), DAY, "13:00")]).toEqual([true, false, true]);
    expect([closedWords(s(DAY, "14:00"), DAY, "15:00"), closedWords(s(DAY, "14:00", "closed"), DAY, "15:00"), closedWords(s(null), DAY, "15:00")]).toEqual(["closed by its cut-off", "closed for cargo", ""]);
  });
});
