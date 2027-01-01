import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decimalInputText } from "@/lib/money";
import { afterSeaDays, amountRead, containersProblem, inlandWeightProblem, notOneNumber, planningPctProblem, transitProblem, waitingFromProblem } from "./figures";

describe("Co-Loading figures", () => {
  it("takes 1 to 20 containers, and says so for none, 0, 21 or a fraction - never turning them into a limit", () => {
    expect(containersProblem(1)).toBeNull();
    expect(containersProblem(20)).toBeNull();
    for (const n of [null, 0, 21, 2.5]) expect(containersProblem(n)).toBe("Give the number of containers, from 1 to 20.");
  });

  it("takes a whole planning share from 50 to 100, and says so for 49, 100.5 or 85.5", () => {
    expect(planningPctProblem(85)).toBeNull();
    expect(planningPctProblem(null)).toBeNull();
    for (const n of [49, 100.5, 85.5]) expect(planningPctProblem(n)).toBe("The planning share must be a whole number from 50 to 100 percent.");
  });

  it("takes no inland weight, or a whole one from 1,000 to 50,000 kg", () => {
    expect(inlandWeightProblem(null)).toBeNull();
    expect(inlandWeightProblem(24000)).toBeNull();
    expect(inlandWeightProblem(999)).toBe("The inland weight must be a whole number of kg from 1,000 to 50,000, or left empty for none.");
    expect(inlandWeightProblem(50001)).not.toBeNull();
  });

  it("takes days at sea up to 120 and days to the hub up to 60", () => {
    expect(transitProblem(30, 5)).toBeNull();
    expect(transitProblem(null, null)).toBeNull();
    expect(transitProblem(121, null)).toBe("Days at sea must be a whole number from 0 to 120.");
    expect(transitProblem(30, 61)).toBe("Days to the hub must be a whole number from 0 to 60.");
    expect(transitProblem(-1, null)).not.toBeNull();
  });

  it("clears the days to the hub with the days at sea, and keeps them while there are days at sea", () => {
    expect(afterSeaDays(null, 5)).toEqual({ sea: null, hub: null });
    expect(afterSeaDays(28, 5)).toEqual({ sea: 28, hub: 5 });
  });

  it("Transit days keeps the hub days typed while the days at sea are retyped, and empties them only on the way", () => {
    const modal = readFileSync(new URL("../_components/TransitDaysSection.tsx", import.meta.url), "utf8");
    // The field, the check and the save read the figure through afterSeaDays; nothing overwrites the one kept aside.
    expect(modal).toMatch(/const \{ hub \} = afterSeaDays\(sea, hubTyped\);/);
    expect(modal.match(/setHubTyped\b/g)).toHaveLength(2);
    expect(modal).toMatch(/aria-label="Days at sea"[^>]*onChange=\{setSea\}/);
    expect(modal).toMatch(/hubDays: hub, expected: /);
  });
});

