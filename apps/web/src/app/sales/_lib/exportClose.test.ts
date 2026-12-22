import { describe, expect, it } from "vitest";
import { exportClosesQuote, reprintBlock } from "./exportClose";

describe("exportClosesQuote", () => {
  it("closes a quote that has not gone out yet; one that went out or is decided is printed as it is", () => {
    for (const status of ["draft", "ready_to_send", "revised"]) expect(exportClosesQuote(status), status).toBe(true);
    for (const status of ["quoted", "feedback", "won", "lost", "expired", "replaced"]) expect(exportClosesQuote(status), status).toBe(false);
  });
});

describe("reprintBlock", () => {
  const sendBlocked = "margin 2 % is below the 8 % floor - ask a manager";

  it("holds the revision of a Won quote by what holds its e-mail (SA30-2446)", () => {
    expect(reprintBlock({ storedStatus: "won", data: { wonRevisionOf: "QCZ1" }, sendBlocked })).toBe(sendBlocked);
    expect(reprintBlock({ storedStatus: "won", data: { wonRevisionOf: "QCZ1" }, sendBlocked: null })).toBeNull();
  });

  it("prints every other quote that went out as it was sent", () => {
    for (const storedStatus of ["quoted", "won", "lost", "replaced"]) expect(reprintBlock({ storedStatus, data: {}, sendBlocked })).toBeNull();
  });
});
