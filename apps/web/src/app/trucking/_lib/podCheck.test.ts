import { describe, expect, it } from "vitest";
import { haulierWordText, hubNotedDamage, podCheckDraft, podCheckProblem, podCheckText, podCheckToSend } from "./podCheck";

// Our team's check of a POD (Owl Council 3, R9 · C2).

describe("the POD check form", () => {
  it("starts from the haulier's word, still asking what the remarks are about", () => {
    expect(podCheckDraft()).toEqual({ condition: null, remarkKind: null, remarks: "" });
    expect(podCheckDraft({ haulierCondition: "CLEAN", haulierRemarks: "" })).toEqual({ condition: "CLEAN", remarkKind: null, remarks: "" });
    expect(podCheckDraft({ haulierCondition: "REMARKS", haulierRemarks: "1 carton dented" })).toEqual({ condition: "REMARKS", remarkKind: null, remarks: "1 carton dented" });
  });

  it("says what is still missing, and refuses a clean POD on damage our warehouse noted", () => {
    expect(podCheckProblem({ condition: null, remarkKind: null, remarks: "" })).toMatch(/clean, or with remarks/);
    expect(podCheckProblem({ condition: "CLEAN", remarkKind: null, remarks: "" })).toBeNull();
    expect(podCheckProblem({ condition: "CLEAN", remarkKind: null, remarks: "" }, true)).toMatch(/Our warehouse noted/);
    expect(podCheckProblem({ condition: "REMARKS", remarkKind: null, remarks: "Wet pallets" })).toMatch(/what the remarks are about/);
    expect(podCheckProblem({ condition: "REMARKS", remarkKind: "DAMAGE", remarks: "ab" })).toMatch(/at least 3/);
    expect(podCheckProblem({ condition: "REMARKS", remarkKind: "DAMAGE", remarks: "Wet pallets" }, true)).toBeNull();
  });

  it("sends a clean check bare, and remarks trimmed with their kind", () => {
    expect(podCheckToSend({ condition: "CLEAN", remarkKind: "DAMAGE", remarks: "left over" })).toEqual({ condition: "CLEAN" });
    expect(podCheckToSend({ condition: "REMARKS", remarkKind: "SHORTAGE", remarks: " 1 pallet short " })).toEqual({ condition: "REMARKS", remarkKind: "SHORTAGE", remarks: "1 pallet short" });
  });
});

describe("the words on a POD", () => {
  it("say how it was checked, and by whom", () => {
    expect(podCheckText({ at: "2026-10-15T12:00:00Z", by: "Jana", condition: "CLEAN", remarks: "" })).toMatch(/^POD checked: clean, no remarks — Jana, /);
    expect(podCheckText({ at: "2026-10-15T12:00:00Z", by: "Jana", condition: "REMARKS", remarks: "Torn wrap" })).toMatch(/^POD checked with remarks: Torn wrap — Jana/);
    expect(podCheckText({ at: "2026-10-15T12:00:00Z", by: "Before the POD check", condition: null, remarks: "" })).toMatch(/counted as checked/);
  });

  it("give the haulier's own word only for its upload", () => {
    expect(haulierWordText({ source: "HAULIER", haulierCondition: "CLEAN", haulierRemarks: "" })).toBe("The haulier says: clean, no remarks on the CMR / delivery note.");
    expect(haulierWordText({ source: "HAULIER", haulierCondition: "REMARKS", haulierRemarks: "Box dented" })).toBe("The haulier says: with remarks — Box dented");
    expect(haulierWordText({ source: "USER", haulierCondition: null, haulierRemarks: "" })).toBeNull();
    expect(haulierWordText(undefined)).toBeNull();
  });

  it("know damage or missing pieces our warehouse still has open", () => {
    expect(hubNotedDamage([{ kind: "Damaged", status: "open" }])).toBe(true);
    expect(hubNotedDamage([{ kind: "Short", status: "resolved" }, { kind: "Over", status: "open" }])).toBe(false);
  });
});
