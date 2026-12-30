import { beforeEach, describe, expect, it, vi } from "vitest";

// A sold-at-cost amount typed on a page a colleague's change is not on yet (fault 6): compared with the row under the
// shipment's lock. Against a stand-in connection that answers the row, then its cost, and records what is written.
const fake = vi.hoisted(() => {
  const state = { row: {} as Record<string, unknown>, share: {} as Record<string, unknown>, reads: 0, steps: [] as string[] };
  const read = async () => [state.reads++ % 2 === 0 ? state.row : state.share];
  const written = (step: string) => ({ returning: async () => (state.steps.push(step), [{ ...state.row }]) });
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ limit: read }) }) }),
    update: () => ({ set: () => ({ where: () => ({ ...written("update"), then: undefined }) }) }),
    insert: () => ({ values: () => ({ onConflictDoNothing: () => written("ask") }) }),
  };
  return { state, tx };
});
vi.mock("../../db/db", () => ({ db: { transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(fake.tx) } }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesLock: vi.fn(async () => void fake.state.steps.push("lock")) }));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: { invoicedSellingRowIds: vi.fn(async () => new Set()) } }));

import { sellingAmountRequestRepository as repo } from "../../repositories/sellingAmountRequest.repository";

const save = (amount: string, was?: { amount: string; currency: string }) =>
  repo.change("c1", "s1", "row", { amount, reason: "Customer goodwill", userId: "u1", userEmail: "rep@example.test", jobNumber: "CZ00000024", ...(was && { was }) });

beforeEach(() => {
  fake.state.row = { id: "row", companyId: "c1", shipmentId: "s1", sourceMasterJobRef: "master:m:l", amount: "120.00", currency: "EUR", category: "container_demurrage" };
  fake.state.share = { real: "80.00", realCurrency: "EUR", est: null, estCurrency: "EUR" };
  fake.state.reads = 0;
  fake.state.steps = [];
});

describe("a selling amount typed over one a colleague changed meanwhile", () => {
  it("is not written, nor asked of a manager: the amount there now is answered", async () => {
    await expect(save("95.00", { amount: "80.00", currency: "EUR" })).resolves.toEqual({ outcome: "changed", amount: "120.00", currency: "EUR" });
    fake.state.reads = 0;
    await expect(save("50.00", { amount: "80.00", currency: "EUR" })).resolves.toMatchObject({ outcome: "changed" });
    // The same number in another currency is another amount.
    fake.state.reads = 0;
    await expect(save("130.00", { amount: "120.00", currency: "USD" })).resolves.toMatchObject({ outcome: "changed" });
    expect(fake.state.steps).toEqual(["lock", "lock", "lock"]);
  });

  it("is no conflict while the row has what the page showed, or already what is saved, or the page did not say", async () => {
    await expect(save("50.00", { amount: "120", currency: "EUR" })).resolves.toMatchObject({ outcome: "asked" });
    for (const was of [{ amount: "120", currency: "EUR" }, { amount: "80.00", currency: "EUR" }, undefined]) {
      fake.state.reads = 0;
      vi.spyOn(repo as unknown as { withdrawFor: () => Promise<void> }, "withdrawFor").mockResolvedValueOnce(undefined);
      await expect(save("120.00", was)).resolves.toMatchObject({ outcome: "saved" });
    }
  });
});
