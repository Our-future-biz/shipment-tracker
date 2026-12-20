import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, inTx } from "../../db/db";
import { haulierInvoiceRepository } from "../../repositories/haulierInvoice.repository";
import { truckingHaulierInvoiceTable, type NewTruckingHaulierInvoiceRecord } from "../../schemas/haulierInvoice.schema";

// Haulier invoices against the trucking database (review of system-26): a gross total rounded on the paper is saved as
// printed (migration 0039), and "Entered in Pohoda by hand" never writes over an export that filed the document.
// Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/haulierInvoice.db.test.ts).

let seq = 0;
const values = (companyId: string, over: Partial<NewTruckingHaulierInvoiceRecord> = {}): NewTruckingHaulierInvoiceRecord => ({
  companyId,
  haulierCustomerId: randomUUID(),
  invoiceNumber: `FV ${++seq}`,
  invoiceNumberKey: `FV${seq}`,
  issueDate: "2026-11-10",
  currency: "CZK",
  totalNet: 10_000,
  vatAmount: 2_100,
  totalGross: 12_100,
  bankAccount: "19-2000145399/0800",
  status: "NEEDS_APPROVAL",
  ...over,
});
const insert = (v: NewTruckingHaulierInvoiceRecord) => inTx((tx) => haulierInvoiceRepository.insert(tx, v, []));
const read = async (id: string) => (await db.select().from(truckingHaulierInvoiceTable).where(eq(truckingHaulierInvoiceTable.id, id)))[0]!;

describe("a haulier invoice's gross total", () => {
  it("is saved as printed when the paper rounds it to whole crowns (up to 50 haléř off net + VAT), and refused beyond", async () => {
    const company = randomUUID();
    const rounded = await insert(values(company, { totalNet: 10_000, vatAmount: 2_100.4, totalGross: 12_100 }));
    expect(await read(rounded.invoice.id)).toMatchObject({ totalNet: 10_000, vatAmount: 2_100.4, totalGross: 12_100 });
    // 50 haléř off, either way: as printed.
    const half = await insert(values(company, { totalNet: 10_000, vatAmount: 2_100.5, totalGross: 12_100 }));
    expect((await read(half.invoice.id)).totalGross).toBe(12_100);
    await expect(insert(values(company, { totalNet: 10_000, vatAmount: 2_100, totalGross: 12_100.5 }))).resolves.toBeTruthy();
    // 51 haléř off is no rounding.
    await expect(insert(values(company, { totalNet: 10_000, vatAmount: 2_100.49, totalGross: 12_101 }))).rejects.toThrow();
    await expect(insert(values(company, { totalNet: 10_000, vatAmount: 2_100, totalGross: 12_099.49 }))).rejects.toThrow();
  });
});

describe("Entered in Pohoda by hand", () => {
  it("is never set on a document an export filed, and taken back only while it is the mark", async () => {
    const company = randomUUID();
    const approved = { status: "APPROVED" as const, approvedAt: new Date(), approvedBy: "Jana" };
    const filed = (await insert(values(company, approved))).invoice;
    const exportId = randomUUID();
    const at = new Date("2026-11-30T08:00:00Z");
    await inTx((tx) =>
      haulierInvoiceRepository.recordPohodaExport(
        tx,
        { id: exportId, companyId: company, fromDate: "2026-11-01", toDate: "2026-11-30", documents: 1, invoiceIds: [filed.id], fileName: "x.xml", fileSha256: "0".repeat(64), fileBase64: "" },
        [filed.id],
        at,
        [filed.id],
      ),
    );
    // The export gave it no new version: the version read before it is still the row's.
    expect((await read(filed.id)).version).toBe(filed.version);
    expect(await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, company, filed.id, filed.version, { by: "Jana", reason: "Booked by hand" }))).toBeNull();
    expect(await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, company, filed.id, filed.version, null))).toBeNull();
    expect(await read(filed.id)).toMatchObject({ pohodaExportId: exportId, pohodaExportedAt: at, pohodaByHandBy: null });

    const byHand = (await insert(values(company, approved))).invoice;
    const marked = await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, company, byHand.id, byHand.version, { by: "Jana", reason: "Booked by hand" }));
    expect(marked).toMatchObject({ pohodaByHandBy: "Jana", pohodaByHandReason: "Booked by hand", version: byHand.version + 1 });
    expect(marked!.pohodaExportedAt).not.toBeNull();
    // Another company's, or the version before, is not written.
    expect(await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, randomUUID(), byHand.id, marked!.version, null))).toBeNull();
    expect(await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, company, byHand.id, byHand.version, null))).toBeNull();
    const back = await inTx((tx) => haulierInvoiceRepository.setPohodaByHand(tx, company, byHand.id, marked!.version, null));
    expect(back).toMatchObject({ pohodaExportedAt: null, pohodaByHandBy: null, version: marked!.version + 1 });
  });
});

