import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import { AMBIGUOUS_QTY, ambiguousQty, lineSaveQueue, replacesLines, shownParts, textAfterFailure, type LineParts } from "./lineSaves";

describe("shownParts", () => {
  it("tells what the page showed of the changed parts only: a box's own value before the row's", () => {
    const row = { qty: "1.00", amount: "100.00", currency: "EUR" };
    const drawn = (f: string) => (f === "amount" ? "90.00" : undefined);
    expect(shownParts(row, drawn, { amount: "120", currency: "CZK", sortOrder: 1 }, ["qty", "amount", "currency"])).toEqual({ amount: "90.00", currency: "EUR" });
  });
});

describe("lineSaveQueue (fault 292)", () => {
  it("runs a line's saves in turn, the second on what the first left", async () => {
    const save = lineSaveQueue();
    const was: LineParts[] = [];
    let done!: () => void;
    const first = save("l1", { amount: "100.00" }, { amount: "4 999,50" }, (w) => {
      was.push(w);
      return new Promise<void>((r) => (done = r));
    });
    const second = save("l1", { amount: "100.00" }, { amount: "5000" }, async (w) => void was.push(w));
    await vi.waitFor(() => expect(was).toHaveLength(1));
    done();
    await Promise.all([first, second]);
    expect(was).toEqual([{ amount: "100.00" }, { amount: "4999.5" }]);
  });

  it("goes on from what is shown after a refusal, and once the line is idle", async () => {
    const save = lineSaveQueue();
    await expect(save("l1", { currency: "EUR" }, { currency: "CZK" }, () => Promise.reject(new Error("changed")))).rejects.toThrow("changed");
    await save("l1", { currency: "EUR" }, { currency: "USD" }, async (w) => expect(w).toEqual({ currency: "EUR" }));
    await Promise.resolve();
    await save("l1", { currency: "GBP" }, { currency: "USD" }, async (w) => expect(w).toEqual({ currency: "GBP" }));
  });
});

describe("a quantity that can be read both ways (fault 47)", () => {
  it("refuses 1,234 and takes what is clear", () => {
    expect(ambiguousQty("1,234")).toBe(AMBIGUOUS_QTY);
    for (const clear of ["1234", "1,23", "1,234.00", "0,500", "1 234"]) expect(ambiguousQty(clear)).toBeNull();
  });
});

describe("what a second copy from a quote replaces", () => {
  it("names the lines that go, and those that stay", () => {
    expect(replacesLines({ quoteNumbers: ["QCZ1"], buying: 2, buyingKept: 1, selling: 1, sellingInvoiced: 1 })).toEqual([
      "Replaced: 2 buying lines and 1 selling line copied from QCZ1.",
      "1 buying line of them keeps its real cost or supplier invoice; only the estimate goes.",
      "1 selling line already on an invoice stays: check that the customer is not billed twice.",
      "Lines typed by hand stay.",
    ]);
  });
});

describe("textAfterFailure", () => {
  const failed = (code: ErrCode) => new APIError(500, { code, message: "x", details: null });

  it("keeps typed text to be sent again when the server was not reached or could not just now", () => {
    for (const e of [new TypeError("Failed to fetch"), failed(ErrCode.Unknown), failed(ErrCode.Unavailable), failed(ErrCode.Internal)]) expect(textAfterFailure(e)).toBe("again");
  });

  it("shows the line's own text when the server refused it", () => {
    for (const code of [ErrCode.Aborted, ErrCode.FailedPrecondition, ErrCode.NotFound, ErrCode.PermissionDenied]) expect(textAfterFailure(failed(code))).toBe("stored");
  });
});
