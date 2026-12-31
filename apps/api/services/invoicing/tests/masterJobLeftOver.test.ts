import { describe, expect, it } from "vitest";
import { costStateOf, leftOverOf } from "../lib/masterJobLeftOver";
import type { CarriedShare, SplitHouse } from "../lib/masterJobSplit";

const houses: SplitHouse[] = [
  { shipmentId: "a", jobNumber: "CZ1", freightTon: 2, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }] },
  { shipmentId: "b", jobNumber: "CZ2", freightTon: 1 },
];
const line = (over: object = {}) => ({
  id: "l", category: "ocean_freight", description: "", estQty: null, estAmount: "300.00", estCurrency: "EUR", realQty: null, realAmount: null as string | null, realCurrency: "EUR",
  invoiceNumber: "", splitMethod: "wm" as const, inSplit: true, excludedShipmentIds: [] as string[], containerNumber: "", ...over,
});
const share = (shipmentId: string, over: Partial<CarriedShare> = {}): CarriedShare => ({ lineId: "l", shipmentId, est: "100.00", estCurrency: "EUR", real: null, realCurrency: "EUR", ...over });
const none = () => ({ est: false, real: false });
const now = (written: CarriedShare[], billed: string[] = [], elsewhere: (lineId: string, id: string) => { est: boolean; real: boolean } = none) => ({ written, billed: new Set(billed), elsewhere });
const full = [share("a", { est: "200.00" }), share("b")];

describe("what of a master job's costs no shipment carries (Council Outlay 17, M3)", () => {
  it("is nothing once the split is processed", () => {
    expect(leftOverOf([line()], houses, now(full))).toEqual([]);
  });

  it("is a line out of the split, and one whose split was not processed", () => {
    expect(leftOverOf([line({ inSplit: false })], houses, now([]))).toMatchObject([{ amount: "300.00", currency: "EUR", estimate: true, why: "not_in_split" }]);
    expect(leftOverOf([line()], houses, now([]))).toMatchObject([{ amount: "300.00", why: "not_processed" }]);
  });

  it("is what a real cost adds once every shipment is billed, and what it takes off below nothing", () => {
    const real = full.map((s) => ({ ...s, real: s.est }));
    expect(leftOverOf([line({ realAmount: "360.00" })], houses, now(real, ["a", "b"]))).toMatchObject([{ amount: "60.00", estimate: false, why: "nobody" }]);
    expect(leftOverOf([line({ realAmount: "250.00" })], houses, now(real, ["a", "b"]))).toMatchObject([{ amount: "-50.00", why: "over" }]);
  });

  it("still waits for the split while a shipment not billed can carry it", () => {
    const real = full.map((s) => ({ ...s, real: s.est }));
    expect(leftOverOf([line({ realAmount: "360.00" })], houses, now(real, ["a"]))).toMatchObject([{ amount: "60.00", why: "not_processed" }]);
  });

  it("is not the part a shipment has from its quote or from Trucking: that is on it already", () => {
    const quoted = (_: string, id: string) => ({ est: id === "b", real: false });
    expect(leftOverOf([line()], houses, now([share("a", { est: "200.00" })], [], quoted))).toEqual([]);
    // Billed, it carries its part no more than before.
    expect(leftOverOf([line()], houses, now([share("a", { est: "200.00" })], ["b"], quoted))).toEqual([]);
    // Its estimate only: the real cost it gets from the split like the others.
    expect(leftOverOf([line({ realAmount: "300.00" })], houses, now([], [], quoted))).toMatchObject([{ amount: "300.00" }]);
  });

  it("is what a real cost comes to over the quotes' estimates that still count (checked 30 Dec 2026)", () => {
    const byQuote = ["a", "b"].map((id) => share(id, { est: "150.00" }));
    const quoted = (_: string) => ({ est: true, real: false });
    const of = (realAmount: string, billed: string[]) => leftOverOf([line({ realAmount })], houses, { ...now([], billed, quoted), quoted: byQuote });
    for (const billed of [[], ["a", "b"]]) expect(of("300.00", billed)).toEqual([]);
    expect(of("340.00", ["a", "b"])).toMatchObject([{ amount: "40.00", why: "nobody" }]);
    expect(of("340.00", ["a"])).toMatchObject([{ amount: "40.00", why: "not_processed" }]);
    expect(of("250.00", ["a", "b"])).toMatchObject([{ amount: "-50.00", why: "over" }]);
  });

  it("is the estimated part of a cancelled shipment: no figure counts it there", () => {
    const [a, b] = houses as [SplitHouse, SplitHouse];
    const one = [{ ...a, freightTon: 1 }, { ...b, cancelled: true }];
    const parts = [share("a", { est: "150.00" }), share("b", { est: "150.00" })];
    expect(leftOverOf([line()], one, now(parts))).toMatchObject([{ amount: "150.00", estimate: true, why: "not_processed" }]);
    expect(leftOverOf([line({ realAmount: "300.00" })], one, now(parts, ["a", "b"]))).toMatchObject([{ amount: "150.00", estimate: false, why: "nobody" }]);
    // Billed with its real cost, it counts there.
    expect(leftOverOf([line({ realAmount: "300.00" })], one, now(parts.map((p) => ({ ...p, real: "150.00" })), ["a", "b"]))).toEqual([]);
  });

  it("is what a shipment still carries of a deleted line, taken off", () => {
    expect(leftOverOf([], houses, now(full))).toEqual([{ lineId: "l", category: "", description: "", amount: "-300.00", currency: "EUR", estimate: true, why: "deleted" }]);
  });

  it("is a cost of a container no shipment is in", () => {
    expect(leftOverOf([line({ containerNumber: "MSKU1234565" })], houses, now([share("a", { est: "300.00" })]))).toEqual([]);
    expect(leftOverOf([line({ containerNumber: "TCLU1234568" })], houses, now([]))).toMatchObject([{ amount: "300.00", why: "nobody" }]);
  });

  it("says nothing of a line with no amount yet", () => {
    expect(leftOverOf([line({ estAmount: null })], houses, now([]))).toEqual([]);
  });
});

