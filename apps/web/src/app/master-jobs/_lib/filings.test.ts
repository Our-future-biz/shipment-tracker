import { describe, expect, it } from "vitest";
import type { MasterJobFiling } from "@/hooks/useMasterJobFilings";
import { dueWords, filingState, leftWords, nextDeadlineWords, sentWords } from "./filings";

const filing = (over: Partial<MasterJobFiling> = {}): MasterJobFiling => ({ filing: "siClosing", name: "SI", date: "2026-12-31", time: "12:00", workedOut: false, days: 1, due: "urgent", minutesLeft: null, state: "open", why: "", sent: null, ...over });
const SENT = { id: "f1", byName: "Eva", at: "2026-12-30T09:15:00.000Z", late: false, shipments: 2 };

describe("the filings of a master job in words", () => {
  it("say the deadline and the time left while there is something to send", () => {
    expect(dueWords(filing())).toBe("31.12.2026 12:00");
    expect(dueWords(filing({ workedOut: true, time: "" }))).toBe("31.12.2026 (4 working days before the ETD)");
    expect(dueWords(filing({ date: null }))).toBe("No deadline entered");
    expect(leftWords(filing())).toBe("tomorrow");
    expect(leftWords(filing({ days: 0, minutesLeft: 135 }))).toBe("2 h 15 min left");
    expect(leftWords(filing({ days: 0, minutesLeft: 40 }))).toBe("40 min left");
    expect(leftWords(filing({ days: 0, due: "missed" }))).toBe("overdue since 12:00");
    expect(leftWords(filing({ days: -2, due: "missed" }))).toBe("overdue 2 days");
    expect(leftWords(filing({ state: "sent", sent: SENT }))).toBe("");
  });

  it("say where each stands and who sent it", () => {
    expect(filingState(filing())).toEqual({ text: "To send", tone: "r" });
    expect(filingState(filing({ state: "sent", sent: SENT })).text).toBe("Sent");
    expect(filingState(filing({ state: "sent", sent: { ...SENT, late: true } })).text).toBe("Sent late");
    expect(filingState(filing({ state: "again", sent: SENT })).text).toBe("Send again");
    expect(sentWords({ sent: SENT })).toBe("by Eva, 30.12.2026 10:15, for 2 shipments");
  });

  it("name the next deadline on the list", () => {
    const due = (over: object) => nextDeadlineWords({ key: "siClosing", date: "2026-12-30", time: "12:00", days: 0, state: "urgent", ...over } as Parameters<typeof nextDeadlineWords>[0]);
    expect(due({})).toBe("SI closing today 12:00");
    expect(due({ state: "missed" })).toBe("SI closing overdue since 12:00");
    expect(due({ state: "missed", days: -1 })).toBe("SI closing overdue 1 day");
    expect(due({ key: "closingDate", days: 5, time: "" })).toBe("Closing in 5 days");
    expect(nextDeadlineWords(null)).toBe("");
  });
});
