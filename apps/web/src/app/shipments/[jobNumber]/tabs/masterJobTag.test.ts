import { describe, expect, it } from "vitest";
import { masterJobTagOf } from "./masterJobTag";

const ref = (id: string) => `master:${id}:line-1`;
const on = { masterJobId: "mj-100", masterJobMczNumber: "MCZCONSOL00000100" };
const from = [{ id: "mj-99", mczNumber: "MCZCONSOL00000099" }, { id: "mj-gone", mczNumber: "" }];

describe("masterJobTagOf (MJ30-2044, MJ30-0411)", () => {
  it("names the master job the shipment is on, and opens its costs", () => {
    expect(masterJobTagOf(ref("mj-100"), on, undefined)).toMatchObject({ label: "Split from MCZCONSOL00000100", href: "/master-jobs?open=mj-100&tab=costs" });
  });
  it("names the master job a share came from, not the one the shipment moved to", () => {
    expect(masterJobTagOf(ref("mj-99"), on, from)).toMatchObject({ label: "Split from MCZCONSOL00000099", href: "/master-jobs?open=mj-99&tab=costs" });
    expect(masterJobTagOf(ref("mj-99"), { masterJobId: null, masterJobMczNumber: null }, from)).toMatchObject({ label: "Split from MCZCONSOL00000099" });
  });
  it("links nowhere for a deleted one, and never claims the present one when the numbers could not be read", () => {
    expect(masterJobTagOf(ref("mj-gone"), on, from)).toMatchObject({ label: "Split from a deleted master job", href: null });
    expect(masterJobTagOf(ref("mj-99"), on, undefined)).toMatchObject({ label: "Split from a master job", href: "/master-jobs?open=mj-99&tab=costs" });
  });
  it("is none for a row of the shipment's own", () => {
    expect(masterJobTagOf(null, on, from)).toBeNull();
    expect(masterJobTagOf(undefined, on, from)).toBeNull();
  });
});