describe("how far a master job's costs are (Council Outlay 17, M1)", () => {
  type Left = Parameters<typeof costStateOf>[5];
  const state = (lines: ReturnType<typeof line>[], billed: string[] = [], left: Left = [], of: SplitHouse[] = houses) =>
    costStateOf("m", lines, "processed", [...of, { shipmentId: "x", jobNumber: "CZ3", freightTon: 1, cancelled: true }], new Set(billed), left);

  it("counts an invoice as in with its number and its real cost, and no line with nothing filled in", () => {
    const lines = [line({ realAmount: "300.00", invoiceNumber: "MSC-1" }), line({ realAmount: "300.00" }), line({ invoiceNumber: "MSC-2" }), line({ estAmount: null }), line({ estAmount: "0" })];
    expect(state(lines)).toMatchObject({ costs: 3, invoicesMissing: 2 });
  });

  it("counts the billed among the shipments not cancelled", () => {
    expect(state([], ["a", "x"])).toMatchObject({ shipments: 2, billed: 1, costs: 0, invoicesMissing: 0 });
  });

  it("says when a part of a cost is on no shipment though the split is processed; not one only waiting for the split, or for shipments", () => {
    for (const why of ["nobody", "over", "deleted"] as const) expect(state([], [], [{ why, estimate: false }]).notShared, why).toBe(true);
    for (const why of ["not_in_split", "not_processed"] as const) expect(state([], [], [{ why, estimate: false }]).notShared, why).toBe(false);
    expect(state([], [], [{ why: "nobody", estimate: true }], []).notShared).toBe(false);
    expect(state([], [], [{ why: "nobody", estimate: false }], []).notShared).toBe(true);
    // Every shipment Short-shipped: as with none, an estimate waits for one that sails; they are still counted.
    const behind = houses.map((h) => ({ ...h, leftBehind: true }));
    expect(state([], [], [{ why: "nobody", estimate: true }], behind)).toMatchObject({ notShared: false, shipments: 2 });
  });
});
