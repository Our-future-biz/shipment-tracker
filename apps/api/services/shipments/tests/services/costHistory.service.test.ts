import { expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ createWithIds: vi.fn() }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: repo }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));

import { historyLabel } from "../../lib/shipmentHistory";
import { costHistoryService } from "../../services/costHistory.service";

// Cost changes told by Invoicing become lines of the shipment's History (fault 25).
it("keeps a line per change under the change's own id, at the moment it was made", async () => {
  await costHistoryService.costsChanged({
    companyId: "c1",
    shipmentId: "s1",
    userId: "u1",
    changedAt: "2026-12-29T10:00:00.000Z",
    changes: [
      { id: "h1", what: "buying", before: "Freight · real 900.00 EUR", after: "Freight · real 950.00 EUR" },
      { id: "h2", what: "selling", before: "Freight · 1200.00 EUR", after: "" },
    ],
  });
  const at = new Date("2026-12-29T10:00:00.000Z");
  expect(repo.createWithIds).toHaveBeenCalledExactlyOnceWith("c1", "s1", [
    { id: "h1", userId: "u1", field: "buyingCost", oldValue: "Freight · real 900.00 EUR", newValue: "Freight · real 950.00 EUR", changedAt: at },
    { id: "h2", userId: "u1", field: "sellingCost", oldValue: "Freight · 1200.00 EUR", newValue: null, changedAt: at },
  ]);
  expect(["buyingCost", "sellingCost", "costsCopied"].map((field) => historyLabel(field))).toEqual(["Buying cost", "Selling cost", "Costs copied"]);
});
