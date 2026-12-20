import { describe, expect, it } from "vitest";
import { TRUCKING_APPROVALS_UNREAD, truckingApprovalsTitle, truckingBellTitle, truckingNobodyTitle } from "./truckingBell";

describe("the title of a Trucking bell line", () => {
  it("names a contract list ending as one, not as an order not confirmed (Test Council S12-07)", () => {
    expect(truckingBellTitle("REJECTED", "LCZ2026000001")).toBe("Rejected · LCZ2026000001");
    expect(truckingBellTitle("NOT_CONFIRMED", "LCZ2026000001")).toBe("Not confirmed · LCZ2026000001");
    expect(truckingBellTitle("SELL_LIST_ENDING", "Alfa 2026")).toBe("Contract list ends · Alfa 2026");
    expect(truckingBellTitle("SOMETHING_NEW", "Alfa 2026")).toBe("Alfa 2026");
    expect(truckingBellTitle("ANSWERED", "Margin approved · TCZ1")).toBe("Margin approved · TCZ1");
  });

  const QUEUES = ["margin", "cover", "invoice", "haulier", "buyPrice", "exception", "charges", "notice"] as const;
  const read = (yours: number, nobody = 0, unread: readonly string[] = [], countsAtLeast = { yours: false, nobody: false }) => ({
    approvals: { yours, nobody, countsAtLeast, queues: Object.fromEntries(QUEUES.map((q) => [q, unread.includes(q) ? null : []])) as never },
    isError: false,
  });

  it("has one line for a manager who may answer something, and none for nothing (Council Outlay 16, D16)", () => {
    expect([truckingApprovalsTitle(read(0)), truckingApprovalsTitle(read(3))]).toEqual([null, "Trucking: 3 waiting for a manager"]);
  });

  it("has one line for an admin about what nobody at work can approve (Owl Council 4, K31)", () => {
    expect([truckingNobodyTitle(read(3, 0)), truckingNobodyTitle(read(3, 2))]).toEqual([null, "Trucking: nobody at work can approve 2"]);
  });

  // The server counts over the queues it read: a queue it could not read counts 0 there.
  it("says a figure is at least that when a queue, or something it is counted over, was not read", () => {
    expect(truckingApprovalsTitle(read(2, 0, ["invoice"]))).toBe("Trucking: 2+ waiting for a manager");
    expect(truckingApprovalsTitle(read(2, 0, [], { yours: true, nobody: true }))).toBe("Trucking: 2+ waiting for a manager");
    expect(truckingNobodyTitle(read(2, 1, ["invoice"]))).toBe("Trucking: nobody at work can approve 1+");
  });

  it("says it exact when only a part it is not counted over was not read: the answers given, or who is at work for the manager's own figure (re-review of system-29)", () => {
    // Who is at work today feeds what nobody at work can approve, not what the reader may answer.
    const peopleUnread = { yours: false, nobody: true };
    expect(truckingApprovalsTitle(read(2, 1, [], peopleUnread))).toBe("Trucking: 2 waiting for a manager");
    expect(truckingNobodyTitle(read(2, 1, [], peopleUnread))).toBe("Trucking: nobody at work can approve 1+");
    expect(truckingNobodyTitle(read(2, 1))).toBe("Trucking: nobody at work can approve 1");
  });

  it("says the approvals could not be read when no queue was, or the read failed, never nothing", () => {
    expect(truckingApprovalsTitle(read(0, 0, QUEUES))).toBe(TRUCKING_APPROVALS_UNREAD);
    expect(truckingApprovalsTitle({ approvals: null, isError: true })).toBe(TRUCKING_APPROVALS_UNREAD);
    // Not in yet is not a failure.
    expect(truckingApprovalsTitle({ approvals: null, isError: false })).toBeNull();
    // The admin's line leaves it to the manager's.
    expect(truckingNobodyTitle(read(0, 0, QUEUES))).toBeNull();
  });
});
