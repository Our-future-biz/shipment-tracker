import { describe, expect, it } from "vitest";
import { groupPapers, type PaperPage } from "../lib/paperGroups";

const pages = (...list: [type: string, ref?: string, over?: Partial<PaperPage>][]): PaperPage[] =>
  list.map(([type, ref = "", over], i) => ({ pageNum: i + 1, fileName: "a.pdf", filePageNum: i + 1, type, ref, ...over }));
const shown = (list: PaperPage[]) => groupPapers(list).map(({ paper: p }) => [p.documentType, p.number, p.afterHouseBol, p.pages]);

describe("groupPapers", () => {
  it("makes one paper of pages that go on, and another where the kind or the number changes", () => {
    expect(shown(pages(["HBL", "H1"], ["INVOICE", "INV 1"], ["INVOICE"], ["INVOICE", "INV-1"], ["INVOICE", "INV2"], ["PACKING_LIST"], ["PACKING_LIST", "PL2"]))).toEqual([
      ["Invoice", "INV 1", "H1", [2, 3, 4]],
      ["Invoice", "INV2", "H1", [5]],
      ["Packing list", "PL2", "H1", [6, 7]],
    ]);
  });

  it("does not go on over another page or into another file, nor take a House B/L of another file", () => {
    const list = pages(["HBL", "H1"], ["HBL"], ["INVOICE"], ["SKIP"], ["INVOICE"], ["INVOICE", "", { fileName: "b.pdf", filePageNum: 1 }], ["HBL", "", { fileName: "c.pdf", filePageNum: 1 }], ["INVOICE", "", { fileName: "c.pdf", filePageNum: 2 }]);
    expect(shown(list)).toEqual([
      ["Invoice", "", "H1", [3]],
      ["Invoice", "", "H1", [5]],
      ["Invoice", "", "", [1]],
      ["Invoice", "", "", [2]],
    ]);
  });

  it("says nothing of the House B/L before it when all papers come after the last of several", () => {
    expect(shown(pages(["HBL", "H1"], ["HBL", "H2"], ["INVOICE", "1"], ["INVOICE", "2"])).map((p) => p[2])).toEqual(["", ""]);
    expect(shown(pages(["HBL", "H1"], ["INVOICE", "1"], ["HBL", "H2"], ["INVOICE", "2"], ["PACKING_LIST"])).map((p) => p[2])).toEqual(["H1", "H2", "H2"]);
  });

  // Review of the build, 30 Dec 2026: two customers' invoices were one paper, to be saved on one shipment.
  it("starts another paper where the page names another House B/L or buyer, not where only the seller differs", () => {
    const of = (first: Partial<PaperPage>, second: Partial<PaperPage>) => shown(pages(["INVOICE", "", first], ["INVOICE", "", second])).length;
    expect(of({ houseBol: "H1" }, { houseBol: "H2" })).toBe(2);
    expect(of({ houseBol: "CHI/1" }, { houseBol: "chi1" })).toBe(1);
    expect(of({ buyer: "Hračky Novák s.r.o." }, { buyer: "Kovo a.s." })).toBe(2);
    expect(of({ buyer: "Kovo, a. s.\nBrno" }, { buyer: "KOVO" })).toBe(1);
    expect(of({ buyer: "Kovo" }, { buyer: "Kovosvit" })).toBe(2);
    expect(of({ seller: "ACME", buyer: "Kovo" }, { seller: "Bank" })).toBe(1);
  });

  it("keeps two files of one name apart", () => {
    const list = pages(["HBL", "H1"], ["INVOICE"], ["INVOICE", "", { filePageNum: 1 }]);
    expect(shown(list)).toEqual([["Invoice", "", "H1", [2]], ["Invoice", "", "", [1]]]);
  });

  it("does not pass on the House B/L before one whose number was not read", () => {
    expect(shown(pages(["HBL", "H1"], ["INVOICE", "1"], ["HBL"], ["INVOICE", "2"])).map((p) => p[2])).toEqual(["H1", ""]);
    // Its own next page has no number, and a copy of it has the same.
    expect(shown(pages(["HBL", "H/1"], ["HBL"], ["HBL", "H1"], ["INVOICE", "1"], ["MBL"], ["PACKING_LIST"])).map((p) => p[2])).toEqual(["H1", "H1"]);
  });

  it("says nothing of it after two House B/Ls in a row, whatever stood before", () => {
    const list = pages(["HBL", "H1"], ["INVOICE", "1"], ["HBL", "H2"], ["HBL", "H3"], ["INVOICE", "2"], ["INVOICE", "3"], ["HBL", "H4"], ["INVOICE", "4"]);
    expect(shown(list).map((p) => p[2])).toEqual(["H1", "", "", "H4"]);
  });

  it("takes who sells, who buys and the House B/L from the first page that has each", () => {
    const paper = groupPapers(pages(["INVOICE", "1", { seller: "ACME" }], ["INVOICE", "", { seller: "Bank", buyer: "Kovo", houseBol: "H7" }]))[0]!.paper;
    expect(paper).toMatchObject({ index: 0, seller: "ACME", buyer: "Kovo", houseBol: "H7", sourceFileName: "a.pdf" });
    expect(groupPapers(pages(["MBL"], ["MANIFEST"]))).toEqual([]);
  });
});
