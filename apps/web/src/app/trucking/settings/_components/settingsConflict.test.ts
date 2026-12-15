import { describe, expect, it } from "vitest";
import { followRecord, type HeldDraft } from "../../_lib/saveConflict";
import { EMPTY_HUB, type SettingsDraft } from "../../_lib/settings";

// Mock test TRC-2538: manager A edits the settings, manager B saves meanwhile, A's page reads the settings again in the
// background. A's save must send the version A started from, so it comes back as a conflict instead of writing B's
// field back to the old value.

const draft: SettingsDraft = {
  serviceLevels: [],
  vehicleTypes: [],
  factors: { kgPerLdm: 1750, kgPerCbm: 250, kgPerPalletPlace: 400 },
  marginFloor: { percent: 8, minAmountCzk: 300 },
  transportOrder: { emailSubject: "Transport order {orderRef}", emailBody: "Dear {haulier}" },
  hub: EMPTY_HUB,
  waitingFreeMinutes: { LTL: 30, FTL: 120 },
  adrSafetyAdviser: { name: "", phone: "", email: "" },
  carrierConditionsText: "",
};

describe("the settings draft across a background refetch (TRC-2538)", () => {
  const v1: HeldDraft<SettingsDraft> = { draft, version: 1 };
  const v2: HeldDraft<SettingsDraft> = { draft: { ...draft, marginFloor: { percent: 8, minAmountCzk: 450 } }, version: 2 };

  it("keeps an edited draft on the version it was started from", () => {
    const edited = { draft: { ...draft, factors: { ...draft.factors, kgPerLdm: 1800 } }, version: 1 };
    expect(followRecord(edited, v1, v2)).toEqual(edited);
  });

  it("follows the newer settings while nothing is edited", () => {
    expect(followRecord(v1, v1, v2)).toEqual(v2);
  });
});
