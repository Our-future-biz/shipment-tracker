import { describe, expect, it } from "vitest";
import { discardedHeader, tariffHeaderChanges, type TariffHeaderDraft } from "./tariffHeader";

const base: TariffHeaderDraft = { name: "Standard", discountPercent: 5, zoneBy: "DESTINATION" };

describe("tariffHeaderChanges (TRC-1713)", () => {
  it("sends only the name when only the name was changed", () => {
    expect(tariffHeaderChanges({ ...base, name: " Standard 2027 " }, base, true)).toEqual({ name: "Standard 2027" });
  });

  it("sends nothing when nothing was changed, so another manager's newer fields stay", () => {
    expect(tariffHeaderChanges({ ...base }, base, true)).toEqual({});
  });

  it("sends the discount only on a discount tariff and only when it was changed", () => {
    expect(tariffHeaderChanges({ ...base, discountPercent: 7 }, base, true)).toEqual({ discountPercent: 7 });
    expect(tariffHeaderChanges({ ...base, discountPercent: 7 }, base, false)).toEqual({});
    expect(tariffHeaderChanges({ ...base, discountPercent: null }, base, true)).toEqual({});
  });
});

describe("Discard of the tariff header", () => {
  it("takes the tariff as read now as the base too: a later save never writes back what another manager changed", () => {
    // Read at "Standard"/DESTINATION; another manager moved the zone to ORIGIN; Discard here; a name typed; saved.
    const now: TariffHeaderDraft = { ...base, zoneBy: "ORIGIN" };
    const { draft, base: after } = discardedHeader(now);
    expect(draft).toEqual(now);
    expect(after).toEqual(now);
    expect(tariffHeaderChanges({ ...draft, name: "Standard 2027" }, after, true)).toEqual({ name: "Standard 2027" });
  });
});
