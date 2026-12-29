import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("what is chosen or pasted under Read a notice", () => {
  it("takes the words about the one refused before it away (W2)", () => {
    const modal = readFileSync(join(__dirname, "ReadNoticeModal.tsx"), "utf8");
    expect(modal).toMatch(/const changeFile = [^}]*setFile\(next\);\s*setError\(null\);/);
    expect(modal).toMatch(/const changeText = [^}]*setText\(next\);\s*setError\(null\);/);
    // The only ways either is changed: a file chosen, the file removed, a text pasted.
    expect(modal.match(/setFile\(/g)).toHaveLength(1);
    expect(modal.match(/setText\(/g)).toHaveLength(1);
    expect(modal).toMatch(/setError\(AI_PICTURE_TOO_LARGE\);\s*else changeFile\(chosen\);/);
  });
});
