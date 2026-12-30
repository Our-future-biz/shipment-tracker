import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { housePapersOf, paperTypes, sharedWithHouses, type PaperFile, type PaperHouse } from "../../lib/housePapers";
import { houseTransportDocs } from "../../lib/shipmentDocsZip";

// The papers grid of a master job, and which of its own papers its shipments see (Council Outlay 17, H2 and H5).

const SEA = houseTransportDocs("Sea Freight");
const house = (over: Partial<PaperHouse> = {}): PaperHouse => ({ status: "", houseBolNumber: "HBL1", tradeDirection: "Import", department: "", mrn: "", customsDeadline: "", customsProcedure: "", ...over });
const file = (documentType: string, fileName = "a.pdf", customsStatus = ""): PaperFile => ({ documentType, fileName, customsStatus });
const states = (h: PaperHouse, files: PaperFile[], bill = SEA) => Object.values(housePapersOf(h, files, bill, "MSCU123")).map((p) => p.state);

describe("the papers of a shipment", () => {
  it("are received or missing", () => {
    expect(states(house(), [])).toEqual(["missing", "missing", "missing", "missing"]);
    expect(states(house(), ["Bill of Lading", "Invoice", "Packing list", "Customs document"].map((t) => file(t)))).toEqual(["received", "received", "received", "received"]);
  });
  it("declined by customs are to be replaced, and one good file is enough", () => {
    expect(housePapersOf(house(), [file("Invoice", "old.pdf", "declined")], SEA, "").invoice).toEqual({ state: "declined", fileNames: ["old.pdf"] });
    expect(housePapersOf(house(), [file("Invoice", "old.pdf", "declined"), file("Invoice", "new.pdf")], SEA, "").invoice).toEqual({ state: "received", fileNames: ["new.pdf"] });
  });
  it("a Master B/L never stands for a House B/L the shipment has the number of", () => {
    for (const master of [file("Master Bill of Lading"), file("Bill of Lading", "MSCU123.pdf"), file("Bill of Lading", "MBL_1.pdf")]) {
      expect(states(house(), [master])[0]).toBe("missing");
      expect(states(house({ houseBolNumber: " " }), [master])[0]).toBe("master");
    }
  });
  it("the bill is the CMR by road, the Air Waybill (filed as Bill of Lading) by air", () => {
    expect(states(house(), [file("CMR / POD")], houseTransportDocs("Road Freight"))[0]).toBe("received");
    expect(states(house(), [file("Bill of Lading")], houseTransportDocs("Road Freight"))[0]).toBe("missing");
    expect(states(house(), [file("Bill of Lading", "HAWB 1.pdf")], houseTransportDocs("Air Freight"))[0]).toBe("received");
    expect(paperTypes(houseTransportDocs("Road Freight"))).toContain("CMR / POD");
  });
  it("no customs document for C-Goods, unless there is one; a cancelled shipment needs none", () => {
    expect(states(house({ customsProcedure: "C-Goods" }), [])[3]).toBe("not_needed");
    expect(states(house({ customsProcedure: "C-Goods" }), [file("Customs document")])[3]).toBe("received");
    expect(new Set(states(house({ status: CANCELLED_STATUS }), [file("Invoice")]))).toEqual(new Set(["not_needed"]));
  });
});

it("a shipment is shown the booking and the Master B/L, never a carrier's invoice or another's House B/L", () => {
  const shown = (documentType: string, fileName = "x.pdf") => sharedWithHouses({ documentType, fileName }, "MSCU123");
  expect([shown("Booking confirmation"), shown("Master Bill of Lading"), shown("Bill of Lading", "MSCU123.pdf")]).toEqual([true, true, true]);
  expect([shown("Seafreight Charges"), shown("Bill of Lading", "HBL Novak.pdf"), shown("Bill of Lading"), shown("Other"), shown("")]).toEqual([false, false, false, false, false]);
});
