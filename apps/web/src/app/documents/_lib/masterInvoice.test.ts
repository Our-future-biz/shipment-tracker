import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { splitWeightWords } from "@/lib/splitWeight";
import { missingWm, onlyCancelled, ontoNotes, ontoOptions, splitLines, splitMethodOptions, takenOut, tickedShipments, waitsForSplit, withOwnCost, type MasterInvoiceRow } from "./masterInvoice";

const rows: MasterInvoiceRow[] = [
  { shipmentId: "a", jobNumber: "CZ1", freightTon: 2.5 },
  { shipmentId: "b", jobNumber: "CZ2", freightTon: 0 },
  { shipmentId: "c", jobNumber: "CZ3", freightTon: 1 },
];

describe("splitLines", () => {
  it("takes only the ticked shipments, weighted by their W/M", () => {
    expect(splitLines(rows, new Set(["a", "c"]), "wm")).toEqual([
      { shipmentId: "a", weight: 2.5 },
      { shipmentId: "c", weight: 1 },
    ]);
  });

  it("per shipment, weighs every ticked shipment the same, W/M or not", () => {
    expect(splitLines(rows, new Set(["a", "b"]), "shipment")).toEqual([
      { shipmentId: "a", weight: 1 },
      { shipmentId: "b", weight: 1 },
    ]);
  });
});

describe("which shipments an invoice starts ticked for", () => {
  const of = [
    { shipmentId: "a", cancelled: false, leftBehind: false },
    { shipmentId: "b", cancelled: true, leftBehind: false },
    { shipmentId: "c", cancelled: false, leftBehind: true },
    { shipmentId: "d", cancelled: false, leftBehind: false },
  ];
  it("are all but the cancelled and the Short-shipped ones, until the user says otherwise", () => {
    expect([...tickedShipments(of, new Map())]).toEqual(["a", "d"]);
    expect([...tickedShipments(of, new Map([["c", true], ["a", false]]))]).toEqual(["c", "d"]);
  });
  it("take only an unticked shipment of the box out of the line: a Short-shipped one has its share once it is back", () => {
    expect(takenOut(of, tickedShipments(of, new Map()))).toEqual([]);
    expect(takenOut(of, tickedShipments(of, new Map([["d", false]])))).toEqual(["d"]);
  });
});

describe("onlyCancelled", () => {
  it("is a master job whose every shipment is cancelled, not one with none yet or with one Short-shipped", () => {
    expect(onlyCancelled([{ cancelled: true }, { cancelled: true }])).toBe(true);
    expect(onlyCancelled([{ cancelled: true }, { cancelled: false }])).toBe(false);
    expect(onlyCancelled([])).toBe(false);
  });
});

describe("missingWm", () => {
  it("names a ticked shipment without W/M only for a W/M split", () => {
    expect(missingWm(rows, new Set(["a", "b"]), "wm").map((r) => r.jobNumber)).toEqual(["CZ2"]);
    expect(missingWm(rows, new Set(["a", "b"]), "shipment")).toEqual([]);
  });

  it("ignores an unticked shipment without W/M", () => {
    expect(missingWm(rows, new Set(["a", "c"]), "wm")).toEqual([]);
  });
});

describe("splitMethodOptions", () => {
  it("names what an air master job is split by", () => {
    expect(splitMethodOptions(splitWeightWords(false)).map((o) => o.label)).toEqual(["By W/M (freight tons)", "Per shipment (equal parts)"]);
    expect(splitMethodOptions(splitWeightWords(true)).map((o) => o.label)).toEqual(["By chargeable weight", "Per shipment (equal parts)"]);
  });
});

const line = (id: string, over: Partial<interfaces.MasterJobInvoiceLine> = {}): interfaces.MasterJobInvoiceLine => ({
  id, description: "", vendor: "MSC", est: "1000.00", estCurrency: "EUR", real: null, realCurrency: "EUR", splitMethod: "wm", inSplit: true, excludedShipmentIds: [], containerNumber: "", ...over,
});
const part = (shipmentId: string, amount: string | null, over: Partial<interfaces.MasterJobInvoicePart> = {}): interfaces.MasterJobInvoicePart => ({
  shipmentId, amount, billed: false, byTrucking: false, own: [], ...over,
});

describe("the lines an invoice for the whole master job may go onto", () => {
  it("are told apart by what they say and cost, with a new line last", () => {
    expect(ontoOptions([line("a"), line("b", { description: "THC part", real: "480.00", est: null }), line("c", { vendor: "", est: null })])).toEqual([
      { value: "a", label: "MSC · estimate 1,000.00 EUR" },
      { value: "b", label: "THC part · real cost 480.00 EUR, no invoice number" },
      { value: "c", label: "Line without a description · no amount yet" },
      { value: "", label: "A new line" },
    ]);
  });
});

