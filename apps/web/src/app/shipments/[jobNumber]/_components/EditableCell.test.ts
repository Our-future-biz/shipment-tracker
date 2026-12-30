import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getCellConditionalStyle } from "@/lib/columnConfig";

vi.mock("@/lib/api", () => ({ api: {} }));

import { ApprovedByLockedContext, CreditCheckLockedContext, EditableCell, customerContactHref, dayBlocked, fillOnly, limitHint, listKey } from "./EditableCell";

describe("customerContactHref", () => {
  it("picks the contact out by its id when the shipment keeps one", () => {
    expect(customerContactHref("k1", "Petr", "c1")).toBe("/customers/k1?tab=contacts&contactId=c1");
  });

  it("picks it out by name for a value stored without an id", () => {
    expect(customerContactHref("k1", " Petr Masák ", null)).toBe("/customers/k1?tab=contacts&contact=Petr%20Mas%C3%A1k");
    expect(customerContactHref("k1", "Petr")).toBe("/customers/k1?tab=contacts&contact=Petr");
  });
});

// Mock test council n34: the screens offer no day the server refuses.
describe("dayBlocked", () => {
  it("blocks a day after today in the B/L dates that say when something happened, and nothing elsewhere", () => {
    for (const field of ["originalsReceivedDate", "telexReleaseReceivedDate", "deliveryOrderDate"]) {
      expect(dayBlocked(field, "2026-11-20", "2026-11-19")).toBe(true);
      expect(dayBlocked(field, "2026-11-19", "2026-11-19")).toBe(false);
      expect(dayBlocked(field, "2026-11-01", "2026-11-19")).toBe(false);
    }
    expect(dayBlocked("estimatedArrival", "2026-12-24", "2026-11-19")).toBe(false);
  });

  it("takes an actual departure or arrival up to tomorrow, and a later day only when it is stored already", () => {
    for (const field of ["actualDeparture", "actualArrival"]) {
      expect(dayBlocked(field, "2027-01-01", "2026-12-31")).toBe(false);
      expect(dayBlocked(field, "2027-01-02", "2026-12-31")).toBe(true);
      expect(dayBlocked(field, "2027-01-02", "2026-12-31", "2027-01-02")).toBe(false);
    }
  });
});

// Test run of system-29, #31: a required field left blank is red on the job page too, as in the list.
describe("the fill of a blank value", () => {
  const blank = (key: string) => fillOnly(getCellConditionalStyle(key, "", {}) ?? undefined);

  it("is red where the column's rule asks for a value, and nothing on the other fields", () => {
    for (const key of ["commercialInvoice", "commercialInvoiceValue", "hsCode", "cargoDescription", "vgm", "ams", "isf"]) {
      expect(blank(key)).toEqual({ backgroundColor: "rgba(244, 63, 94, 0.12)" });
    }
    for (const key of ["vessel", "estimatedArrival", "houseBolType", "claim", "insurance", "creditCheck", "bolDraft", "status"]) {
      expect(blank(key)).toBeUndefined();
    }
  });

  it("never takes the text's colour: a row in red text keeps its blank fields grey", () => {
    expect(fillOnly({ color: "#b91c1c" })).toBeUndefined();
    expect(fillOnly({ color: "#b91c1c", fontWeight: 700, backgroundColor: "red" })).toEqual({ backgroundColor: "red" });
    expect(fillOnly(undefined)).toBeUndefined();
  });
});

// A Vessel typed and its field not left was lost on a reload and on the browser's Back, unsaid.
describe("what is typed in a field of the job page when the page is left without leaving the field", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("is kept in every kind of typed field: text, address, date, date with a time, party, contact, postcode", () => {
    for (const [file, times] of [["EditableCell.tsx", 2], ["DateTimeEditor.tsx", 1], ["CustomerLinkField.tsx", 1], ["PartyContactField.tsx", 1], ["StopPlaceRow.tsx", 1]] as const) {
      expect(read(file).match(/<KeepTyped\b/g), file).toHaveLength(times);
    }
    expect(read("EditableCell.tsx").match(/\{keepText\}/g)).toHaveLength(2);
  });

  it("costs a closed cell nothing: a list has thousands", () => {
    expect(read("EditableCell.tsx")).not.toMatch(/useKeepTyped\(/);
  });
});

