import { describe, expect, it } from "vitest";
import { checkFiles } from "./noticeFiles";

describe("the documents a notice takes", () => {
  it("leaves out what the server would refuse, each with its reason", () => {
    const { files, refused } = checkFiles(
      [
        { name: "ok.pdf", size: 10 },
        { name: "empty.pdf", size: 0 },
        { name: "big.pdf", size: 10 * 1024 * 1024 + 1 },
        { name: "setup.EXE", size: 10 },
        { name: "Scans", size: 96 },
        { name: `${"ž".repeat(252)}.pdf`, size: 10 },
        { name: `${"ž".repeat(251)}.pdf`, size: 10 * 1024 * 1024 },
      ],
      ["Scans"],
    );
    expect(files.map((f) => f.name.slice(0, 6))).toEqual(["ok.pdf", "žžžžžž"]);
    expect(refused.slice(0, 4)).toEqual([
      "empty.pdf is empty",
      "big.pdf is larger than 10 MB",
      "setup.EXE is a program, which can't be sent with a notice",
      "Scans is a folder: add the files in it",
    ]);
    expect(refused[4]).toMatch(/^ž+\.\.\. has a name longer than 255 characters/);
  });
});
