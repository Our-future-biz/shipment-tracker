import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

describe("What we owe on a company's Finance tab", () => {
  it("is read once, by the page: a card reading it too would start a failed read again each time it appears, without end (NOV-23)", () => {
    expect(source("SupplierOwedCard.tsx")).not.toMatch(/= useSupplierCosts\(/);
    const page = source("../CustomerDetailContent.tsx");
    expect(page.match(/useSupplierCosts\(/g)).toHaveLength(1);
    expect(page).toContain("<SupplierOwedCard supplierCosts={supplierCosts} />");
  });
});
