import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { aresFill } from "./aresFill";

const found: interfaces.AresResult = {
  ico: "27082440", dic: "CZ27082440", companyName: "Alza.cz a.s.", legalForm: "121", registeredAddress: "", city: "Praha 7", country: "CZ", registrationDate: "", nace: "",
  street: "Jankovcova 1522/53", postalCity: "Praha 7", postalCode: "170 00", vatPayer: true, registerEntry: "B 8573", registerUnavailable: false, dissolvedOn: "",
};
const before = { vatPayer: true, registerEntry: "C 1", sameCompany: true };

describe("aresFill", () => {
  it("replaces the register entry, also by none when the company has none", () => {
    expect(aresFill(found, before)).toMatchObject({ warn: false, values: { registerEntry: "B 8573", city: "Praha 7", vatPayer: true } });
    const none = aresFill({ ...found, registerEntry: "" }, before);
    expect(none).toMatchObject({ warn: false, values: { registerEntry: "" } });
    expect(none.message).toContain("no commercial register entry");
  });

  it("keeps the same company's entry when the register did not answer, never another company's", () => {
    const down = { ...found, registerEntry: "", registerUnavailable: true };
    const kept = aresFill(down, before);
    expect(kept).toMatchObject({ warn: true, values: { registerEntry: "C 1" } });
    expect(kept.message).toContain("did not answer: the entry was left as it was");
    expect(kept.message).not.toContain("no commercial register entry");
    expect(aresFill(down, { ...before, sameCompany: false }).values.registerEntry).toBe("");
  });

  it("warns of a company that ceased to exist, one in liquidation, and VAT payer switched off", () => {
    expect(aresFill({ ...found, dissolvedOn: "2020-01-31" }, before).message).toContain("ceased to exist on");
    expect(aresFill({ ...found, companyName: "TIKA stavby s.r.o. v likvidaci" }, before)).toMatchObject({ warn: true });
    expect(aresFill({ ...found, vatPayer: false, dic: "" }, before).message).toContain("VAT payer was switched off");
    expect(aresFill({ ...found, vatPayer: false, dic: "" }, { ...before, vatPayer: false }).warn).toBe(false);
  });
});
