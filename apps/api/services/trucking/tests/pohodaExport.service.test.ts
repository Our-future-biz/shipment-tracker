import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../db/db", () => ({ inTx: async (work: (tx: unknown) => unknown) => work({}) }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));
vi.mock("../services/rate.service", () => ({ eurRate: vi.fn(async () => ({ rate: 25, date: "2026-11-19" })) }));
vi.mock("../services/transportOrder.service", () => ({
  haulierOf: vi.fn(async () => ({ party: { name: "Bravo Trans s.r.o.", street: "Hlavní 5", postcode: "602 00", city: "Brno", country: "CZ", ico: "12345678", dic: "", contact: "" } })),
  ourCompany: vi.fn(async () => ({ name: "CTO", street: "", postcode: "", city: "", country: "CZ", ico: "87654321", dic: "", contact: "" })),
}));
const store = vi.hoisted(() => ({ invoices: [] as unknown[], exports: [] as Record<string, unknown>[], marked: [] as string[] }));
vi.mock("../repositories/haulierInvoice.repository", () => ({
  haulierInvoiceRepository: {
    approvedForExport: vi.fn(async () => store.invoices),
    recordPohodaExport: vi.fn(async (_tx: unknown, row: Record<string, unknown>, ids: string[]) => {
      store.exports.push(row);
      store.marked.push(...ids);
    }),
    pohodaExports: vi.fn(async () => store.exports.map((e) => ({ ...e, createdAt: new Date("2026-11-27T10:00:00Z") }))),
    pohodaExport: vi.fn(async (_c: string, id: string) => store.exports.find((e) => e.id === id) ?? null),
  },
}));

import { exportToPohoda, pohodaExportFile, pohodaExports } from "../services/pohodaExport.service";

// Approved haulier invoices to Pohoda (Owl Council 3, D13).

const manager = { userID: "u-boss", companyID: "c1", role: "manager" };
const user = { userID: "u-1", companyID: "c1", role: "user" };

const invoice = (over: Record<string, unknown> = {}, lines = [{ targetRef: "LCZ2026000001", invoiced: 9_000 }]) => ({
  invoice: {
    id: "0e5c7b1a-0000-4000-8000-000000000001",
    haulierCustomerId: "h1",
    haulierName: "Bravo Trans s.r.o.",
    invoiceNumber: "FV 118",
    kind: "INVOICE",
    creditsInvoiceNumber: null,
    issueDate: "2026-11-20",
    duzp: "2026-11-19",
    receivedOn: "2026-11-23",
    dueDate: "2026-12-23",
    currency: "CZK",
    totalNet: 9_000,
    vatAmount: 1_890,
    totalGross: 10_890,
    haulierVatId: "CZ12345678",
    pohodaExportedAt: null,
    ...over,
  },
  lines,
});

beforeEach(() => {
  store.invoices = [];
  store.exports = [];
  store.marked = [];
});

describe("exporting haulier invoices to Pohoda", () => {
  it("a manager exports the approved ones of the DUZP days; the file and the invoices it carried are recorded", async () => {
    store.invoices = [invoice(), invoice({ id: "0e5c7b1a-0000-4000-8000-000000000002", invoiceNumber: "FV 119", currency: "EUR", totalNet: 400, vatAmount: 0, totalGross: 400 }, [{ targetRef: "LCZ2026000002", invoiced: 400 }])];
    await expect(exportToPohoda(user as never, { from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(exportToPohoda(manager as never, { from: "2026-11-30", to: "2026-11-01" })).rejects.toMatchObject({ code: "invalid_argument" });
    const out = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" });
    expect(out).toMatchObject({ documents: 2, invoices: 2, creditNotes: 0, fileName: "pohoda-haulier-invoices-2026-11-01-2026-11-30.xml", skipped: [], warnings: [] });
    const xml = Buffer.from(out.contentBase64, "base64").toString("latin1");
    expect(xml).toContain('ico="87654321"');
    expect(xml).toContain("<typ:dic>CZ12345678</typ:dic>"); // the DIČ the invoice was approved with
    expect(xml).toContain("<typ:rate>25</typ:rate>");
    expect(store.marked).toEqual(["0e5c7b1a-0000-4000-8000-000000000001", "0e5c7b1a-0000-4000-8000-000000000002"]);
    expect(store.exports[0]).toMatchObject({ documents: 2, createdBy: "Jana Nováková", fileBase64: out.contentBase64 });
    // The list, and the same bytes again.
    expect(await pohodaExports(manager as never)).toEqual([expect.objectContaining({ id: out.exportId, documents: 2, by: "Jana Nováková" })]);
    expect((await pohodaExportFile(manager as never, out.exportId)).fileBase64).toBe(out.contentBase64);
    await expect(pohodaExportFile(manager as never, "not-an-id")).rejects.toMatchObject({ code: "not_found" });
  });

  it("leaves out what an earlier export carried unless asked again, and says when nothing is left", async () => {
    store.invoices = [invoice({ pohodaExportedAt: new Date("2026-11-25T09:00:00Z") })];
    await expect(exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Nothing to export") });
    const again = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30", includeExported: true });
    expect(again.documents).toBe(1);
    expect(again.warnings).toEqual([expect.stringContaining("Exported before and in this file again: FV 118")]);
  });

  it("leaves out a document whose figures do not add up, and refuses an empty period", async () => {
    store.invoices = [invoice(), invoice({ id: "0e5c7b1a-0000-4000-8000-000000000003", invoiceNumber: "FV 120", totalGross: 1 })];
    const out = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" });
    expect(out.documents).toBe(1);
    expect(out.skipped).toEqual([expect.objectContaining({ invoiceNumber: "FV 120", reason: expect.stringContaining("do not add up") })]);
    store.invoices = [];
    await expect(exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({ message: expect.stringContaining("there is nothing to export") });
  });
});
