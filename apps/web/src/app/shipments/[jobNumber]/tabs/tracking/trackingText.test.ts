import { describe, expect, it } from "vitest";
import type { TrackingTaxDate } from "@/hooks/useShipmentTracking";
import { clockStatus, detentionLineOn, freeTimeNow, freeTimeWords } from "@/lib/freeTime";
import { composePlace, customerStateName, customerStates, mayLieAhead, mayRecordKind, movedDaysLabel, nothingPlanned, noticeKindOfMoved, noticeWords, readFactWords, strikeWords, taxDateParts } from "./trackingText";

describe("a moved date's mark", () => {
  it("is signed", () => {
    expect(movedDaysLabel(7)).toBe("+7 d");
    expect(movedDaysLabel(-2)).toBe("−2 d");
  });
});

describe("the tax-date line", () => {
  const tax = (over: Partial<TrackingTaxDate>) => ({ basis: "ata", date: "2026-10-09", actual: true, recorded: null, invoiced: false, ...over }) as TrackingTaxDate;
  const rates = { status: "locked" as const, ratesMissing: false, rateDate: "2026-10-09", previousRateDate: null };

  it("states a firm date and its lock", () => {
    expect(taxDateParts(tax({}), rates)).toEqual(["Tax date (DUZP) = ATA 09.10.2026", "ČNB rates locked for 09.10.2026"]);
  });

  it("says when the lock moved", () => {
    expect(taxDateParts(tax({}), { ...rates, previousRateDate: "2026-10-05" })[1]).toBe("ČNB rates locked for 09.10.2026 (re-locked from 05.10.2026)");
  });

  it("calls an estimated date provisional and says what fixes it", () => {
    expect(taxDateParts(tax({ basis: "eta", actual: false }), { ...rates, status: "provisional" })).toEqual([
      "Tax date (DUZP): provisional by ETA 09.10.2026, the ATA fixes it",
      "ČNB rates provisional, 09.10.2026",
    ]);
  });

  it("says an invoiced date is final", () => {
    expect(taxDateParts(tax({ invoiced: true }), undefined)).toEqual(["Tax date (DUZP) = ATA 09.10.2026", "Invoiced: final, credit the invoice first to change it"]);
  });

  it("doesn't call an estimate fixable or final once invoiced: the invoice holds its own date", () => {
    expect(taxDateParts(tax({ basis: "eta", actual: false, invoiced: true }), undefined)).toEqual([
      "Invoiced with no ATA recorded: the invoice holds its own tax date (DUZP)",
      "Credit the invoice first to set it",
    ]);
  });

  it("calls a job's delivery date final once invoiced, like an ATA", () => {
    expect(taxDateParts(tax({ basis: "delivery", invoiced: true }), undefined)).toEqual(["Tax date (DUZP) = delivery 09.10.2026", "Invoiced: final, credit the invoice first to change it"]);
  });

  it("says nothing about an invoice when Invoicing couldn't be asked", () => {
    expect(taxDateParts(tax({ invoiced: null }), undefined)).toEqual(["Tax date (DUZP) = ATA 09.10.2026"]);
  });

  it("says an invoiced job with no date holds the invoice's own tax date (SHP-1513)", () => {
    const [date] = taxDateParts(tax({ basis: "none", date: null, actual: false, invoiced: true }), undefined);
    expect(date).toBe("Invoiced with no ATA or ATD recorded: the invoice holds its own tax date (DUZP)");
  });

  it("says when no date gives one, and a missing rate", () => {
    expect(taxDateParts(tax({ basis: "none", date: null, actual: false }), { ...rates, ratesMissing: true })).toEqual([
      "No tax date (DUZP) yet: no date on this job says it",
      "ČNB rate missing for this date",
    ]);
  });
});

describe("readFactWords", () => {
  const fact = { effect: "none", sets: "", alreadyKept: false, refusal: "" };
  it("says what keeping a fact does", () => {
    expect(readFactWords({ ...fact, effect: "apply", sets: "ETA" })).toBe("Sets the ETA");
    expect(readFactWords({ ...fact, effect: "apply", sets: "ETA", replaces: "2026-12-20" })).toBe("Sets the ETA, replacing 20.12.2026");
    expect(readFactWords({ ...fact, effect: "propose", sets: "ATA" })).toBe("Proposes the ATA: someone confirms it under Events");
    expect(readFactWords(fact)).toBe("Recorded, no date changes");
  });
  it("puts a refusal first, then what is on record", () => {
    expect(readFactWords({ ...fact, alreadyKept: true })).toBe("Already on record");
    expect(readFactWords({ ...fact, alreadyKept: true, refusal: "Can't be in the future" })).toBe("Can't be in the future");
  });
});

