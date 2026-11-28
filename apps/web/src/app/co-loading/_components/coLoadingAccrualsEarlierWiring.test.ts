import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// What the month-end list wires up for the boxes of earlier months still open (Review money M3, the owner's "yes"), read
// from its source: what the words' own tests (_lib/accruals) can't show.
const modal = readFileSync(join(__dirname, "AccrualsModal.tsx"), "utf8");

describe("the boxes of earlier months on the month-end accrual list (Review money M3)", () => {
  it("groups the month's own boxes as before, and the earlier months' in a group of their own after them", () => {
    expect(modal).toMatch(/const rows = ownRows\(accruals\)\.filter\(\(r\) => r\.group === group\)/);
    expect(modal).toMatch(/\{earlier\.length > 0 && <AccrualGroupTable group="earlier" rows=\{earlier\} \/>\}/);
    expect(modal).toMatch(/group === "earlier" \? EARLIER_LABEL : ACCRUAL_GROUP_LABEL\[group\]/);
    // Each says the month it is from and how it stands.
    expect(modal).toMatch(/\{r\.fromMonth && <div[^>]*>\{fromMonthWords\(r\)\}<\/div>\}/);
  });

  it("says the month's figures and the earlier months' apart with their sum, and what it could not look at", () => {
    expect(modal).toMatch(/toAccrueHeadline\(accruals\)/);
    expect(modal).toMatch(/earlierNotes\(accruals\)\.map/);
    // The running month's words stay.
    expect(modal).toContain("The month is not over: boxes whose day is still to come in it are not on the list yet.");
  });

  it("explains that a box stays until it is invoiced in full or ticked, and that the list is worked out as things stand today", () => {
    const text = modal.replace(/\s+/g, " ").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
    expect(text).toContain("A box stays on every later month's list until it is invoiced in full or its open costs are ticked \"All invoices are in\", so a month's accruals can be reversed and booked again whole.");
    expect(text).toContain("The list is worked out as things stand today, not as they stood at that month's end, and looks back 24 months.");
  });
});
