import { describe, expect, it } from "vitest";
import { keptBehindRefusal, type WarehouseFact } from "../lib/coLoadingWarehouseRule";

const house = (n: number) => ({ id: `s${n}`, jobNumber: `CZLCL0000000${n}` });
const facts = (...rows: WarehouseFact[]) => new Map(rows.map((r) => [r.shipmentId, r]));
const loose: WarehouseFact = { shipmentId: "s1", ref: "WCZ1", box: null, stillAtHub: true };
const stuffed: WarehouseFact = { shipmentId: "s2", ref: "WCZ2", box: { number: "MSKU1234565", stuffed: true }, stillAtHub: true };

describe("cargo still in the warehouse is not marked Loaded: the way out", () => {
  it("is Short-shipped or a roll for loose cargo", () => {
    const words = keptBehindRefusal([house(1)], facts(loose), "marked");
    expect(words).toContain("Nothing was marked: mark it Short-shipped or roll it to the next sailing - or,");
  });

  it("is out of the container first for cargo stuffed in one, which neither goes through for before", () => {
    const words = keptBehindRefusal([house(2)], facts(stuffed), "marked");
    expect(words).toContain("Nothing was marked: have the warehouse take it out of container MSKU1234565, then mark it Short-shipped or roll it to the next sailing - or,");
  });

  it("names the stuffed one where only some are", () => {
    const words = keptBehindRefusal([house(1), house(2)], facts(loose, stuffed));
    expect(words).toContain("Nothing was set: have the warehouse take CZLCL00000002 out of container MSKU1234565, then mark them Short-shipped or roll them to the next sailing - or,");
  });
});
