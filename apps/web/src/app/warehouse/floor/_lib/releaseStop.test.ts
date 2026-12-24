import { describe, expect, it } from "vitest";
import { shipmentNotReadOf } from "@/app/warehouse/gate-log/_lib/shipmentNotRead";
import { classifyError } from "./queue";
import { floorNotReadText, floorReleaseStopText, stopWhy } from "./releaseStop";

const UNPAID = "The WH release can't be stamped: the job is on prepayment and not paid - FV2026001 (1,200.00 EUR left to pay). As a manager you can release it all the same: give a reason (at least 3 characters)";
const UNCHECKED = "Whether the job is paid could not be checked: try again in a moment. A manager can release it with a reason";

describe("a WH release floor mode sent that the prepayment stop refused (n28)", () => {
  it("keeps the server's why - amounts with their decimal points too - and drops what it says to do next", () => {
    expect(stopWhy(UNPAID)).toBe("The WH release can't be stamped: the job is on prepayment and not paid - FV2026001 (1,200.00 EUR left to pay).");
    expect(stopWhy(UNCHECKED)).toBe("Whether the job is paid could not be checked: try again in a moment.");
    expect(stopWhy("No sentence end")).toBe("No sentence end");
  });

  it("shows a warehouse account the server's own sentence as it is, with no link to a gate job it cannot open", () => {
    const held = "The WH release can't be stamped: it is held for payment. Ask a manager to release it.";
    expect(floorReleaseStopText(held, false, true)).toEqual({ why: held, next: "" });
  });

  it("points a manager to the reason on the full gate job, and a user to ask a manager there", () => {
    expect(floorReleaseStopText(UNPAID, true).next).toBe("Release it with a reason on the full gate job");
    expect(floorReleaseStopText(UNPAID, false).next).toBe("Ask a manager to release it on the full gate job");
  });
});

describe("a WH release whose shipment could not be read", () => {
  const NOT_READ = "The shipment could not be read just now, so customs and the B/L were not checked again — try again in a moment";
  const forManager = `${NOT_READ}. As a manager you can release it all the same: give a reason (at least 3 characters)`;
  const refused = (message: string, code = "failed_precondition") => ({ status: 400, code, message });

  it("is a refusal, not a lost connection: the signed hand-over stays open", () => {
    expect(classifyError(refused(NOT_READ))).toEqual({ type: "refused", error: NOT_READ });
    expect(shipmentNotReadOf(refused(NOT_READ))).toBe(NOT_READ);
    expect(shipmentNotReadOf(refused("Release box NOT armed"))).toBeNull();
    expect(shipmentNotReadOf(refused(NOT_READ, "unavailable"))).toBeNull();
    expect(shipmentNotReadOf(null)).toBeNull();
  });

  it("tells a manager where the reason is given, and anybody else to try again", () => {
    expect(floorNotReadText(forManager, true)).toBe(`${NOT_READ}. Or release it with a reason on the full gate job.`);
    expect(floorNotReadText(NOT_READ, false)).toBe(NOT_READ);
  });
});
