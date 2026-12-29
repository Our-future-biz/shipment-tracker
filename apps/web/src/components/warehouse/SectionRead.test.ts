import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({ isRead: false, error: null as Error | null, reread: vi.fn() }));
vi.mock("@/hooks/useWarehouseSection", () => ({ useWarehouseSection: () => read }));

import { SectionRead } from "./SectionRead";

const html = () => renderToStaticMarkup(createElement(SectionRead, { ownerId: "s1", section: "pickup", what: "the pick-up" } as Parameters<typeof SectionRead>[0], "Who collects the cargo")).replaceAll("<!-- -->", "");
const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

// system-31 fault 55: a section that could not be read looked empty, and "Who collects" saved over a colleague's.
describe("a warehouse section that could not be read", () => {
  beforeEach(() => Object.assign(read, { isRead: false, error: null }));

  it("says so with a Retry, and offers none of its fields", () => {
    read.error = new Error("an internal error occurred");
    expect(html()).toContain("Could not load the pick-up");
    expect(html()).toContain("Retry");
    expect(html()).not.toContain("Who collects");
  });

  it("offers none while it is being read, and all once read, also when a later read fails", () => {
    expect(html()).not.toContain("Who collects");
    read.isRead = true;
    expect(html()).toBe("Who collects the cargo");
    read.error = new Error("down");
    expect(html()).toBe("Who collects the cargo");
  });

  it("holds both parts of the shipment's Warehouse tab", () => {
    expect(source("ShipmentWarehouseTab.tsx")).toMatch(/<SectionRead ownerId=\{shipment\.id\} section="job"[^>]*>\s*<DimensionsEditor[\s\S]*<JobNotes[\s\S]*<SentMarks[\s\S]*<\/SectionRead>/);
    expect(source("PickupPart.tsx")).toMatch(/<SectionRead ownerId=\{shipmentId\} section="pickup"[^>]*>\s*<PickupSection/);
  });
});

// system-31 fault 54: the notes were lost unasked, while the pick-up beside them asked.
it("unsaved warehouse notes ask before they are left", () => {
  expect(source("JobExtras.tsx")).toContain('useUnsavedGuard(dirty, "warehouse-notes")');
});
