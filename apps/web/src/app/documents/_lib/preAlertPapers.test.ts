import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import { companyWords, noSuggestionWhy, paperName, paperPages, sameCompany, suggestShipment, type PreAlertPaper } from "./preAlertPapers";

const paper = (over: Partial<PreAlertPaper> = {}): PreAlertPaper => ({ index: 0, documentType: "Invoice", number: "", seller: "", buyer: "", houseBol: "", afterHouseBol: "", sourceFileName: "a.pdf", pages: [2], ...over });
const ship = (id: string, over: object = {}) => ({ id, jobNumber: `CZ${id}`, status: "Booked", houseBolNumber: `H${id}`, shipper: "", consignee: "", ...over });
const A = ship("1", { shipper: "Ningbo Toys Co., Ltd\nRoad 1", consignee: "Hračky Novák s.r.o.\nPraha" });
const B = ship("2", { shipper: "Ningbo Toys Co., Ltd\nRoad 1", consignee: "Kovo a.s." });
const C = ship("3", { shipper: "Shenzhen Tools Limited", consignee: "Kovo, a. s." });
const ALL = [A, B, C];

describe("companies", () => {
  it("are one whatever their form of company, accents and address", () => {
    expect(["Kovo a.s.", "KOVO, a. s.", "Kovo spol. s r.o.", "kovo s. r. o.\nBrno"].map(companyWords)).toEqual(["kovo", "kovo", "kovo", "kovo"]);
    expect(sameCompany("HRACKY NOVAK", A.consignee)).toBe(true);
    expect(sameCompany("Ningbo Toys", "Ningbo Toys Import Export Co.")).toBe(true);
    for (const [a, b] of [["Kovo", "Kovosvit"], ["", ""], ["AB", "AB"], ["s.r.o.", "a.s."]]) expect(sameCompany(a!, b!)).toBe(false);
  });
});

describe("the shipment a paper is suggested for", () => {
  it.each([
    ["the House B/L printed on it, however written", { houseBol: "h-1", buyer: "Kovo" }, "1", "printed"],
    ["both names", { seller: "Ningbo Toys", buyer: "Kovo" }, "2", "Shipper and consignee"],
    ["the only one of that shipper", { seller: "Shenzhen Tools" }, "3", "shipper"],
    ["the only one of that consignee", { buyer: "Hracky Novak" }, "1", "consignee"],
    ["the House B/L before it among those the names fit", { buyer: "Kovo", afterHouseBol: "H3" }, "3", "after House B/L H3"],
    ["the House B/L before it, no name read", { afterHouseBol: "H2" }, "2", "after House B/L H2"],
  ])("goes by %s", (_what, over, id, why) => {
    const found = suggestShipment(paper(over), ALL);
    expect(found?.shipmentId).toBe(id);
    expect(found?.why).toContain(why);
  });

  it.each([
    ["nothing is known", {}],
    ["the printed House B/L is not here", { houseBol: "H9", seller: "Shenzhen Tools", afterHouseBol: "H1" }],
    ["the names fit several", { buyer: "Kovo" }],
    ["the names say one and the House B/L before it another", { seller: "Shenzhen Tools", afterHouseBol: "H1" }],
    ["the names read fit nobody, wherever it stands", { seller: "Third Party", buyer: "Somebody Else", afterHouseBol: "H2" }],
    ["another buyer is printed on it, though the shipper fits", { seller: "Shenzhen Tools", buyer: "Somebody Else" }],
    ["another buyer is printed on it, though the shipper and the House B/L before it fit", { seller: "Shenzhen Tools", buyer: "Hracky Novak", afterHouseBol: "H3" }],
  ])("is none when %s", (_what, over) => {
    expect(suggestShipment(paper(over), ALL)).toBeNull();
  });

  it("takes no words that stand in place of a company for one", () => {
    const toOrder = [ship("1", { consignee: "TO ORDER OF KOMERCNI BANKA" }), ship("2", { consignee: "Kovo a.s." })];
    expect(suggestShipment(paper({ buyer: "To order" }), toOrder)).toBeNull();
    expect(suggestShipment(paper({ buyer: "To order", afterHouseBol: "H2" }), toOrder)?.shipmentId).toBe("2");
    expect(suggestShipment(paper({ buyer: "Hracky Novak", afterHouseBol: "H1" }), toOrder)?.shipmentId).toBe("1");
  });

  it("is never a cancelled one, nor one of two with the same House B/L", () => {
    expect(suggestShipment(paper({ houseBol: "H1" }), [{ ...A, status: CANCELLED_STATUS }])).toBeNull();
    expect(suggestShipment(paper({ houseBol: "H1" }), [A, { ...B, houseBolNumber: "H1" }])).toBeNull();
  });

  it("is said to be missing for what there is on the paper", () => {
    expect(noSuggestionWhy(paper({ houseBol: "H9", seller: "Kovo" }))).toContain("House B/L H9 is printed on it");
    expect(noSuggestionWhy(paper({ buyer: "Kovo" }))).toContain("names");
    expect(noSuggestionWhy(paper())).toBe("Nothing on it says whose it is");
  });

  it("names a paper and where it is", () => {
    expect([paperName(paper({ number: "INV 7" })), paperName(paper())]).toEqual(["Invoice INV 7", "Invoice"]);
    expect([paperPages(paper()), paperPages(paper({ pages: [2, 3, 4] }))]).toEqual(["a.pdf, page 2", "a.pdf, pages 2–4"]);
  });
});
