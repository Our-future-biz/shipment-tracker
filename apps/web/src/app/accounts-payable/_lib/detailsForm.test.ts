import { describe, expect, it } from "vitest";
import { badAmounts, changedSince, detailWarnings, detailsChanges, detailsOf, rebased, type DetailsValues } from "./detailsForm";

const base: DetailsValues = { issueDate: "2026-12-01", dueDate: "2026-12-15", totalNet: "10,000.00", vatAmount: "2,100.00", totalGross: "12,100.00", currency: "CZK", kind: "invoice" };

describe("the details form", () => {
  it("starts from the invoice, a due day from the supplier's terms left empty", () => {
    const i = { issueDate: "2026-12-01", due: "2026-12-15", dueSource: "invoice" as const, totalNet: "10000.00", vatAmount: "2100.00", totalGross: "12100.00", currency: "CZK", kind: "invoice" as const };
    expect(detailsOf(i)).toEqual(base);
    expect(detailsOf({ ...i, dueSource: "terms", totalNet: null })).toMatchObject({ dueDate: "", totalNet: "" });
  });

  it("sends only what changed, the same figure written otherwise being no change", () => {
    expect(detailsChanges(base, base)).toEqual({});
    expect(detailsChanges({ ...base, totalGross: "12100" }, base)).toEqual({});
    expect(detailsChanges({ ...base, totalGross: "13 000,50", dueDate: "" }, base)).toEqual({ totalGross: "13000.5", dueDate: "" });
    expect(detailsChanges({ ...base, vatAmount: " " }, base)).toEqual({ vatAmount: "" });
    // The minus the app prints, copied into the box.
    expect(detailsChanges({ ...base, totalNet: "−100" }, base)).toEqual({ totalNet: "-100" });
  });

  it("names a text that is no amount instead of reading another figure out of it", () => {
    for (const text of ["abc", "1e5", "2 x 6050"]) expect(badAmounts({ ...base, totalGross: text })).toEqual(["totalGross"]);
    expect(badAmounts({ ...base, totalNet: "", vatAmount: "−100" })).toEqual([]);
  });

  it("keeps what was typed and takes over what someone else changed meanwhile", () => {
    const now = { ...base, totalGross: "13,000.00", dueDate: "2026-12-20" };
    expect(changedSince(base, now)).toEqual(["due date", "total with VAT"]);
    expect(changedSince(base, { ...base, totalGross: "12100" })).toEqual([]);
    const mine = { ...base, dueDate: "2026-12-31" };
    const after = rebased(mine, base, now);
    expect(after).toEqual({ ...now, dueDate: "2026-12-31" });
    // Saved after that, only the own change goes: the other's total stays.
    expect(detailsChanges(after, now)).toEqual({ dueDate: "2026-12-31" });
  });

  it("warns of a day or a total that looks like a slip", () => {
    expect(detailWarnings(base, "2026-12-23")).toEqual([]);
    expect(detailWarnings({ ...base, totalGross: "12,100.40" }, "2026-12-23")).toEqual([]);
    expect(detailWarnings({ ...base, issueDate: "2027-01-10", dueDate: "2027-01-05" }, "2026-12-23")).toEqual([
      "The issue date 10.01.2027 is after today: check the year",
      "The due date 05.01.2027 is before the issue date 10.01.2027",
    ]);
    expect(detailWarnings({ ...base, totalGross: "13000" }, "2026-12-23")).toEqual(["The total without VAT and the VAT come to 12,100 CZK, not to the total with VAT 13,000 CZK"]);
    expect(detailWarnings({ ...base, vatAmount: "", totalGross: "13000" }, "2026-12-23")).toEqual([]);
  });
});