describe("what is said before an invoice goes onto a master job's line", () => {
  const notes = (over: Partial<Parameters<typeof ontoNotes>[0]> = {}, asked: Partial<Parameters<typeof ontoNotes>[1]> = {}) =>
    ontoNotes(
      { lines: [line("a")], ontoLineId: "a", choose: false, parts: [part("s1", "600.00"), part("s2", "600.00")], ...over },
      { total: 1200, currency: "EUR", splitMethod: "wm", excluded: new Set(), cancelled: new Set(), words: splitWeightWords(false), jobOf: (id) => id.toUpperCase(), ...asked },
    );

  it("is nothing when it goes onto its estimate and out to the shipments, or while the line is to be chosen", () => {
    expect(notes()).toEqual([]);
    expect(notes({ lines: [], ontoLineId: null })).toEqual([]);
    expect(notes({ choose: true, ontoLineId: null, lines: [line("a", { real: "5.00" })] })).toEqual([]);
  });

  it("is that a real cost typed there is replaced, and that the line is split another way", () => {
    expect(notes({ lines: [line("a", { real: "1180.00", splitMethod: "shipment", excludedShipmentIds: ["s2"] })] })).toEqual([
      expect.stringContaining("1,180.00 EUR, typed without an invoice number, is replaced"),
      "The line was split per shipment: it is split by W/M from now on.",
      expect.stringMatching(/^S2 was taken out .* it gets a part again\.$/),
    ]);
    // Left out here too: nothing changes.
    expect(notes({ lines: [line("a", { excludedShipmentIds: ["s2"] })] }, { excluded: new Set(["s2"]) })).toEqual([]);
    // Short-shipped: it gets no part and stays out of the line, so nothing is said of it.
    expect(notes({ lines: [line("a", { excludedShipmentIds: ["s2"] })], parts: [part("s2", null, { leftBehind: true })] }).join()).not.toContain("S2 was taken out");
  });

  it("is that the cost stays on the master job when all its shipments are cancelled, and a billed one keeps its part", () => {
    const cancelled = new Set(["s1", "s2"]);
    const STAYS = "stays on the master job: all its shipments are cancelled, and a cancelled one gets no part.";
    // Taken out of the line by hand or of one container: neither changes anything for a cancelled one.
    const on = { lines: [line("a", { excludedShipmentIds: ["s2"], containerNumber: "MSKU1234565" })] };
    expect(notes({ ...on, parts: [part("s1", null), part("s2", null)] }, { cancelled })).toEqual([`1,200.00 EUR of it ${STAYS}`]);
    expect(notes({ parts: [part("s1", "200.00", { billed: true }), part("s2", null)] }, { cancelled })).toEqual([`1,000.00 EUR of it ${STAYS}`]);
    expect(notes({ parts: [part("s1", "1200.00"), part("s2", null)] }, { cancelled: new Set(["s2"]) })).toEqual([]);
  });

  it("is that a line of one container goes to the shipments in it only", () => {
    expect(notes({ lines: [line("a", { containerNumber: "MSKU1234565" })], ontoLineId: "a" }).join()).toContain("cost of container MSKU1234565");
  });

  it("is another estimate of the charge that keeps counting", () => {
    expect(notes({ lines: [line("a"), line("b", { est: "400.00" }), line("typed", { real: "5.00" })] })).toEqual([expect.stringMatching(/^Another estimate of this charge stays .*\(400\.00 EUR\) and counts/)]);
    expect(notes({ lines: [line("a"), line("b")], ontoLineId: null })).toEqual([expect.stringMatching(/^2 other estimates of this charge stay/)]);
  });

  it("is what reaches no shipment, or is over the invoice", () => {
    expect(notes({ parts: [] })).toEqual([]);
    expect(notes({ parts: [part("s1", "600.00"), part("s2", null, { byTrucking: true })] })).toEqual([expect.stringMatching(/^600\.00 EUR of it goes to no shipment/)]);
    expect(notes({ parts: [part("s1", "1250.00", { billed: true }), part("s2", null)] })).toEqual([expect.stringMatching(/^The shipments come to 50\.00 EUR more/)]);
    expect(notes({ lines: [line("a", { inSplit: false })], parts: [part("s1", null), part("s2", null)] })).toEqual([expect.stringMatching(/^The line is out of the split/)]);
  });
});

describe("the shipments' parts of it", () => {
  const own = [{ realAmount: "300.00", realCurrency: "EUR", invoiceNumber: "" }];

  it("stand beside a real cost of the shipment's own, unless it gets no new part", () => {
    expect(withOwnCost([part("s1", "1.00", { own }), part("s2", "1.00"), part("s3", null, { own }), part("s4", "1.00", { own, billed: true })])).toEqual(["s1"]);
  });

  it("wait for the split while one is not billed", () => {
    expect(waitsForSplit([part("s1", "1.00", { billed: true }), part("s2", "1.00")])).toBe(true);
    expect(waitsForSplit([part("s1", "1.00", { billed: true }), part("s2", null)])).toBe(false);
  });
});
