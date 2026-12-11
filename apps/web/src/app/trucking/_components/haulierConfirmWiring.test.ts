import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

// TC-0527: ticking "Use this haulier anyway", picking another haulier and coming back kept the tick.
describe("the 0-star confirmation", () => {
  it.each([
    ["NewLtlTripModal.tsx", "haulierId"],
    ["../consignments/_components/PlanTripModal.tsx", "pickedHaulier"],
    ["../consignments/_components/PartnerLegModal.tsx", "haulierId"],
  ])("%s asks again after another haulier was picked", (file, id) => {
    const modal = source(file);
    expect(modal).toContain(`const [confirmPick, setConfirmPick] = useState(${id});`);
    expect(modal).toContain(`if (confirmPick !== ${id}) {\n    setConfirmPick(${id});\n    setConfirmedFor(null);\n  }`);
  });
});
