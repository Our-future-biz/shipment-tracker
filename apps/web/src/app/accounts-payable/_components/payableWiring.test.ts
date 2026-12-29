import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the document of a supplier invoice", () => {
  it("is a link the unsaved-changes guard lets through: it opens the preview, the page is not left (W1)", () => {
    const drawer = readFileSync(join(__dirname, "PayableDrawer.tsx"), "utf8");
    const links = drawer.match(/<a href=\{apiFileUrl\([^\n]*/g) ?? [];
    expect(links).toHaveLength(1);
    for (const link of links) expect(link).toContain('target="_blank"');
  });
});
