import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Branch } from "@/hooks/useOrgUnits";
import { branchValues, countryValues, departmentValues, fillForm } from "./openingValues";

const BRNO: Branch = { id: "a", name: "Brno", country: "Czechia", countryCode: "CZ", locationId: 7, city: "Brno" };
const OLD: Branch = { id: "b", name: "Hamburg", country: "Germany", countryCode: null, locationId: null, city: null };

/** A form that, as antd's, keeps what it holds until it is reset, and merges what it is given. */
function keptForm<V extends object>() {
  let store: Partial<V> = {};
  return { resetFields: () => void (store = {}), setFieldsValue: (values: V) => void (store = { ...store, ...values }), held: () => store };
}

describe("what the dialogs open with", () => {
  it("is the unit clicked, whatever was opened before, and nothing for Add", () => {
    const form = keptForm<ReturnType<typeof branchValues>>();
    const open = (target: Branch | "new") => {
      fillForm(form, branchValues(target));
      return form.held();
    };
    const brno = { name: "Brno", countryCode: "CZ", locationId: 7 };
    expect(open(BRNO)).toEqual(brno);
    expect(open(OLD)).toEqual({ name: "Hamburg" });
    expect(open("new")).toEqual({});
    expect(open(BRNO)).toEqual(brno);
  });

  it("is a department's name and a country's code", () => {
    expect([departmentValues({ id: "d", name: "Sales" }), departmentValues("new")]).toEqual([{ name: "Sales" }, {}]);
    expect([countryValues({ id: "k", code: "CZ", name: "Czechia" }), countryValues("new")]).toEqual([{ code: "CZ" }, {}]);
  });

  it.each(["DepartmentsManager", "BranchesManager", "CountriesManager"])("%s fills its form by it", (card) => {
    const source = readFileSync(join(__dirname, "../_components", `${card}.tsx`), "utf8");
    expect(source).toContain("fillForm(form, ");
    expect(source).not.toMatch(/initialValues|preserve=/);
  });
});
