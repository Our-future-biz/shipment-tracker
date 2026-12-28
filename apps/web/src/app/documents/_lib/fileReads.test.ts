import { describe, expect, it, vi } from "vitest";
import { fileTypeProblem, pictureProblem, READ_FILE_MAX_BYTES, readEachFile, readFileProblem } from "./fileReads";

describe("a file read on its own", () => {
  it("is read while its base64 request stays within the server's 50 MB", () => {
    expect(readFileProblem({ name: "bl.pdf", size: READ_FILE_MAX_BYTES })).toBeNull();
    // base64 is 4 bytes for every 3, and the request carries the file name besides.
    expect((Math.ceil(READ_FILE_MAX_BYTES / 3) * 4) / (1024 * 1024)).toBeLessThan(49.5);
  });

  it("is refused above that, saying how large it is and what can be read", () => {
    expect(readFileProblem({ name: "scan.pdf", size: 40 * 1024 * 1024 })).toBe(
      "scan.pdf is 40.0 MB; a file of at most 37.0 MB can be read. Split it, or save it smaller.",
    );
    expect(readFileProblem({ name: "scan.pdf", size: READ_FILE_MAX_BYTES + 1 })).not.toBeNull();
  });
});

describe("a picture", () => {
  it("is refused before it is uploaded when the AI would not take it, naming it; a PDF is held only to the request", () => {
    expect(pictureProblem({ name: "scan.png", size: 8 * 1024 * 1024 })).toBe(
      "scan.png: The picture is larger than 7 MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF",
    );
    expect(pictureProblem({ name: "scan.jpg", size: 6 * 1024 * 1024 })).toBeNull();
    expect(pictureProblem({ name: "scan.jpg", size: 7 * 1024 * 1024 })).toBeNull();
    expect(pictureProblem({ name: "scan.jpg", size: 7 * 1024 * 1024 + 1 })).not.toBeNull();
    expect(pictureProblem({ name: "bl.pdf", size: 15 * 1024 * 1024 })).toBeNull();
  });
});

describe("several files read for one review", () => {
  const files = [{ uid: "a" }, { uid: "b" }, { uid: "c" }];

  it("keeps the reads of the files that worked when one fails, and names the one that failed", async () => {
    const failure = new Error("model overloaded");
    const read = vi.fn(async (f: { uid: string }) => {
      if (f.uid === "b") throw failure;
      return `read ${f.uid}`;
    });
    const { reads, failed } = await readEachFile(files, read);
    expect([...reads]).toEqual([
      ["a", "read a"],
      ["c", "read c"],
    ]);
    expect(failed).toEqual([{ file: { uid: "b" }, error: failure }]);
  });

  it("reads again only the files the earlier reading has no read of", async () => {
    const read = vi.fn(async (f: { uid: string }) => `again ${f.uid}`);
    const earlier = new Map([
      ["a", "read a"],
      ["c", "read c"],
    ]);
    const { reads, failed } = await readEachFile(files, read, earlier);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ uid: "b" });
    expect(reads.get("b")).toBe("again b");
    expect(reads.get("a")).toBe("read a");
    expect(failed).toEqual([]);
  });

  it("leaves out a file no longer among those to read", async () => {
    const { reads } = await readEachFile([{ uid: "a" }], async () => "new", new Map([["gone", "old"]]));
    expect([...reads.keys()]).toEqual(["a"]);
  });
});

// CU30-2384: a dropped .docx was taken and read as a document with nothing in it.
describe("fileTypeProblem", () => {
  it("takes PDF, JPG and PNG by their ending only", () => {
    expect(["a.pdf", "A.PDF", "b.jpg", "b.jpeg", "c.png"].map(fileTypeProblem)).toEqual([null, null, null, null, null]);
    expect(fileTypeProblem("poznamka.docx")).toContain("poznamka.docx is not a PDF, JPG or PNG file");
    expect(fileTypeProblem("scan")).not.toBeNull();
    expect(fileTypeProblem("a.pdf.exe")).not.toBeNull();
  });
});
