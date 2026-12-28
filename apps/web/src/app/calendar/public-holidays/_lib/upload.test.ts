import { describe, expect, it } from "vitest";
import { batchesOf, holidaysIn, refusalOf, toCheckFirst, type PreviewRow } from "./upload";

const row = (over: Partial<PreviewRow>): PreviewRow => ({
  key: "k", fileId: "1", source: "a.csv", notes: [],
  country: "Austria", countryCode: "AT", nationalHoliday: "Epiphany", nationalStart: "2027-01-06", nationalEnd: "2027-01-06",
  regionalHoliday: "", regionalStart: "", regionalEnd: "", regions: "", ...over,
});

describe("the files taken", () => {
  it("are refused with the reason", () => {
    expect(refusalOf({ name: "a.XLSX", size: 5 })).toBeNull();
    expect(refusalOf({ name: "a.xls", size: 5 })).toContain("save it as .xlsx");
    expect(refusalOf({ name: "a.docx", size: 5 })).toContain("can't be read");
    expect(refusalOf({ name: "a.csv", size: 0 })).toBe("The file is empty.");
    expect(refusalOf({ name: "a.pdf", size: 21 * 1024 * 1024 })).toBe("Larger than 20 MB.");
  });

  it("refuses a picture larger than the AI takes before it is uploaded, in the server's words; a PDF only past 20 MB", () => {
    const tooLarge = "The picture is larger than 7 MB, the most the AI takes - save it smaller (a lower resolution or a JPG), or as a PDF";
    expect(refusalOf({ name: "a.png", size: 8 * 1024 * 1024 })).toBe(tooLarge);
    expect(refusalOf({ name: "a.png", size: 6 * 1024 * 1024 })).toBeNull();
    expect(refusalOf({ name: "a.JPG", size: 7 * 1024 * 1024 })).toBeNull();
    expect(refusalOf({ name: "a.JPG", size: 7 * 1024 * 1024 + 1 })).toBe(tooLarge);
    expect(refusalOf({ name: "a.pdf", size: 15 * 1024 * 1024 })).toBeNull();
  });
});

describe("the preview", () => {
  it("counts the holidays, two in one row and none without a date", () => {
    expect(holidaysIn([row({ regionalHoliday: "R", regionalStart: "2027-02-01" }), row({ regionalHoliday: "R" })])).toBe(3);
  });

  it("puts what stops the saving first, then what to look at", () => {
    const rows = [row({ key: "ok" }), row({ key: "note", notes: ["n"] }), row({ key: "bad", problem: "p", notes: ["n"] })];
    expect(toCheckFirst(rows).map((r) => r.key)).toEqual(["bad", "note", "ok"]);
  });

  it("saves each file on its own, also two of one name, without the marks", () => {
    const batches = batchesOf([row({}), row({ fileId: "2" }), row({ notes: ["n"] })]);
    expect(batches.map((b) => [b.fileId, b.source, b.rows.length])).toEqual([["1", "a.csv", 2], ["2", "a.csv", 1]]);
    expect(batches[0]!.rows[1]).not.toHaveProperty("notes");
  });
});