describe("a field closed to the user says why", () => {
  type Cell = Parameters<typeof EditableCell>[0];
  const cell = (props: Partial<Cell> & { fieldKey: string }) => createElement(EditableCell, { onCommit: () => {}, ...props });
  const shown = (props: Partial<Cell> & { fieldKey: string }) => renderToStaticMarkup(cell(props));

  it("on an approved credit check, on the card and in the list (SHP-0530)", () => {
    for (const dateTimeBoxes of [true, false]) {
      const credit = renderToStaticMarkup(createElement(CreditCheckLockedContext.Provider, { value: true }, cell({ fieldKey: "creditCheck", value: "Green", dateTimeBoxes })));
      expect(credit).toContain("The credit check is approved: only a manager can change it");
      const approved = renderToStaticMarkup(createElement(ApprovedByLockedContext.Provider, { value: true }, cell({ fieldKey: "approvedBy", dateTimeBoxes })));
      expect(approved).toContain("The credit check is approved: only a manager can change or delete this");
    }
  });

  it("on the contact of a job with no linked customer, unless a name is stored to clear (SHP-0543)", () => {
    const none = shown({ fieldKey: "customerPic", customerId: null, value: "" });
    expect(none).toContain("Link the customer first");
    expect(none).not.toContain("cursor-pointer");
    expect(shown({ fieldKey: "customerPic", customerId: "k1", value: "" })).toContain("Double-click to edit");
    expect(shown({ fieldKey: "customerPic", customerId: null, value: "Petr" })).toContain("cursor-pointer");
  });

  it("shows a place's flag on the card, not in the list (SHP-0573)", () => {
    expect(shown({ fieldKey: "pol", value: "Shanghai (CNSHA)" })).toContain("🇨🇳");
    expect(shown({ fieldKey: "pol", value: "Shanghai (CNSHA)", dateTimeBoxes: false })).not.toContain("🇨🇳");
    expect(shown({ fieldKey: "cargoOrigin", value: "China (CN)" })).toContain("🇨🇳");
  });
});

// SHP-0563: the 51st character of a phone was dropped without a word.
describe("limitHint", () => {
  it("says the longest text once it is reached, and nothing before or without a limit", () => {
    expect(limitHint("x".repeat(49), 50)).toBe("");
    expect(limitHint("x".repeat(50), 50)).toBe("At most 50 characters");
    expect(limitHint("x".repeat(5000), undefined)).toBe("");
  });
});

describe("listKey", () => {
  const list = { chose: false, search: "", wrote: false, clearable: true };
  it("leaves an open list by Tab as it was, until something was looked for or moved to (MJ31-0929)", () => {
    expect(listKey("Tab", list)).toBe("leave");
    expect(listKey("Tab", { ...list, chose: true })).toBeNull();
    expect(listKey("Enter", list)).toBeNull();
  });

  it("empties a field that may be empty by Backspace or Delete, once there is no text in the box (MJ31-3816)", () => {
    for (const key of ["Backspace", "Delete"]) {
      expect(listKey(key, list)).toBe("clear");
      expect(listKey(key, { ...list, search: "Ham" })).toBeNull();
      expect(listKey(key, { ...list, clearable: false })).toBeNull();
    }
  });

  it("does not empty the field by one Backspace too many on a search taken back", () => {
    expect(listKey("Backspace", { ...list, wrote: true })).toBeNull();
    expect(listKey("Delete", { ...list, wrote: true })).toBe("clear");
  });
});
