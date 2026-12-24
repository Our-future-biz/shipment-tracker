import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inTime } from "./useDocumentQuestion";

describe("a read the question waits for", () => {
  it("gives its answer, and nothing when it fails or takes too long", async () => {
    await expect(inTime(Promise.resolve(1))).resolves.toBe(1);
    await expect(inTime(Promise.reject(new Error("away")))).resolves.toBeUndefined();
    await expect(inTime(new Promise(() => {}), 1)).resolves.toBeUndefined();
  });
});

// The wiring, read from the source: a shipment is as fresh as its documents wherever it is opened.
describe("one shipment's read", () => {
  it("is made again each time it is opened, also when the page only changes which one it shows", () => {
    expect(readFileSync(join(__dirname, "useShipment.ts"), "utf8")).toMatch(/enabled: isId && [^\n]+\n[\s\S]*?staleTime: 0,\n[\s\S]*?refetchOnWindowFocus: "always"/);
  });

  it("goes with the documents of both tabs that show them", () => {
    for (const tab of ["CustomsTab.tsx", "DocumentsTab.tsx"]) {
      expect(readFileSync(join(__dirname, "../app/shipments/[jobNumber]/tabs", tab), "utf8")).toContain("useShipment(shipment.id);");
    }
  });
});