describe("payments read back from the bank (Owl Council 4, step 8)", () => {
  it("hands over what waits, what was noted as paid lately and what the entries paid - each once, the company's own only", async () => {
    const company = randomUUID();
    const approved = { status: "APPROVED" as const, approvedAt: new Date(), approvedBy: "Jana" };
    const [entryId, otherEntry] = [randomUUID(), randomUUID()];
    const make = async (over: Partial<NewTruckingHaulierInvoiceRecord>, c = company) => (await insert(values(c, over))).invoice.id;
    const toPay = await make(approved);
    const open = await make({});
    const byHand = await make({ ...approved, paidOn: "2026-11-20" });
    const noted = await make({ ...approved, paidOn: "2026-11-21", paidBankEntryId: entryId });
    // Noted from the bank long ago by an entry asked about: still that entry's.
    const notedLongAgo = await make({ ...approved, paidOn: "2026-10-01", paidBankEntryId: entryId });
    await make({ ...approved, paidOn: "2026-11-01" });
    const otherLongAgo = await make({ ...approved, paidOn: "2026-11-01", paidBankEntryId: otherEntry });
    // Paid lately from another entry (review of system-29): an entry paying it again is to be seen.
    const fromBank = await make({ ...approved, paidOn: "2026-11-19", paidBankEntryId: otherEntry, paidBankText: "Bank statement october.xml" });
    await make({ status: "REJECTED", rejectedAt: new Date() });
    await make(approved, randomUUID());
    const ids = async (entries: string[]) => (await haulierInvoiceRepository.forBank(company, entries, "2026-11-10", 100)).map((r) => r.id);
    expect((await ids([entryId])).slice(0, 2).sort()).toEqual([noted, notedLongAgo].sort());
    expect((await ids([entryId])).slice(2)).toEqual([toPay, open, byHand, fromBank]);
    // Asked about no entry: what the entry paid lately is one paid from the bank like any other, once.
    expect(await ids([])).toEqual([toPay, open, noted, byHand, fromBank]);
    const ofOther = await ids([otherEntry]);
    expect(ofOther.slice(0, 2).sort()).toEqual([otherLongAgo, fromBank].sort());
    expect(ofOther.slice(2)).toEqual([toPay, open, noted, byHand]);
    expect((await inTx((tx) => haulierInvoiceRepository.lockBankEntry(tx, company, entryId))).map((r) => r.id).sort()).toEqual([noted, notedLongAgo].sort());
    expect(await inTx((tx) => haulierInvoiceRepository.lockBankEntry(tx, randomUUID(), entryId))).toEqual([]);
  });

  // Re-review of system-29: a second payment of a document paid from the bank long ago is seen, by its symbol and payee.
  it("hands the documents paid from a bank entry by the symbol the payments name, paid to their accounts or any for those with none, whenever paid", async () => {
    const company = randomUUID();
    const approved = { status: "APPROVED" as const, approvedAt: new Date(), approvedBy: "Jana" };
    const numbered = (invoiceNumber: string) => ({ invoiceNumber, invoiceNumberKey: invoiceNumber.replace(/\s+/g, "").toUpperCase() });
    const make = async (over: Partial<NewTruckingHaulierInvoiceRecord>, c = company) => (await insert(values(c, { ...approved, ...over }))).invoice.id;
    const [alfa, beta] = ["19-2000145399/0800", "2000145399/0800"];
    const longAgo = await make({ ...numbered("FV 2026/0400"), bankAccount: alfa, paidOn: "2025-03-10", paidBankEntryId: randomUUID() });
    const zeros = await make({ ...numbered("DB-000077"), bankAccount: beta, paidOn: "2026-11-19", paidBankEntryId: randomUUID() });
    // By hand, not paid, deleted, or another company's: never.
    await make({ ...numbered("FV 2026/0400"), bankAccount: alfa, paidOn: "2026-11-01" });
    await make({ ...numbered("FV 2026/0400"), bankAccount: alfa });
    const gone = await make({ ...numbered("FV 2026/0400"), bankAccount: alfa, paidOn: "2026-11-02", paidBankEntryId: randomUUID() });
    await db.update(truckingHaulierInvoiceTable).set({ deletedAt: new Date() }).where(eq(truckingHaulierInvoiceTable.id, gone));
    await make({ ...numbered("FV 2026/0400"), bankAccount: alfa, paidOn: "2026-11-03", paidBankEntryId: randomUUID() }, randomUUID());
    const ids = async (names: { accounts: string[]; symbols: string[]; anyPayee: string[] }) => (await haulierInvoiceRepository.paidFromBankNamed(company, names, 100)).map((r) => r.id);
    expect(await ids({ accounts: [alfa], symbols: ["20260400"], anyPayee: [] })).toEqual([longAgo]);
    // Paid to another account: not this payment's.
    expect(await ids({ accounts: [beta], symbols: ["20260400"], anyPayee: [] })).toEqual([]);
    // No account on the payment: by the symbol alone (the matcher compares the haulier's name).
    expect(await ids({ accounts: [], symbols: [], anyPayee: ["20260400"] })).toEqual([longAgo]);
    // The symbol without its leading zeros; the newest paid first.
    expect(await ids({ accounts: [alfa, beta], symbols: ["20260400", "77"], anyPayee: [] })).toEqual([zeros, longAgo]);
    expect(await ids({ accounts: [alfa], symbols: ["2026040"], anyPayee: ["7"] })).toEqual([]);
    expect(await ids({ accounts: [], symbols: [], anyPayee: [] })).toEqual([]);
  });

  it("never keeps a bank entry on an invoice that is not paid", async () => {
    await expect(insert(values(randomUUID(), { paidBankEntryId: randomUUID() }))).rejects.toThrow();
  });
});
