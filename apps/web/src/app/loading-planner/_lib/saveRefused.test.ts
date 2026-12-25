import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Read from the page's source: its messages can't be drawn in a unit test.
describe("a plan's refused save (LP30-0247, 0251, 0256, 0261, 0291)", () => {
  const page = readFileSync(join(__dirname, "../_components/PlannerPage.tsx"), "utf8");
  const between = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)));

  it("is one message: the next refusal replaces it", () => {
    for (const save of [between("const handleCopy", "const handleSave"), between("const handleSave", "const handleDelete")]) {
      expect(save.match(/message\.(error|warning)\(/g)).toHaveLength(2);
      expect(save.match(/message\.(error|warning)\(\{ key: SAVE_REFUSED,/g)).toHaveLength(2);
    }
  });

  it("is taken away once the plan is saved, saved as a copy, deleted, or the colleague's version is loaded", () => {
    const takenAway = "message.destroy(SAVE_REFUSED)";
    expect(between("const adopt =", "};")).toContain(takenAway);
    expect(between("const openCreated =", "};")).toContain(takenAway);
    expect(between("const handleSave", "const handleDelete")).toContain(takenAway);
    expect(between("const handleDelete", "setGoTo(")).toContain(takenAway);
  });
});
