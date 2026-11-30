import { describe, expect, it } from "vitest";
import { haulierPodWord, haulierWordText, hubNotedDamage, podCheckDraft, podCheckProblem, podCheckText, podCheckToSend, podReasonAsked } from "./podCheck";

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

// Test Council S6-Q1 (b), S6-Q2 (b), S6-04.
describe("the few words why", () => {
  it("are asked when the check says Clean over the haulier's remarks, and when there is no POD file", () => {
    expect(podReasonAsked({ condition: "CLEAN" }, { haulierCondition: "REMARKS" })?.label).toBe("The haulier says the POD has remarks. Why is it clean?");
    expect(podReasonAsked({ condition: "REMARKS" }, { haulierCondition: "REMARKS" })).toBeNull();
    expect(podReasonAsked({ condition: "CLEAN" }, { haulierCondition: "CLEAN" })).toBeNull();
    expect(podReasonAsked({ condition: null }, { noFile: true })?.label).toBe("Why is there no POD file?");
  });

  it("hold the check until given, and go out with it and the file it was made on", () => {
    const draft = { condition: "CLEAN" as const, remarkKind: null, remarks: "" };
    expect(podCheckProblem(draft, false, true)).toMatch(/Say why in a few words/);
    expect(podCheckProblem({ ...draft, reason: "The receiver signed clean" }, false, true)).toBeNull();
    expect(podCheckToSend({ ...draft, reason: " The receiver signed clean " }, { reasonAsked: true, documentId: "d1" })).toEqual({ condition: "CLEAN", reason: "The receiver signed clean", documentId: "d1" });
    // A reason left in the box is not sent when none is asked.
    expect(podCheckToSend({ ...draft, reason: "left over" })).toEqual({ condition: "CLEAN" });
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

// T5b: stamping POD received over the haulier's "with remarks" asks why, as the server does.
describe("the POD received stamp over a haulier's POD", () => {
  const doc = (source: string, haulierCondition: "CLEAN" | "REMARKS" | null) => ({ source, haulierCondition, haulierRemarks: "1 carton dented" });

  it("takes the haulier's word only from a POD the haulier uploaded", () => {
    expect(haulierPodWord(doc("HAULIER", "REMARKS"))).toEqual({ haulierCondition: "REMARKS", haulierRemarks: "1 carton dented" });
    expect(haulierPodWord(doc("USER", "REMARKS"))).toBeNull();
    expect(haulierPodWord(undefined)).toBeNull();
  });

  it("starts from it and asks why when the stamp says Clean", () => {
    const word = haulierPodWord(doc("HAULIER", "REMARKS"));
    expect(podCheckDraft(word).condition).toBe("REMARKS");
    expect(podReasonAsked({ condition: "CLEAN" }, { haulierCondition: word?.haulierCondition })?.label).toBe("The haulier says the POD has remarks. Why is it clean?");
    expect(podReasonAsked({ condition: "CLEAN" }, { haulierCondition: haulierPodWord(doc("USER", "REMARKS"))?.haulierCondition })).toBeNull();
  });
});
