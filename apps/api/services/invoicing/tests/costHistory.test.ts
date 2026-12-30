import { beforeEach, describe, expect, it, vi } from "vitest";

// What a person changes on Costs Breakdown is told to the shipment's History (fault 25).
const pub = vi.hoisted(() => ({ publish: vi.fn(), toMasterJob: vi.fn(), getAuthData: vi.fn() }));
vi.mock("../topics", () => ({ shipmentCostsChanged: { publish: pub.publish }, masterJobCostsChanged: { publish: pub.toMasterJob } }));
vi.mock("~encore/auth", () => ({ getAuthData: pub.getAuthData }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));

import { buyingLineText, masterJobLineText, sellingLineText } from "../lib/costHistory";
import { tellCostHistory, tellMasterJobCostHistory } from "../services/costHistory.service";

const selling = { category: "container_storage", description: "", customer: "", qty: "2.00", amount: "150.00", currency: "EUR", invoice: true, vatCode: null };

beforeEach(() => {
  vi.clearAllMocks();
  pub.getAuthData.mockReturnValue({ userID: "u1" });
  pub.publish.mockResolvedValue("m1");
});

describe("a cost line in words", () => {
  it("names the charge, both amounts, the vendor and the invoice", () => {
    expect(
      buyingLineText({ category: "Typed charge", description: "port to port", estQty: "2.00", estAmount: "475.00", estCurrency: "EUR", realQty: null, realAmount: "900.00", realCurrency: "USD", vendor: "Hauler", invoiceNumber: "F-1" }),
    ).toBe("Typed charge - port to port · estimate 2 × 475.00 EUR · real 900.00 USD · Hauler · invoice F-1");
    expect(buyingLineText({ category: "" })).toBe("No category");
  });

  it("says how a selling line is billed only when it is not the usual way", () => {
    expect(sellingLineText(selling)).toMatch(/ · 2 × 150\.00 EUR$/);
    expect(sellingLineText({ ...selling, invoice: false, vatCode: "RC", customer: "Storage" })).toMatch(/ · invoice text "Storage" · VAT RC · not ticked for Invoice$/);
  });
});

describe("telling the shipment's History", () => {
  it("publishes one event with who, when and the line before and after", async () => {
    await tellCostHistory("c1", "s1", [{ what: "buying", before: "a", after: "b" }]);
    expect(pub.publish).toHaveBeenCalledExactlyOnceWith({
      companyId: "c1",
      shipmentId: "s1",
      userId: "u1",
      changedAt: expect.any(String),
      changes: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), what: "buying", before: "a", after: "b" }],
    });
  });

  it("keeps the id it is given, so a line added again after a lost answer is one entry", async () => {
    await tellCostHistory("c1", "s1", [{ id: "line-1", what: "buying", before: "", after: "b" }]);
    expect(pub.publish.mock.calls[0]![0].changes[0].id).toBe("line-1");
  });

  it("says nothing of a save that changed nothing shown (a line moved in the list)", async () => {
    await tellCostHistory("c1", "s1", [{ what: "buying", before: "a", after: "a" }]);
    expect(pub.publish).not.toHaveBeenCalled();
  });

  it("never fails the money write", async () => {
    pub.publish.mockRejectedValue(new Error("down"));
    await expect(tellCostHistory("c1", "s1", [{ what: "selling", before: "", after: "b" }])).resolves.toBeUndefined();
  });
});

describe("a master job's costs (Council Outlay 17, S4)", () => {
  const line = { category: "Typed charge", estAmount: "300.00", estCurrency: "EUR", splitMethod: "wm" as const, inSplit: true, excludedShipmentIds: [] as string[], containerNumber: "", chargeOn: false };

  it("say how a line is shared out, and which shipments carry none of it", () => {
    expect(masterJobLineText(line)).toBe("Typed charge · estimate 300.00 EUR · split by weight or volume");
    expect(masterJobLineText({ ...line, splitMethod: "shipment", excludedShipmentIds: ["s1"] }, new Map([["s1", "CZLCL00000137"]]))).toMatch(/ · split equally · without CZLCL00000137$/);
    expect(masterJobLineText({ ...line, containerNumber: "MSKU1234565", chargeOn: true })).toMatch(/container MSKU1234565.*charged on to the customers/);
    expect(masterJobLineText({ ...line, inSplit: false, excludedShipmentIds: ["s1"] })).toMatch(/ · not in the split$/);
  });

  it("are told with who and when, a change that shows none left out, and never fail the money write", async () => {
    await tellMasterJobCostHistory("c1", "m1", [
      { what: "line", before: "a", after: "a" },
      { what: "split", before: "", after: "Carried by 2 shipments" },
    ]);
    expect(pub.toMasterJob).toHaveBeenCalledExactlyOnceWith({
      companyId: "c1",
      masterJobId: "m1",
      userId: "u1",
      changedAt: expect.any(String),
      changes: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), what: "split", before: "", after: "Carried by 2 shipments" }],
    });
    pub.toMasterJob.mockRejectedValue(new Error("down"));
    await expect(tellMasterJobCostHistory("c1", "m1", [{ what: "line", before: "", after: "b" }])).resolves.toBeUndefined();
  });
});
