import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { exceptionNoticeOf } from "../lib/exceptionNotice";
import type { TruckingExceptionRecord } from "../schemas/avizace.schema";

// What an exception recorded on a consignment tells its job (Owl Council 3, S5).
const e = (over: Partial<TruckingExceptionRecord> = {}) =>
  ({ id: "e1", kind: "DAMAGE", failedReason: null, waitingMinutes: null, description: " Two cartons crushed ", pieces: 2, ...over }) as TruckingExceptionRecord;

describe("the notice of an exception", () => {
  it("says what it is, on which consignment, with its colli and words", () => {
    expect(exceptionNoticeOf(e(), "TCZ2026000017")).toEqual({
      exceptionId: "e1",
      kind: "DAMAGE",
      failedReason: null,
      label: "Damage",
      consignmentRef: "TCZ2026000017",
      pieces: 2,
      note: "Two cartons crushed",
    });
  });

  it("names a failed delivery's reason and the minutes waited", () => {
    expect(exceptionNoticeOf(e({ kind: "FAILED_DELIVERY", failedReason: "REFUSED_DAMAGED", pieces: null }), "TCZ1")).toMatchObject({
      label: "Failed delivery (refused as damaged)",
      failedReason: "REFUSED_DAMAGED",
      pieces: null,
    });
    expect(exceptionNoticeOf(e({ kind: "WAITING_TIME", waitingMinutes: 45, description: "" }), "TCZ1")).toMatchObject({ label: "Waiting time 45 min", note: "" });
  });

  it("does not say an 'Other' twice: its description is its name", () => {
    expect(exceptionNoticeOf(e({ kind: "OTHER", description: "Customer wants it at the back gate" }), "TCZ1")).toMatchObject({ label: "Customer wants it at the back gate", note: "" });
  });
});
