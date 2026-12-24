import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The Shipments list's column wiring, read from its source (review of system-22).
describe("the Shipments list's columns", () => {
  const table = readFileSync(join(__dirname, "ShipmentsTable.tsx"), "utf8");
  const pinned = (key: string) => table.slice(table.indexOf(`key: "${key}"`), table.indexOf("render:", table.indexOf(`key: "${key}"`)));

  it("pins the icon columns on the right with their own paddings, which the list's cell padding leaves alone", () => {
    for (const key of ["__docs", "__chat", "__alert"]) {
      expect(pinned(key)).toMatch(/fixed: "right"/);
      expect(pinned(key)).toMatch(/className: "!pl-/);
    }
  });

  it("wraps a column's title by a class, with no inline style, and keeps it wrapping once the column is dragged", () => {
    expect(table).toMatch(/onHeaderCell: \(\) => \(\{ id: col\.key, className: "!whitespace-normal" \}\)/);
    expect(table).not.toMatch(/whiteSpace:/);
    expect(table).toMatch(/resizableColumns\(cols, \{ widthOf, resizeProps \}, \{ fixedLayout: true \}\)/);
  });

  // Group recheck S24-088: a closed Co-Loading service lists every column read-only, the party columns included.
  it("sends the invoices their window was opened with, on the list and on the shipment page", () => {
    const page = readFileSync(join(__dirname, "../[jobNumber]/ShipmentDetailContent.tsx"), "utf8");
    for (const source of [table, page]) expect(source).toContain("data: { commercialInvoices, expectedCommercialInvoices }");
    expect(readFileSync(join(__dirname, "CommercialInvoicesModal.tsx"), "utf8")).toContain("onSave(shipment, toSave.lines, openedWith.current)");
  });

  it("asks before Credit Check goes Green, with the shipment page's own question", () => {
    const page = readFileSync(join(__dirname, "../[jobNumber]/ShipmentDetailContent.tsx"), "utf8");
    // Added to those that wait: a second job's Green, chosen while the first one's credit is read, does not replace it.
    expect(table).toMatch(/checksCreditOnGreen\(fieldKey, value, record\.customerId\)\s*\? setGreens\(\(waiting\) => \[\.\.\.waiting\.filter/);
    expect(table).toContain("<GreenCreditCheck");
    // The page waits for the credit answer too (fault 276).
    expect(page).toContain("<GreenCreditCheck");
  });

  it("keeps a view's read-only columns from being edited: parties, received ticks and invoices too", () => {
    expect(table).toMatch(/locked=\{!!viewReadonly\?\.includes\(col\.key\) \|\| !canChangeShipmentField/);
    expect(table).toMatch(/disabled=\{!!viewReadonly\?\.includes\(field\)\}/);
    // The invoice columns: what each shows is invoiceCellMode's (commercialInvoices.test.ts).
    expect(table).toMatch(/invoiceCellMode\(viewReadonly, col\.key\) === "text"/);
  });
});