describe("free time in words", () => {
  const clock = { state: "running", freeTimeDays: 14, freeTimeFrom: "discharge", lastFreeDayStated: null, daysLeft: 5, chargeableDays: 0, stopDay: null };
  it("says what the box was given", () => {
    expect(freeTimeWords(clock)).toBe("14 d from discharge");
    expect(freeTimeWords({ ...clock, freeTimeFrom: "gate_out", lastFreeDayStated: "2026-11-12" })).toBe("14 d from leaving the terminal · carrier's date");
    expect(freeTimeWords({ ...clock, freeTimeDays: null })).toBe("");
  });
  it("says where the clock stands", () => {
    expect(clockStatus(clock)).toEqual({ text: "5 days left", tone: "green" });
    expect(clockStatus({ ...clock, state: "ending", daysLeft: 1 })).toEqual({ text: "Ends in 1 day", tone: "amber" });
    expect(clockStatus({ ...clock, state: "ending", daysLeft: 0 }).text).toBe("Ends today");
    expect(clockStatus({ ...clock, state: "chargeable", chargeableDays: 3 })).toEqual({ text: "3 days over", tone: "red" });
    expect(clockStatus({ ...clock, state: "returned", chargeableDays: 0 })).toEqual({ text: "Returned in time", tone: "slate" });
    expect(clockStatus({ ...clock, state: "returned", chargeableDays: 2 })).toEqual({ text: "Returned 2 days over", tone: "red" });
    expect(clockStatus({ ...clock, state: "unknown" })).toEqual({ text: "Not set", tone: null });
  });
});

describe("noticeWords", () => {
  it("counts from the delivery", () => {
    expect(noticeWords("2026-11-01", "2026-11-04")).toBe("3 days after delivery");
    expect(noticeWords("2026-11-01", "2026-11-02")).toBe("1 day after delivery");
    expect(noticeWords("2026-11-01", "2026-11-01")).toBe("On the day of delivery");
    expect(noticeWords("2026-11-03", "2026-11-01")).toBe("2 days before delivery");
  });
  it("says nothing without both days", () => {
    expect(noticeWords(null, "2026-11-01")).toBe("");
    expect(noticeWords("2026-11-01", null)).toBe("");
  });
});

describe("who may record, close or strike", () => {
  const customs = { kind: "hold" };
  it("is anyone under the details rule", () => {
    expect(mayRecordKind({ mayChangeDetails: true, recordable: [] }, "delayed")).toBe(true);
  });
  it("is, for anyone else, only the kinds Customs keeps up", () => {
    const tracking = { mayChangeDetails: false, recordable: [customs] };
    expect(mayRecordKind(tracking, "hold")).toBe(true);
    expect(mayRecordKind(tracking, "delayed")).toBe(false);
  });
});

describe("the notice a moved date asks for", () => {
  it("is a delivery advice for the delivery date, the warehouse its own, an ETA change for the ETA", () => {
    expect(noticeKindOfMoved("plannedDeliveryDate")).toBe("delivery_advice");
    expect(noticeKindOfMoved("estimatedArrival")).toBe("eta_change");
    expect(noticeKindOfMoved("etaWarehouse")).toBe("warehouse_eta_change");
  });
});

describe("a day ahead", () => {
  it("is for a new ETD or ETA only", () => {
    expect(mayLieAhead("ETA")).toBe(true);
    expect(mayLieAhead("ETD")).toBe(true);
    expect(mayLieAhead("ATA")).toBe(false);
    expect(mayLieAhead("")).toBe(false);
    expect(mayLieAhead(undefined)).toBe(false);
  });
});

describe("a detention line already on Costs", () => {
  const line = (description: string, category = "container_detention") => ({ category, description });
  it("names the box, however spaced", () => {
    expect(detentionLineOn([line("Detention msdu 277831 5: 3 days")], "MSDU2778315", 2, "container_detention")).toBe(true);
    expect(detentionLineOn([line("Detention TGHU2205539: 3 days")], "MSDU2778315", 2, "container_detention")).toBe(false);
  });
  it("is any detention line on a job of one box, whatever its words now", () => {
    expect(detentionLineOn([line("Demurrage, rewritten")], "MSDU2778315", 1, "container_detention")).toBe(true);
  });
  it("is the line of the container, whatever number its words still have (K-11g)", () => {
    const corrected = [{ ...line("Detention MSDU2778315: 14 days"), containerNumber: "TGHU2205539" }];
    expect(detentionLineOn(corrected, "TGHU2205539", 2, "container_detention")).toBe(true);
    expect(detentionLineOn(corrected, "MSDU2778315", 2, "container_detention")).toBe(false);
    expect(detentionLineOn([{ ...line("Detention MSDU2778315: 14 days"), containerNumber: "" }], "MSDU2778315", 2, "container_detention")).toBe(true);
  });
  it("is never a line of another charge", () => {
    expect(detentionLineOn([line("MSDU2778315 storage", "storage")], "MSDU2778315", 1, "container_detention")).toBe(false);
  });
});

