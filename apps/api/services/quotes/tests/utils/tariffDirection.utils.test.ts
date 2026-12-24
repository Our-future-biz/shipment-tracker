import { describe, expect, it } from "vitest";
import { keepWaitingTariffUpdates, tariffDirectionGateMessage, tariffUpdateGateMessage, withoutRoadUpdates } from "../../utils/tariffDirection.utils";

const rail = (pricedDirection?: string) => ({ tariffRef: "rail:v1", chargeCode: "inland_haulage", ...(pricedDirection ? { pricedDirection } : {}) });
const ocean = (pricedDirection?: string) => ({ tariffRef: "ocean:v2", chargeCode: "ocean_freight", ...(pricedDirection ? { pricedDirection } : {}) });

describe("tariffDirectionGateMessage", () => {
  it("holds a quote with a line priced in the other Trade Direction", () => {
    const message = tariffDirectionGateMessage({ direction: "Import", buyingLines: [ocean("export"), rail("import")] });
    expect(message).toMatch(/^A buying line was priced from an export tariff, and the quote is now an import/);
  });

  it("counts the lines and says when the quote has no Trade Direction", () => {
    const message = tariffDirectionGateMessage({ buyingLines: [ocean("export"), rail("import")] });
    expect(message).toMatch(/^2 buying lines were priced from an export tariff, and the quote is without a Trade Direction .* remove the lines$/);
  });

  it("lets lines priced in the quote's direction, lines from before it was remembered, and other tariffs go", () => {
    expect(tariffDirectionGateMessage({ direction: "Export", buyingLines: [ocean("export"), rail()] })).toBeNull();
    expect(tariffDirectionGateMessage({ direction: "Export", buyingLines: [{ tariffRef: "collection:v3", pricedDirection: "import" }] })).toBeNull();
    expect(tariffDirectionGateMessage({ direction: "Export", buyingLines: [{ supplier: "typed", pricedDirection: "import" }] })).toBeNull();
  });

  it("reads anything that is no quote document as nothing to hold", () => {
    expect(tariffDirectionGateMessage(null)).toBeNull();
    expect(tariffDirectionGateMessage({ buyingLines: "x" })).toBeNull();
    expect(tariffDirectionGateMessage({ direction: "Import", buyingLines: [null, 3, rail("sideways")] })).toBeNull();
  });
});

describe("keepWaitingTariffUpdates (SAL#10)", () => {
  const update = { oldRef: "ocean:v2", kind: "ocean", newVersionId: "v3", newRateId: null };
  const road = { oldRef: "trucking:t1", kind: "road", newVersionId: "t2", newRateId: null };
  const stored = { tariffUpdates: [update], buyingLines: [{ tariffRef: "ocean:v2" }] };

  it("keeps a rate the saved lines still wait for when the save leaves it out, so the gate still holds the quote", () => {
    const saved = keepWaitingTariffUpdates({ buyingLines: [{ tariffRef: "ocean:v2" }] }, stored);
    expect(saved.tariffUpdates).toEqual([update]);
    expect(tariffUpdateGateMessage(saved)).not.toBeNull();
  });

  it("lets an approval take the rate off with the lines it priced", () => {
    const incoming = { buyingLines: [{ tariffRef: "ocean:v3" }] };
    expect(keepWaitingTariffUpdates(incoming, stored)).toBe(incoming);
  });

  it("lets a rate whose lines were removed go", () => {
    expect(keepWaitingTariffUpdates({ buyingLines: [] }, stored).tariffUpdates).toBeUndefined();
  });

  it("takes the rates sent as sent and does not add one twice", () => {
    const incoming = { tariffUpdates: [update], buyingLines: [{ tariffRef: "ocean:v2" }] };
    expect(keepWaitingTariffUpdates(incoming, stored)).toBe(incoming);
  });

  it("keeps a road rate while the quote has road lines", () => {
    const withRoad = { tariffUpdates: [road] };
    expect(keepWaitingTariffUpdates({ sellingLines: [{ tariffRef: "trucking:t1" }] }, withRoad).tariffUpdates).toEqual([road]);
    expect(keepWaitingTariffUpdates({ sellingLines: [] }, withRoad).tariffUpdates).toBeUndefined();
  });
});

// System-30 mock test run, fault 70: two deliveries from one tariff each have a rate of their own.
describe("a new rate for one pick of a tariff", () => {
  const line = (pickId: string, tariffRef = "collection:v1") => ({ tariffRef, pickId });
  const update = (pickId: string) => ({ oldRef: "collection:v1", kind: "collection", pickId });

  it("waits for its own line only, and stays when a save loses it", () => {
    expect(tariffUpdateGateMessage({ tariffUpdates: [update("a")], buyingLines: [line("a", "collection:v2"), line("b")] })).toBeNull();
    const stored = { tariffUpdates: [update("a"), update("b")] };
    // "a" was approved, "b" was left out by the page.
    expect(keepWaitingTariffUpdates({ buyingLines: [line("a", "collection:v2"), line("b")] }, stored).tariffUpdates).toEqual([update("b")]);
    expect(keepWaitingTariffUpdates({ tariffUpdates: [update("a")], buyingLines: [line("a"), line("b")] }, stored).tariffUpdates).toEqual([update("a"), update("b")]);
  });
});

describe("withoutRoadUpdates", () => {
  it("settles what waits or is missing for road transport, and nothing else", () => {
    const road = { kind: "road" };
    const rail = { kind: "rail" };
    expect(withoutRoadUpdates({ tariffUpdates: [road, rail], tariffMissing: [road, rail] })).toEqual({ tariffUpdates: [rail], tariffMissing: [rail] });
    expect(withoutRoadUpdates({})).toEqual({});
  });
});
