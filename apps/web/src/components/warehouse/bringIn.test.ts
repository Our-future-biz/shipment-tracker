import { describe, expect, it } from "vitest";
import { bringInOutcome, mayBringIn, NOT_BROUGHT_IN } from "./bringIn";

const result = (outcome: "created" | "already" | "failed", ref = "", reason = "") => ({ outcome, ref, reason });

describe("Bring in from the job's Pick-up (a job not in the warehouse yet)", () => {
  it("is offered to the office roles, never to the warehouse account", () => {
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(mayBringIn(role), role).toBe(true);
    expect(mayBringIn("warehouse")).toBe(false);
    expect(mayBringIn(undefined)).toBe(false);
  });

  it("says the position it became", () => {
    expect(bringInOutcome(result("created", "WCZ2026000007"))).toEqual({ level: "success", text: "Brought into the warehouse as position WCZ2026000007 — set up its pick-up below" });
  });

  it("says the job was in the warehouse already", () => {
    expect(bringInOutcome(result("already", "WCZ2026000003"))).toEqual({ level: "info", text: "Already in the warehouse as position WCZ2026000003" });
  });

  it("says why it was not brought in, in the server's words", () => {
    expect(bringInOutcome(result("failed", "", "The shipment is cancelled"))).toEqual({ level: "error", text: `${NOT_BROUGHT_IN}: The shipment is cancelled` });
    expect(bringInOutcome(undefined)).toEqual({ level: "error", text: NOT_BROUGHT_IN });
  });
});
