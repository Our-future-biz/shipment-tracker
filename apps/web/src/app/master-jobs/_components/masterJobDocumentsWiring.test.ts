import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const tab = readFileSync(join(__dirname, "MasterJobDocumentsTab.tsx"), "utf8");

describe("a master job's Documents tab", () => {
  it("asks about unsaved files only while some wait: those being saved are saved whatever page is opened (MJ31-2747)", () => {
    expect(tab).toMatch(/useUnsavedGuard\(pending\.some\(\(p\) => p\.status === "waiting"\)/);
    expect(tab).toMatch(/const stopAsking = askWhileWriting\([\s\S]*?for \(const p of lines\) \{[\s\S]*?\n {4}\}\n {4}stopAsking\(\);/);
  });

  it("looks for a file whose answer was lost before it is sent again, among those not listed before (MJ31-2735)", () => {
    expect(tab).toMatch(/p\.listedBefore \? \(await fileOnce\(doc, steps\)\)\.document : await fileOrFind\(doc, steps\)/);
    expect(tab).toMatch(/filter\(\(d\) => !listedBefore\.has\(d\.id\) && !addedIds\.current\.has\(d\.id\)\)/);
  });

  it("asks for a ZIP once on a double click (MJ31-2880)", () => {
    expect(tab).toMatch(/if \(busy\.current\) return;\s+busy\.current = true;\s+download\.mutate\(\);/);
    expect(tab).toMatch(/onSettled: \(\) => \{\s+busy\.current = false;/);
  });
});
