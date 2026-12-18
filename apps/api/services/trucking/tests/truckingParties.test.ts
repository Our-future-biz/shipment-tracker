import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ invoicing: {}, sales: {} }));

import { haulierParty } from "../lib/truckingParties";

// The transport order printed "Nádražní 5, Brno, 60200 · Brno": the registry address names the city already (TRC-2950).
describe("the haulier's address on a document", () => {
  const company = (city: string) => ({ companyName: "Bravo Trans s.r.o.", city, ico: "12345678", dic: "CZ12345678" }) as Parameters<typeof haulierParty>[0];
  const city = (town: string, registeredAddress: string) => haulierParty(company(town), { registeredAddress, country: "CZ" }, null).city;

  it("prints the city once", () => {
    expect(city("Brno", "Nádražní 5, Brno, 60200")).toBe("");
    expect(city("Ústí nad Labem", "Dlouhá 1, 400 01 Ústí nad Labem")).toBe("");
  });

  it("keeps it when the address does not name it as a place of its own", () => {
    expect(city("Most", "Mostecká 1, Praha")).toBe("Most");
    expect(city("Brno", "")).toBe("Brno");
  });
});
