import { describe, expect, it } from "vitest";
import { namesOf } from "@/lib/personNames";
import { isOfManagers, managersFilterWords } from "./managersFilter";

const mj = (over = {}) => ({ freightMode: "Sea Freight", houseFreightMode: "", tradeDirection: "Import", houseTradeDirection: "", personInCharge: "Jan@firma.cz — Jan", ...over });
const asked = (over = {}) => ({ mode: "", direction: "", handledBy: "", ...over });

describe("the list as Shipments → Managers narrows it", () => {
  it("goes by its own mode and direction, else its shipments' ones", () => {
    expect(isOfManagers(mj(), asked())).toBe(true);
    expect(isOfManagers(mj(), asked({ mode: "sea", direction: "import" }))).toBe(true);
    expect(isOfManagers(mj(), asked({ mode: "air" }))).toBe(false);
    expect(isOfManagers(mj({ freightMode: "", houseFreightMode: "Air Freight", tradeDirection: "", houseTradeDirection: "Export" }), asked({ mode: "air", direction: "export" }))).toBe(true);
    // A Domestic one is a road job, as on the cockpit.
    expect(isOfManagers(mj({ tradeDirection: "Domestic" }), asked({ mode: "road" }))).toBe(true);
  });

  it("knows a person by the e-mail, and nobody", () => {
    expect(isOfManagers(mj(), asked({ handledBy: "jan@firma.cz" }))).toBe(true);
    expect(isOfManagers(mj(), asked({ handledBy: "nobody" }))).toBe(false);
    expect(isOfManagers(mj({ personInCharge: " " }), asked({ handledBy: "nobody" }))).toBe(true);
  });

  it("says those that are on", () => {
    const names = namesOf([{ email: "jan@firma.cz", displayName: "Jan Novák" }]);
    expect(managersFilterWords({ mode: "sea", direction: "import", handledBy: "jan@firma.cz" }, names).map((f) => f.label)).toEqual(["Sea", "Import", "Handled By: Jan Novák"]);
    expect(managersFilterWords(asked({ handledBy: "nobody" }), names)).toEqual([{ key: "handledBy", label: "Handled By: nobody" }]);
    expect(managersFilterWords(asked(), names)).toEqual([]);
  });
});
