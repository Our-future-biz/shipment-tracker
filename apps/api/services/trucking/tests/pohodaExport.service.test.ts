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
const store = vi.hoisted(() => ({
  invoices: [] as unknown[],
  /** Approved, never exported, with a DUZP before the period (Test Council S11-04) */
  earlier: [] as unknown[],
  exports: [] as Record<string, unknown>[],
  marked: [] as string[],
  /** Documents another export marked between this export's read and its record (Test Council S11-14) */
  takenMeanwhile: [] as string[],
  /** The hauliers' sanctions screening by id (Test Council S10-02); none = clear */
  screenings: new Map<string, string>(),
}));
vi.mock("../services/screeningRead", () => ({ screeningsOf: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, store.screenings.get(id) ?? "clear"]))) }));
vi.mock("../repositories/haulierInvoice.repository", () => ({
  haulierInvoiceRepository: {
    approvedForExport: vi.fn(async () => store.invoices),
    approvedNotExported: vi.fn(async (_c: string, before: string | null) => (before ? store.earlier : [...store.earlier, ...store.invoices.filter((s) => !(s as { invoice: { pohodaExportedAt: unknown } }).invoice.pohodaExportedAt)])),
    recordPohodaExport: vi.fn(async (_tx: unknown, row: Record<string, unknown>, ids: string[], _at: Date, firstTime: string[] = []) => {
      store.exports.push(row);
      store.marked.push(...ids);
      // As the database answers: how many of the first-time documents were still "not exported" (Test Council S11-14).
      return firstTime.filter((id) => !store.takenMeanwhile.includes(id)).length;
    }),
    pohodaExports: vi.fn(async () => store.exports.map((e) => ({ ...e, createdAt: new Date("2026-11-27T10:00:00Z") }))),
    pohodaExport: vi.fn(async (_c: string, id: string) => store.exports.find((e) => e.id === id) ?? null),
  },
}));

