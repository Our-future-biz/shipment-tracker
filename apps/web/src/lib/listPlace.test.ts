import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShipmentItem } from "@/hooks/useShipments";
import { pageShown } from "@/lib/pageShown";
import { PLACE_KEPT_MS, dropFromPlaces, forgetPlace, keepPlace, opensHere, pageFor, placeIn } from "./listPlace";

describe("the place in a list, for coming back from an opened shipment (CU30 #65)", () => {
  afterEach(() => forgetPlace("/customs:u1"));

  it("keeps the page and the ticked rows of one list, and only of that one", () => {
    const seen = new Map([["a", { id: "a" } as ShipmentItem]]);
    keepPlace("/customs:u1", { page: 3, pageSize: 50, signature: "s", selected: ["a"], seen }, "/customs", "a");
    // What the list does afterwards does not reach what was kept.
    seen.clear();
    expect(placeIn("/customs:u1")).toMatchObject({ page: 3, pageSize: 50, selected: ["a"] });
    expect(placeIn("/customs:u1")?.seen.get("a")).toEqual({ id: "a" });
    expect(placeIn("/shipments:u1")).toBeUndefined();
    forgetPlace("/customs:u1");
    expect(placeIn("/customs:u1")).toBeUndefined();
  });

  describe("is come back to only straight from the opened shipment", () => {
    const place = () => ({ page: 2, pageSize: 50, signature: "s", selected: ["a", "b"], seen: new Map([["a", { id: "a" } as ShipmentItem]]) });
    beforeEach(() => keepPlace("/customs:u1", place(), "/customs", "a"));
    afterEach(() => {
      forgetPlace("/shipments:u1");
      vi.useRealTimers();
    });

    it("the shipment's tabs and the list itself keep it, any other page ends it", () => {
      for (const href of ["/customs?open=a", "/customs?open=a&tab=documents", "/customs/"]) pageShown(href);
      expect(placeIn("/customs:u1")).toBeDefined();
      pageShown("/customers");
      expect(placeIn("/customs:u1")).toBeUndefined();
    });

    it("another shipment's page ends it, the opened one's does not", () => {
      keepPlace("/shipments:u1", place(), "/shipments", "a");
      for (const href of ["/shipments/a?tab=costs", "/shipments/a/", "/shipments"]) pageShown(href);
      expect(placeIn("/shipments:u1")).toBeDefined();
      pageShown("/shipments/b");
      expect(placeIn("/shipments:u1")).toBeUndefined();
    });

    it("not much later", () => {
      vi.useFakeTimers();
      keepPlace("/customs:u1", place(), "/customs", "a");
      vi.advanceTimersByTime(PLACE_KEPT_MS);
      expect(placeIn("/customs:u1")).toBeDefined();
      vi.advanceTimersByTime(1);
      expect(placeIn("/customs:u1")).toBeUndefined();
    });

    it("without a shipment deleted meanwhile", () => {
      dropFromPlaces("a");
      expect(placeIn("/customs:u1")).toMatchObject({ page: 2, selected: ["b"] });
      expect(placeIn("/customs:u1")?.seen.size).toBe(0);
    });
  });

  it("shows the chosen page only while the list is narrowed as it was, else the first", () => {
    expect(pageFor({ page: 3, signature: "a" }, "a")).toBe(3);
    expect(pageFor({ page: 3, signature: "a" }, "b")).toBe(1);
  });

  it("knows a click that opens a new tab", () => {
    const plain = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
    expect(opensHere(plain)).toBe(true);
    expect(opensHere({ ...plain, metaKey: true })).toBe(false);
    expect(opensHere({ ...plain, ctrlKey: true })).toBe(false);
  });
});
