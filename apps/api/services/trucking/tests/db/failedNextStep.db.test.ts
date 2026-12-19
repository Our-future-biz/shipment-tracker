import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db, inTx } from "../../db/db";
import { exceptionRepository } from "../../repositories/exception.repository";
import { truckingConsignmentTable, type NewTruckingConsignmentRecord } from "../../schemas/truckingConsignment.schema";

// The next step of a failed delivery as the database keeps it (Owl Council 4, step 8). Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/failedNextStep.db.test.ts).

const stop = (kind: string) => ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

describe("an undone return", () => {
  it("clears only the open 'back to the sender' of that consignment", async () => {
    const companyId = randomUUID();
    const booking = async (n: number) =>
      (
        await db
          .insert(truckingConsignmentTable)
          .values({ companyId, ref: `TCZ209300000${n}`, shipmentId: randomUUID(), customerId: randomUUID(), customerName: "Alfa", pickupDate: "2026-12-14", pickup: stop("PICKUP"), delivery: stop("DELIVERY"), load: { pieces: 1 } as never })
          .returning()
      )[0]!.id;
    const [mine, other] = [await booking(1), await booking(2)];
    const nextStep = (step: "RETURN" | "STORE") => ({ step, day: null, note: "x", at: "2026-12-14T08:00:00.000Z", by: "Eva" });
    const add = (consignmentId: string, step: "RETURN" | "STORE", over: object = {}) =>
      inTx((tx) => exceptionRepository.insert(tx, { companyId, consignmentId, kind: "FAILED_DELIVERY", failedReason: "ABSENT", description: "", nextStep: nextStep(step), ...over }));
    const back = await add(mine, "RETURN");
    const kept = [await add(mine, "STORE"), await add(mine, "RETURN", { decision: "ABSORB", amount: 0, closedAt: new Date() }), await add(other, "RETURN")];
    await inTx((tx) => exceptionRepository.clearReturnStep(tx, companyId, mine));
    expect(await exceptionRepository.find(companyId, back.id)).toMatchObject({ nextStep: null, version: 2 });
    for (const e of kept) expect(await exceptionRepository.find(companyId, e.id)).toMatchObject({ nextStep: e.nextStep, version: 1 });
  });
});