describe("the customer view's states", () => {
  const states = (...list: ("done" | "next" | "late" | "open" | "planned")[]) => [...customerStates(list.map((state, i) => ({ key: `m${i}`, state }))).values()];
  it("shows a passed plan as not yet confirmed, never late, as the link does (User Council E2, Q15)", () => {
    expect(states("done", "late", "next", "open")).toEqual(["done", "unconfirmed", "open", "open"]);
  });
  it("keeps only the first open step as the next one, and a plan-only date as still to come", () => {
    expect(states("done", "next", "next", "planned")).toEqual(["done", "next", "open", "open"]);
  });
  it("shows an earlier step nobody noted, while a later one happened, as only planned", () => {
    expect(states("late", "done", "next")).toEqual(["open", "done", "next"]);
  });
});

describe("the customer's word for a step", () => {
  it("calls an open step with a planned day Planned, and one with none Still to come (User Council E2)", () => {
    expect(customerStateName("open", true)).toBe("Planned");
    expect(customerStateName("open", false)).toBe("Still to come");
  });
  it("names the other states whatever the plan", () => {
    expect(customerStateName("done", false)).toBe("Done");
    expect(customerStateName("next", true)).toBe("Next step");
    expect(customerStateName("unconfirmed", true)).toBe("Not yet confirmed");
  });
});

describe("an event's place", () => {
  it("keeps the port and the typed terminal apart", () => {
    expect(composePlace("Hamburg (DEHAM)", "Hamburg CTA")).toBe("Hamburg (DEHAM) · Hamburg CTA");
  });

  it("is either part alone when the other is empty, trimmed", () => {
    expect(composePlace(" Hamburg (DEHAM) ", "  ")).toBe("Hamburg (DEHAM)");
    expect(composePlace("", "Depot Mělník")).toBe("Depot Mělník");
    expect(composePlace("", "")).toBe("");
  });

  it("never exceeds what the server keeps", () => {
    expect(composePlace("x".repeat(150), "y".repeat(150))).toHaveLength(200);
  });
});

describe("the Timeline's Nothing planned yet (SHP-1482)", () => {
  const row = (key: string, over: Partial<{ planned: string | null; actual: string | null; detail: string }> = {}) => ({ key, planned: null, actual: null, detail: "", ...over });

  it("shows on a new job whose only detail is the customs status", () => {
    expect(nothingPlanned([row("departed"), row("customs", { detail: "Waiting For Commercial Paperwork" }), row("arrived")])).toBe(true);
  });

  it("does not show once a date is planned or happened", () => {
    expect(nothingPlanned([row("departed", { planned: "2026-12-20" }), row("customs", { detail: "Waiting For Commercial Paperwork" })])).toBe(false);
    expect(nothingPlanned([row("departed", { actual: "2026-12-10" })])).toBe(false);
    expect(nothingPlanned([row("customs", { planned: "2026-12-20", detail: "Urgent" })])).toBe(false);
  });

  it("does not show while another row has a detail of its own", () => {
    expect(nothingPlanned([row("vessel", { detail: "MSC ANNA 123E" })])).toBe(false);
  });
});

describe("what striking an event does", () => {
  it("is said for the date it cleared and for the customs status", () => {
    expect(strikeWords({ kind: "arrived", effect: "applied", sets: "ATA" })).toBe("This also clears the ATA, if it is still this date.");
    expect(strikeWords({ kind: "eta_changed", effect: "applied", sets: "ETA" })).toContain("The event goes away");
    for (const effect of ["applied", "none"]) expect(strikeWords({ kind: "customs_released", effect, sets: "customs status" })).toContain("puts the customs status back, if this event set it");
  });
});

describe("the free time a colleague saved meanwhile", () => {
  it("names the days and the carrier's date", () => {
    expect(freeTimeNow({ freeTimeDays: 7, freeTimeFrom: "discharge", lastFreeDayStated: "2026-12-20" })).toBe("7 d from discharge · carrier's date 20.12.2026");
    expect(freeTimeNow({ freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDayStated: null })).toBe("no free time");
  });
});
