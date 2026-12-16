import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// The billing-currency lock against the database (repositories/billingCurrencyLock): the look a currency following
// a new customer decides by, under the lock alone (services/billingStart), waits for a line being written under it
// shared and then sees that line; a line waits for the move; two lines don't wait for each other. Each test works in a
// company and shipment of its own. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { db } from "../../db/db";
import { billingCurrencyLock } from "../../repositories/billingCurrencyLock.repository";
import { billingSettingsRepository } from "../../repositories/billingSettings.repository";
import { sellingCostRepository } from "../../repositories/sellingCost.repository";

/** A point a transaction waits at until it is opened. */
const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};

/** Whether the promise settles within a moment: one waiting on a lock does not (its wait lasts up to the statement timeout). */
const settlesSoon = (p: Promise<unknown>, ms = 400) =>
  Promise.race([p.then(() => true, () => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);

const line = (shipmentId: string) => ({ shipmentId, category: "road_freight", description: "Freight", qty: "1.00", amount: "1000.00", currency: "CZK" });

describe("the billing-currency lock", () => {
  it("makes the move's look wait for a line written meanwhile, and then see it", async () => {
    const companyId = randomUUID();
    const shipmentId = randomUUID();
    const written = gate();
    const release = gate();
    // The line is inserted and its transaction stays open, holding the lock shared.
    const writing = sellingCostRepository.createLine(companyId, line(shipmentId), async () => {
      written.open();
      await release.opened;
    });
    await written.opened;
    const look = billingSettingsRepository.withCurrencyLocked(companyId, shipmentId, (tx) => sellingCostRepository.listByShipmentId(shipmentId, companyId, tx));
    expect(await settlesSoon(look)).toBe(false);
    release.open();
    await writing;
    expect(await look).toHaveLength(1);
  });

  it("makes a line wait for the move to commit", async () => {
    const companyId = randomUUID();
    const shipmentId = randomUUID();
    const held = gate();
    const release = gate();
    const move = billingSettingsRepository.withCurrencyLocked(companyId, shipmentId, async () => {
      held.open();
      await release.opened;
    });
    await held.opened;
    const writing = sellingCostRepository.createLine(companyId, line(shipmentId));
    expect(await settlesSoon(writing)).toBe(false);
    release.open();
    await move;
    await expect(writing).resolves.toMatchObject({ companyId, shipmentId });
  });

  it("lets two writes onto one shipment's billing go side by side", async () => {
    const companyId = randomUUID();
    const shipmentId = randomUUID();
    const held = gate();
    const release = gate();
    const first = db.transaction(async (tx) => {
      await billingCurrencyLock(tx, companyId, shipmentId, "shared");
      held.open();
      await release.opened;
    });
    await held.opened;
    expect(await settlesSoon(db.transaction((tx) => billingCurrencyLock(tx, companyId, shipmentId, "shared")))).toBe(true);
    release.open();
    await first;
  });
});