import { exportToPohoda, notInPohoda, pohodaExportFile, pohodaExports } from "../services/pohodaExport.service";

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
  store.earlier = [];
  store.exports = [];
  store.marked = [];
  store.takenMeanwhile = [];
  store.screenings.clear();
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

  // Test Council S11-14: two managers export the same month within a second, or one double-clicks.
  it("makes no second file when another export took the same documents in the same moment", async () => {
    store.invoices = [invoice()];
    store.takenMeanwhile = ["0e5c7b1a-0000-4000-8000-000000000001"];
    await expect(exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({
      code: "aborted",
      message: expect.stringContaining("Another export to Pohoda took some of these documents in the same moment"),
    });
    // Asked for on purpose ("put in again"), the same document is carried without the guard.
    store.invoices = [invoice({ pohodaExportedAt: new Date("2026-11-25T09:00:00Z") })];
    await expect(exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30", includeExported: true })).resolves.toMatchObject({ documents: 1 });
  });

  // Test Council S11-04: approved on 12 November with a DUZP of 28 October, after October's file was made.
  it("takes in a document approved after its month was exported, says so, and lists what is in no export yet", async () => {
    const late = invoice({ id: "0e5c7b1a-0000-4000-8000-000000000009", invoiceNumber: "FV 2026/233", issueDate: "2026-10-29", duzp: "2026-10-28" });
    store.invoices = [invoice()];
    store.earlier = [late];
    expect(await notInPohoda(manager as never)).toEqual({
      documents: [
        { id: "0e5c7b1a-0000-4000-8000-000000000009", invoiceNumber: "FV 2026/233", haulierName: "Bravo Trans s.r.o.", kind: "INVOICE", day: "2026-10-28" },
        { id: "0e5c7b1a-0000-4000-8000-000000000001", invoiceNumber: "FV 118", haulierName: "Bravo Trans s.r.o.", kind: "INVOICE", day: "2026-11-19" },
      ],
      truncated: false,
    });
    await expect(notInPohoda(user as never)).rejects.toMatchObject({ code: "permission_denied" });

    const out = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" });
    expect(out).toMatchObject({ documents: 2, earlier: 1 });
    expect(out.warnings).toEqual([expect.stringContaining("Approved after their month was exported, and in this file now (DUZP before 1. 11. 2026): FV 2026/233")]);
    expect(store.marked).toContain("0e5c7b1a-0000-4000-8000-000000000009");
    expect(Buffer.from(out.contentBase64, "base64").toString("latin1")).toContain("<inv:dateTax>2026-10-28</inv:dateTax>");

    // Left out when the manager unticks it; and alone in a period with nothing else approved.
    store.marked = [];
    const without = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30", includeEarlier: false });
    expect(without).toMatchObject({ documents: 1, earlier: 0, warnings: [] });
    store.invoices = [];
    expect(await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" })).toMatchObject({ documents: 1, earlier: 1 });
  });

  // Test Council S10-02: a hit found after the approval; the received invoice is still booked.
  it("marks an unpaid invoice of a haulier the sanctions screening found, and warns; a paid one and a credit note are not marked", async () => {
    store.screenings.set("h1", "possible_match");
    store.invoices = [
      invoice(),
      invoice({ id: "0e5c7b1a-0000-4000-8000-000000000004", invoiceNumber: "FV 121", paidOn: "2026-11-25" }),
      invoice({ id: "0e5c7b1a-0000-4000-8000-000000000005", invoiceNumber: "DOB 3", kind: "CREDIT_NOTE", creditsInvoiceNumber: "FV 118" }),
    ];
    const out = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30" });
    expect(out.documents).toBe(3);
    expect(out.warnings).toEqual([expect.stringMatching(/^Do not pay: the haulier's sanctions screening found a match or a possible match - FV 118 \(Bravo Trans s\.r\.o\.\)\. In the file each is marked/)]);
    const xml = Buffer.from(out.contentBase64, "base64").toString("latin1");
    expect(xml.match(/<inv:intNote>NEPLATIT/g)).toHaveLength(1);
    expect(xml).toMatch(/<inv:intNote>NEPLATIT . sank.n. kontrola; Faktura dopravce FV 118 /);

    // A screening that cannot be read: nothing is marked, the manager is told to look.
    store.screenings.set("h1", "unread");
    store.marked = [];
    const unread = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30", includeExported: true });
    expect(Buffer.from(unread.contentBase64, "base64").toString("latin1")).not.toContain("NEPLATIT");
    expect(unread.warnings).toEqual([expect.stringContaining("The sanctions screening could not be read just now for Bravo Trans s.r.o.")]);
  });

  // Review 3 R3A-3.
  it("never carries a document entered in Pohoda by hand, and keeps what the file could not take on the export's record", async () => {
    const byHand = invoice({ id: "0e5c7b1a-0000-4000-8000-000000000006", invoiceNumber: "FV 130", pohodaExportedAt: new Date("2026-11-26T09:00:00Z"), pohodaByHandBy: "Jana Nováková" });
    const broken = invoice({ id: "0e5c7b1a-0000-4000-8000-000000000007", invoiceNumber: "FV 131", totalNet: 9_300, vatAmount: 1_953, totalGross: 11_253 });
    store.invoices = [invoice(), byHand, broken];
    const out = await exportToPohoda(manager as never, { from: "2026-11-01", to: "2026-11-30", includeExported: true });
    expect(out.documents).toBe(1);
    expect(store.marked).toEqual(["0e5c7b1a-0000-4000-8000-000000000001"]);
    const leftOut = { invoiceNumber: "FV 131", haulierName: "Bravo Trans s.r.o.", kind: "INVOICE", reason: "Not in the file: its lines do not add up to its net total. Enter it in Pohoda by hand, then mark it “Entered in Pohoda by hand” on the invoice" };
    expect(out.skipped).toEqual([expect.objectContaining({ invoiceNumber: "FV 130", reason: "Entered in Pohoda by hand on 26. 11. 2026" }), leftOut]);
    // On the record: what could not go in the file - not what was only exported or entered before.
    expect(store.exports[0]!.skipped).toEqual([leftOut]);
    expect((await pohodaExports(manager as never))[0]!.skipped).toEqual([leftOut]);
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
