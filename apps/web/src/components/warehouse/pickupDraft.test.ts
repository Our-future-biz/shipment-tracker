import { describe, expect, it } from "vitest";
import { draftAfterSave, draftConflict, rowsText, sameRows } from "./pickupDraft";

const row = (haulier: string, licensePlate = "", driver = "") => ({ haulier, licensePlate, driver });

describe("the pick-up rows being typed (SHP-2543)", () => {
  it("conflict with rows a colleague saved since the edit began, not with the ones it began over", () => {
    const draft = { base: [row("")], rows: [row("TEST B")] };
    expect(draftConflict(draft, [row("TEST A")])).toBe(true);
    expect(draftConflict(draft, [])).toBe(false);
    // The colleague saved the very same: nothing to choose.
    expect(draftConflict(draft, [row("TEST B ")])).toBe(false);
    expect(draftConflict(null, [row("TEST A")])).toBe(false);
  });

  it("are the same whatever empty rows stand among them", () => {
    expect(sameRows([row("A", "1AB 2345"), row("")], [row("A", "1AB 2345")])).toBe(true);
    expect(sameRows([row("A")], [row("", "A")])).toBe(false);
  });

  it("keep what was typed while the save was on its way, over the rows saved", () => {
    const sent = [row("A")];
    expect(draftAfterSave({ base: [], rows: sent }, sent)).toBeNull();
    expect(draftAfterSave({ base: [], rows: [row("AB")] }, sent)).toEqual({ base: sent, rows: [row("AB")] });
  });

  it("read as one line each", () => {
    expect(rowsText([row("Trans CZ", "3AB 1234"), row("")])).toBe("Trans CZ · 3AB 1234");
    expect(rowsText([row("")])).toBe("(no rows)");
  });
});
