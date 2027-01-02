import { describe, expect, it } from "vitest";
import { mayCarry, outWords, splitStatus, unevenSplit } from "./splitWords";

const amount = (over = {}) => ({ lineId: "l1", amount: "1000.00", currency: "CZK", ...over });

describe("where the shipments stand against the split", () => {
  it("reads as processed only when the parts come to the costs", () => {
    expect(splitStatus({ written: 2, inSync: true, onNobody: [], over: [] })).toMatchObject({ tone: "green", label: "Processed" });
    expect(splitStatus({ written: 2, inSync: true, onNobody: [amount()], over: [] })).toMatchObject({ tone: "amber", label: "Not all shared out" });
    expect(splitStatus({ written: 2, inSync: true, onNobody: [], over: [amount()] })).toMatchObject({ tone: "amber", label: "Over the cost" });
    // Added after every shipment was billed: nothing is written, and it is still said.
    expect(splitStatus({ written: 0, inSync: true, onNobody: [amount()], over: [] })?.label).toBe("Not all shared out");
    expect(splitStatus({ written: 0, inSync: true })).toBeNull();
  });

  it("asks for processing first while that would change something", () => {
    expect(splitStatus({ written: 2, inSync: false, onNobody: [amount()], over: [] })?.label).toBe("Changed");
    expect(splitStatus({ written: 0, inSync: false })?.label).toBe("Not processed");
  });

  it("says how much is on nobody, and how much over, by the line's name", () => {
    const words = unevenSplit({ onNobody: [amount()], over: [amount({ lineId: "l2", amount: "16.67", currency: "EUR" })] }, (id) => (id === "l1" ? "Ocean freight" : "A deleted cost"));
    expect(words.map((w) => w.what)).toEqual(["Ocean freight: 1,000.00 CZK is on no shipment.", "A deleted cost: the billed shipments carry 16.67 EUR more than it now costs."]);
    expect(unevenSplit({}, String)).toEqual([]);
  });

  it("blames no invoice when no shipment here can take the rest: crediting one would help nothing (fault 51)", () => {
    const why = (none: boolean) => unevenSplit({ onNobody: [amount()] }, () => "Other", () => none)[0]!.why;
    expect(why(false)).toMatch(/is billed and keeps the part it has.*credit an invoice/);
    expect(why(true)).not.toMatch(/billed|credit/);
    expect(why(true)).toMatch(/cancelled, Short-shipped, taken out of its split or without a weight or volume\. Link or tick one that can/);
    expect(splitStatus({ written: 2, inSync: true, onNobody: [amount()], over: [] })!.sentence).not.toMatch(/billed/);
  });

  it("asks for a shipment only, with none linked", () => {
    const why = unevenSplit({ onNobody: [amount()] }, () => "Other", () => true, true)[0]!.why;
    expect(why).toBe("No shipment is linked. Link a shipment, and process the split again.");
  });

  it("says what the billed shipments still carry of a cost taken out of the split (fault 137)", () => {
    const [words] = unevenSplit({ over: [amount({ amount: "2000.00", outOfSplit: true })] }, () => "Origin CFS handling");
    expect(words!.what).toBe("Origin CFS handling: taken out of the split, but the billed shipments still carry 2,000.00 CZK of it.");
  });
});

describe("who carries the master job's costs (owner's decision, 31 Dec 2026)", () => {
  it("is every shipment but the cancelled and the Short-shipped ones", () => {
    expect([{}, { cancelled: true }, { leftBehind: true }].map(mayCarry)).toEqual([true, false, false]);
  });

  it("says why none does", () => {
    expect(outWords([{ cancelled: true }])).toBe("cancelled");
    expect(outWords([{ leftBehind: true }])).toBe("Short-shipped");
    expect(outWords([{ cancelled: true, leftBehind: true }, { leftBehind: true }])).toBe("cancelled or Short-shipped");
  });
});
