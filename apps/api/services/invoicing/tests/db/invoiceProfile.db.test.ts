import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// Saving the issuer details against the database (repositories/invoiceProfile): only over the version the form was
// filled from, one of two saves at once, and with the record of what changed. Each test works in a company of its
// own. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { invoiceProfileRepository, profileVersion } from "../../repositories/invoiceProfile.repository";
import type { InvoiceProfileInput } from "../../lib/invoiceProfile";

const details = (city: string): InvoiceProfileInput => ({
  companyName: "Test s.r.o.", street: "Dlouhá 1", city, postalCode: "110 00", country: "CZ", ico: "", dic: "", vatPayer: false,
  registerEntry: "", email: "", phone: "", web: "", logoData: "", bankAccounts: [], defaultDueDays: 14, footerNote: "",
});
const save = (companyId: string, city: string, version: string) =>
  invoiceProfileRepository.save(companyId, details(city), version, { userId: randomUUID(), userEmail: `${city}@test.cz` }, (before) => [
    { field: "City", from: before?.city ?? "", to: city },
  ]);

describe("saving the issuer details", () => {
  it("saves over the version it was filled from and records it, and refuses an older one", async () => {
    const companyId = randomUUID();
    const first = await save(companyId, "Praha", "");
    expect(first?.city).toBe("Praha");
    expect((await save(companyId, "Brno", profileVersion(first)))?.city).toBe("Brno");
    // The first form's version again: refused, with nothing written.
    expect(await save(companyId, "Ostrava", profileVersion(first))).toBeNull();
    expect((await invoiceProfileRepository.getByCompany(companyId))?.city).toBe("Brno");
    const changes = await invoiceProfileRepository.listChanges(companyId);
    expect(changes.map((c) => [c.changedByName, c.changes])).toEqual([
      ["Brno@test.cz", [{ field: "City", from: "Praha", to: "Brno" }]],
      ["Praha@test.cz", [{ field: "City", from: "", to: "Praha" }]],
    ]);
    expect(await invoiceProfileRepository.listChanges(randomUUID())).toEqual([]);
  });

  it("lets one of two saves at the same moment through", async () => {
    const companyId = randomUUID();
    const firsts = await Promise.all([save(companyId, "A", ""), save(companyId, "B", "")]);
    expect(firsts.filter(Boolean)).toHaveLength(1);
    const version = profileVersion(firsts.find(Boolean)!);
    const seconds = await Promise.all([save(companyId, "C", version), save(companyId, "D", version)]);
    expect(seconds.filter(Boolean)).toHaveLength(1);
  });
});