describe("a text that is no one number is said, never saved as a part of it", () => {
  it("tells it from a number typed the Czech or the English way, and from an emptied field", () => {
    for (const text of ["2 x 450", "450,-", "1.250.000", "18-20", "80-85", "24000-26000", "abc"]) expect(notOneNumber(text), text).toBe(`"${text}" is not one number`);
    for (const text of ["", "  ", "85", "2 592,45", "2,592.45", "-3", "1,234,567", "12,5"]) expect(notOneNumber(text), text).toBeNull();
    expect(notOneNumber("x".repeat(80))).toBe(`"${"x".repeat(30)}…" is not one number`);
  });

  it("says what an amount's field holds instead", () => {
    expect(amountRead("Ocean Freight", "2 x 450", 2, "USD")).toMatch(/^Ocean Freight: "2 x 450" is not one number\. The field holds 2(\.00)? USD: /);
    expect(amountRead("Ocean Freight", "450,-", null, "USD")).toMatch(/The field stays empty/);
  });

  it("Transit days and the planning share keep the text typed until a number is read", () => {
    const of = (file: string) => readFileSync(new URL(`../_components/${file}`, import.meta.url), "utf8");
    expect(of("TransitDaysSection.tsx").match(/onInput=\{\(text\) => setTyped/g)).toHaveLength(2);
    expect(of("CoLoadingSettingsModal.tsx")).toMatch(/onChange=\{setPct\}\s+onInput=\{setPctTyped\}/);
  });
});

describe("the day the waiting lists count from", () => {
  it("is none, or a day from 2000 to today; a half-typed one is no empty field", () => {
    const today = "2026-12-29";
    for (const day of ["", "2000-01-01", today]) expect(waitingFromProblem(day, today), day).toBeNull();
    expect(waitingFromProblem("0026-12-28", today)).toBe("Check the year: the waiting lists can count from 01.01.2000 at the earliest.");
    expect(waitingFromProblem("2026-12-30", today)).toBe("The day the waiting lists count from can't be in the future: no shipment would wait.");
    expect(waitingFromProblem("", today, true)).toMatch(/^The day is not complete\./);
  });
});

describe("an amount that reads two ways says how it was read", () => {
  // The field's own reading of the text, as Box costs and Money settings take it.
  const read = (text: string, max = 99999999.99) => amountRead("Ocean Freight", text, typed(text, 0, max), "USD");

  it("one separator before exactly three digits: read as thousands, or as decimals", () => {
    expect(read("12,500")).toBe("Ocean Freight read as 12,500 USD. If you meant 12.5 USD, type 12.5");
    expect(read("2.100")).toBe("Ocean Freight read as 2.1 USD. If you meant 2,100 USD, type 2100");
    // Over the field's maximum as thousands, so the field reads the decimal.
    expect(read("125,500", 99999.99)).toBe("Ocean Freight read as 125.5 USD. If you meant 125,500 USD, type 125500");
  });

  it("says the figure with the two decimals it is saved with, rounded by the field yet or not", () => {
    const said = "Ocean Freight read as 1.23 USD. If you meant 1,234 USD, type 1234";
    expect(amountRead("Ocean Freight", "1.234", 1.234, "USD")).toBe(said);
    expect(amountRead("Ocean Freight", "1.234", 1.23, "USD")).toBe(said);
  });

  it("says an agent's weight, volume and colli with the decimals each keeps, and in its own unit", () => {
    expect(amountRead("Weight", "1.250", 1.25, "kg", 1)).toBe("Weight read as 1.3 kg. If you meant 1,250 kg, type 1250");
    expect(amountRead("Weight", "1.250", 1.3, "kg", 1)).toBe("Weight read as 1.3 kg. If you meant 1,250 kg, type 1250");
    expect(amountRead("Weight", "1,250", 1250, "kg", 1)).toBe("Weight read as 1,250 kg. If you meant 1.3 kg, type 1.3");
    expect(amountRead("Volume", "2.125", 2.125, "cbm", 3)).toBe("Volume read as 2.125 cbm. If you meant 2,125 cbm, type 2125");
    // Three decimals typed back would read as thousands again.
    expect(amountRead("Volume", "2,125", 2125, "cbm", 3)).toBe("Volume read as 2,125 cbm. If you meant 2.125 cbm, type 2.1250");
    // Colli are whole: "1,250" reads one way.
    expect(amountRead("Colli", "1,250", 1250, "", 0)).toBeNull();
    expect(amountRead("Colli", "1.250", 1, "", 0)).toBe("Colli read as 1. If you meant 1,250, type 1250");
    expect(amountRead("Colli", "2 x 40", 2, "", 0)).toMatch(/^Colli: "2 x 40" is not one number\. The field holds 2: type it as one number, like 1250$/);
  });

  it("says nothing of a figure that reads one way, or an emptied field", () => {
    for (const text of ["2100", "2 100,50", "2100,50", "12,5", "2,100.00", "0,125", "1,234,567"]) expect(read(text), text).toBeNull();
    expect(amountRead("Ocean Freight", "", null, "USD")).toBeNull();
  });
});

// What a Co-Loading number field (components/DecimalInput, each with its own range) reads in what is typed, as antd
// takes its parser's text: a decimal comma is a decimal, never antd's own reading of it as thousands (review of
// system-25, which counted the fields in the screens' source instead of reading a figure).
const typed = (text: string, min?: number, max?: number) => Number(decimalInputText(text, min, max));

describe("a decimal comma typed in a Co-Loading figure", () => {
  it("is a decimal in the money fields: \"2100,50\" is 2100.5 and \"85,5\" is 85.5, not 210050 and 855", () => {
    // A box cost, the minimum earning per W/M, What if's rate.
    expect(typed("2100,50", 0, 99999999.99)).toBe(2100.5);
    expect(typed("85,5", 0, 99999.99)).toBe(85.5);
    expect(typed("12,5", 0, 1000000)).toBe(12.5);
  });

  it("makes no whole number in the whole-number fields, so \"1,5\" is refused, never saved as 15 (COL-0265)", () => {
    // The number of containers and the transit days have no range on the field: the dialog's rule judges what it read.
    expect(typed("1,5")).toBe(1.5);
    expect(containersProblem(typed("1,5"))).toBe("Give the number of containers, from 1 to 20.");
    expect(transitProblem(typed("1,5"), null)).toBe("Days at sea must be a whole number from 0 to 120.");
    expect(transitProblem(18, typed("2,5"))).toBe("Days to the hub must be a whole number from 0 to 60.");
    expect(containersProblem(typed("3"))).toBeNull();
    expect(transitProblem(typed("18"), typed("3"))).toBeNull();
  });
});
