import { describe, expect, it } from "vitest";
import { keepWaitingTariffUpdates, tariffDirectionGateMessage, tariffUpdateGateMessage } from "../../utils/tariffDirection.utils";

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
