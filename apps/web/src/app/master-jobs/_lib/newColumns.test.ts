import { describe, expect, it } from "vitest";
import { placeNewColumns, placeNewer } from "./newColumns";

const ORDER = ["mczNumber", "state", "costs", "marks", "loadType", "etd", "eta", "etaWarehouse", "personInCharge"];
const columns = ORDER.map((key) => ({ key }));
const storeOf = (values: Record<string, string>) => {
  const kept = new Map(Object.entries(values));
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};

describe("the list's newer columns on a layout saved before them", () => {
  it("go where the list has them, the user's own order kept", () => {
    expect(placeNewer(["mczNumber", "eta", "loadType", "personInCharge", "state", "costs"], ORDER)).toEqual(["mczNumber", "state", "costs", "eta", "loadType", "personInCharge"]);
  });

  it("stay where the user moved them", () => {
    const own = ["mczNumber", "personInCharge", "eta", "state", "loadType"];
    expect(placeNewer(own, ORDER)).toEqual(own);
  });

  it("are placed once, and one the user hid stays hidden", () => {
    const store = storeOf({
      "master-jobs:columns": JSON.stringify(["mczNumber", "loadType", "eta", "state"]),
      "master-jobs:columns-known": JSON.stringify(["mczNumber", "loadType", "etd", "eta", "state", "costs"]),
    });
    placeNewColumns(store, columns);
    const placed = ["mczNumber", "state", "marks", "loadType", "eta", "etaWarehouse", "personInCharge"];
    expect(JSON.parse(store.kept.get("master-jobs:columns")!)).toEqual(placed);
    store.setItem("master-jobs:columns", JSON.stringify(["mczNumber", "state"]));
    placeNewColumns(store, columns);
    expect(JSON.parse(store.kept.get("master-jobs:columns")!)).toEqual(["mczNumber", "state"]);
  });

  const placedFrom = (visible: string[], known: string[] | null) => {
    const store = storeOf({ "master-jobs:columns": JSON.stringify(visible), ...(known ? { "master-jobs:columns-known": JSON.stringify(known) } : {}) });
    placeNewColumns(store, columns);
    return JSON.parse(store.kept.get("master-jobs:columns")!);
  };

  it("show Handled By and ETA Warehouse/HUB too, which the list itself hid until then", () => {
    const old = ["mczNumber", "loadType", "etd", "eta", "etaWarehouse", "personInCharge"];
    const all = ["mczNumber", "state", "costs", "marks", "eta", "etaWarehouse", "personInCharge"];
    expect(placedFrom(["mczNumber", "eta"], old)).toEqual(all);
    // Opened since: the grid has put the added ones at the end, and knows them.
    expect(placedFrom(["mczNumber", "eta", "state", "costs", "marks"], ORDER)).toEqual(all);
    // Kept before the grid stored what it knew.
    expect(placedFrom(["mczNumber", "eta"], null)).toEqual(all);
  });

  it("leave the two hidden where the user hid them since", () => {
    const own = ["mczNumber", "state", "costs", "marks", "loadType", "etd", "eta"];
    expect(placedFrom(own, ORDER)).toEqual(own);
    expect(placedFrom([...own, "etaWarehouse"], ORDER)).toEqual([...own, "etaWarehouse"]);
  });

  it("leaves a browser with no layout of its own to the grid", () => {
    const store = storeOf({});
    placeNewColumns(store, columns);
    expect([...store.kept.keys()]).toEqual(["master-jobs:columns-placed"]);
  });
});
