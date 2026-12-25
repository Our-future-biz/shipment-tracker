import { describe, expect, it } from "vitest";
import { CANCELLED_STATUS } from "@/lib/enums";
import { chosenIds, linkedCount, loadTypeNames, shipmentsOffered, tickedAtOpening } from "./MasterJobDialog";

describe("linkedCount", () => {
  it("counts shipments", () => {
    expect(linkedCount(1)).toBe("1 shipment");
    expect(linkedCount(3)).toBe("3 shipments");
  });
});

describe("the shipments the dialog lists", () => {
  const ship = (id: string, jobNumber: string, shipper = "") => ({ id, jobNumber, shipper, consignee: "" });
  const all = [ship("a", "CZLCL1", "Acme"), ship("b", "CZLCL2", "Beta"), ship("c", "CZLCL3", "Gamma"), ship("q", "CZQ9", "Acme"), ship("n", "")];

  it("lists only those chosen in the grid", () => {
    expect(shipmentsOffered(all, "", ["a", "c"]).map((s) => s.id)).toEqual(["a", "c"]);
  });

  it("does not let a search bring in others when the shipments were chosen", () => {
    expect(shipmentsOffered(all, "beta", ["a", "c"]).map((s) => s.id)).toEqual(["a", "c"]);
  });

  it("offers every shipment, narrowed by the search, when none were chosen", () => {
    expect(shipmentsOffered(all, "").map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(shipmentsOffered(all, "beta").map((s) => s.id)).toEqual(["b"]);
  });

  it("finds a shipment by its customer too", () => {
    const withCustomer = [{ ...ship("r", "CZFCL25", "Shipper Co"), customer: "RAVAK a.s." }, ...all];
    expect(shipmentsOffered(withCustomer, "ravak").map((s) => s.id)).toEqual(["r"]);
  });

  it("leaves out a quote's number and a shipment without one, chosen or not", () => {
    expect(shipmentsOffered(all, "", ["q", "n", "a"]).map((s) => s.id)).toEqual(["a"]);
  });

  it("links only what it lists when the grid chose: a ticked quote's number is not linked unseen", () => {
    const listed = shipmentsOffered(all, "", ["q", "a", "b"]);
    expect(chosenIds(["q", "a", "b"], new Set(["b"]), listed)).toEqual(["a"]);
    expect(chosenIds(["a", "c"], new Set(), all)).toEqual(["a", "c"]);
    // one it has not read is not linked unseen
    expect(chosenIds(["a", "x"], new Set(), all)).toEqual(["a"]);
  });

  it("ticks a cancelled shipment only by hand (the owner's decision 7)", () => {
    const known = [{ id: "a", status: CANCELLED_STATUS }, { id: "b", status: "" }];
    expect(tickedAtOpening(["a", "b"], known)).toEqual(["b"]);
  });

  it("keeps the tick of one cancelled while the dialog is open: it is asked about, not left out (retest of 114)", () => {
    const ticked = tickedAtOpening(["a", "b"], [{ id: "a", status: "" }, { id: "b", status: "" }]);
    const readAgain = [{ id: "a", status: CANCELLED_STATUS }, { id: "b", status: "" }];
    expect(chosenIds(ticked, new Set(), readAgain)).toEqual(["a", "b"]);
  });

  it("names the Load Types as each shipment's freight mode does (fault 111)", () => {
    const air = { loadType: "Full Load", freightMode: "Air Freight" };
    expect(loadTypeNames([{ loadType: "Consolidation", freightMode: "Sea Freight" }, air])).toEqual(["Consolidation", "Single Shipment"]);
  });
});
