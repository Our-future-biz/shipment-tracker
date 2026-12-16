import { describe, expect, it } from "vitest";
import { seesPreviewPages } from "./previewPages";

describe("seesPreviewPages", () => {
  it("shows the preview pages to superadmins only", () => {
    expect(seesPreviewPages({ role: "superadmin" })).toBe(true);
    for (const role of ["admin", "manager", "user"]) expect(seesPreviewPages({ role })).toBe(false);
    expect(seesPreviewPages(null)).toBe(false);
  });
});
