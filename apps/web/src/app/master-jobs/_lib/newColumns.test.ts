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

  it("leaves a browser with no layout of its own to the grid", () => {
    const store = storeOf({});
    placeNewColumns(store, columns);
    expect([...store.kept.keys()]).toEqual(["master-jobs:columns-placed"]);
  });
});
