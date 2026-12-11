import { describe, expect, it } from "vitest";
import { floorRoute } from "./floorNav";

describe("floorRoute (WC-0732 / WC-0794: floor screens shown without the server)", () => {
  it("names the floor screen of an address", () => {
    expect(floorRoute("/warehouse-concept/floor")).toEqual({ screen: "home" });
    expect(floorRoute("/warehouse-concept/floor/")).toEqual({ screen: "home" });
    expect(floorRoute("/warehouse-concept/floor/count")).toEqual({ screen: "count" });
    expect(floorRoute("/warehouse-concept/floor/abc-1")).toEqual({ screen: "position", id: "abc-1" });
    expect(floorRoute("/warehouse-concept/floor/container/c-9")).toEqual({ screen: "container", id: "c-9" });
  });
  it("is null outside floor mode or for an unknown floor address", () => {
    expect(floorRoute("/warehouse-concept/gate-log/abc")).toBeNull();
    expect(floorRoute("/warehouse-concept/floorplan")).toBeNull();
    expect(floorRoute("/warehouse-concept/floor/container")).toBeNull();
    expect(floorRoute("/warehouse-concept/floor/a/b/c")).toBeNull();
  });
});
