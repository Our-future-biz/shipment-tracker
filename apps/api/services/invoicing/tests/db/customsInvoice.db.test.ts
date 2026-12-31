import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// The customs invoicing against the database (repositories/customsInvoice): a new line goes after the last one, a write's
// check sees the row as another person's save left it, and a number is found on other shipments of the company only.
// Each test works in a company and shipment of its own. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test
// services/invoicing/tests/db).

import { customsInvoiceLineRepository, customsInvoiceRepository } from "../../repositories/customsInvoice.repository";

const ids = () => ({ companyId: randomUUID(), shipmentId: randomUUID() });
const fine = () => {};
const refuse = () => {
  throw new Error("refused");
};

describe("customs invoice lines", () => {
  it("puts a new line after the last one, also once earlier ones were deleted (CU30-1447)", async () => {
    const { companyId, shipmentId } = ids();
    const add = (category: string) => customsInvoiceLineRepository.addLine(companyId, { shipmentId, category });
    const first = await add("A");
    const second = await add("B");
    await add("C");
    await customsInvoiceLineRepository.softDeleteLine(first.id, companyId, shipmentId);
    await customsInvoiceLineRepository.softDeleteLine(second.id, companyId, shipmentId);
    await add("D");
    const lines = await customsInvoiceLineRepository.listLines(shipmentId, companyId);
    expect(lines.map((l) => [l.category, l.sortOrder])).toEqual([["C", 2], ["D", 3]]);
  });

  it("shows a write the line as it is by then, and leaves it when the write is refused", async () => {
    const { companyId, shipmentId } = ids();
    const line = await customsInvoiceLineRepository.addLine(companyId, { shipmentId, category: "Duty", value: "100.00" });
    const seen: (string | null)[] = [];
    // Two at once: the second waits for the first and sees its value.
    await Promise.all(
      ["110.00", "120.00"].map((value) => customsInvoiceLineRepository.updateLine(line.id, companyId, shipmentId, { value }, (now) => void seen.push(now.value))),
    );
    expect(seen[0]).toBe("100.00");
    expect(["110.00", "120.00"]).toContain(seen[1]);
    await expect(customsInvoiceLineRepository.updateLine(line.id, companyId, shipmentId, { value: "1.00" }, refuse)).rejects.toThrow("refused");
    const [after] = await customsInvoiceLineRepository.listLines(shipmentId, companyId);
    expect(after!.value).not.toBe("1.00");
  });

  it("does not find a line of another company or shipment", async () => {
    const { companyId, shipmentId } = ids();
    const line = await customsInvoiceLineRepository.addLine(companyId, { shipmentId });
    const check = vi.fn();
    expect(await customsInvoiceLineRepository.updateLine(line.id, randomUUID(), shipmentId, { value: "1.00" }, check)).toBeNull();
    expect(await customsInvoiceLineRepository.updateLine(line.id, companyId, randomUUID(), { value: "1.00" }, check)).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });
});

describe("the issued customs invoice number", () => {
  it("shows two first saves at once each other", async () => {
    const { companyId, shipmentId } = ids();
    const seen: string[] = [];
    await Promise.all(["FV-1", "FV-2"].map((n) => customsInvoiceRepository.upsertInvoice(shipmentId, companyId, n, (now) => void seen.push(now))));
    expect(seen[0]).toBe("");
    expect(["FV-1", "FV-2"]).toContain(seen[1]);
  });

  it("is blank again after the shipment's rows were deleted, and nothing stays of a refused first save", async () => {
    const { companyId, shipmentId } = ids();
    await expect(customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "FV-1", refuse)).rejects.toThrow("refused");
    expect(await customsInvoiceRepository.getInvoice(shipmentId, companyId)).toBeNull();
    await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "FV-1", fine);
    await customsInvoiceRepository.softDeleteForShipment(shipmentId, companyId);
    const check = vi.fn();
    expect((await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "FV-2", check)).issuedInvoiceNumber).toBe("FV-2");
    expect(check).toHaveBeenCalledWith("");
  });

  it("is found on the company's other shipments, however it was typed", async () => {
    const { companyId, shipmentId } = ids();
    const other = randomUUID();
    await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "FV 2026/1", fine);
    await customsInvoiceRepository.upsertInvoice(other, companyId, "fv2026/1", fine);
    await customsInvoiceRepository.upsertInvoice(randomUUID(), randomUUID(), "FV2026/1", fine);
    expect(await customsInvoiceRepository.othersWithNumber(shipmentId, companyId, "FV2026/1")).toEqual([other]);
  });

  it("keeps the rate it was issued at until the number is taken off, and a picked currency", async () => {
    const { companyId, shipmentId } = ids();
    const save = (number: string, fxDate: string) => customsInvoiceRepository.upsertInvoice(shipmentId, companyId, number, fine, { currency: "EUR", fxDate, roePct: "102.5" });
    const now = async () => customsInvoiceRepository.getInvoice(shipmentId, companyId);
    await save("FV-1", "2026-12-10");
    expect(await now()).toMatchObject({ currency: "EUR", fxDate: "2026-12-10", roePct: "102.500" });
    await save("FV-2", "2026-12-20");
    expect(await now()).toMatchObject({ issuedInvoiceNumber: "FV-2", fxDate: "2026-12-10" });
    const check = vi.fn();
    await customsInvoiceRepository.setCurrency(shipmentId, companyId, "CZK", check);
    expect(check).toHaveBeenCalledWith("EUR");
    await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "", fine);
    expect(await now()).toMatchObject({ issuedInvoiceNumber: "", currency: "CZK", fxDate: null, roePct: null });
    await save("FV-3", "2026-12-20");
    expect(await now()).toMatchObject({ currency: "CZK", fxDate: "2026-12-20" });
    await expect(customsInvoiceRepository.setCurrency(shipmentId, companyId, "USD", refuse)).rejects.toThrow("refused");
    // A picked currency stays when the number is taken off.
    await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "", fine);
    expect(await now()).toMatchObject({ currency: "CZK", fxDate: null });
    // Another company's row of the same shipment is its own; a deleted one starts anew.
    expect(await customsInvoiceRepository.getInvoice(shipmentId, randomUUID())).toBeNull();
    await customsInvoiceRepository.softDeleteForShipment(shipmentId, companyId);
    await customsInvoiceRepository.setCurrency(shipmentId, companyId, "USD", fine);
    expect(await now()).toMatchObject({ issuedInvoiceNumber: "", currency: "USD", fxDate: null });
  });

  it("lets go of a currency nobody picked when the number is taken off", async () => {
    const { companyId, shipmentId } = ids();
    const save = (number: string, currency: string) => customsInvoiceRepository.upsertInvoice(shipmentId, companyId, number, fine, { currency, fxDate: "2026-12-10", roePct: "0" });
    await save("FV-1", "EUR");
    // The number corrected is still the same invoice.
    await save("FV-2", "CZK");
    expect(await customsInvoiceRepository.getInvoice(shipmentId, companyId)).toMatchObject({ currency: "EUR" });
    expect(await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "", fine)).toMatchObject({ currency: "", fxDate: null });
    // The job bills in another currency by now: the next number takes that one.
    expect(await save("FV-3", "CZK")).toMatchObject({ currency: "CZK" });
    // Picked while the invoice has its number: a choice from then on.
    await customsInvoiceRepository.setCurrency(shipmentId, companyId, "USD", fine);
    expect(await customsInvoiceRepository.upsertInvoice(shipmentId, companyId, "", fine)).toMatchObject({ currency: "USD" });
  });
});
