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
  it("hands over what waits, what was noted as paid by hand lately, what the payments name and what the entries paid - each once, the company's own only", async () => {
    const company = randomUUID();
    const approved = { status: "APPROVED" as const, approvedAt: new Date(), approvedBy: "Jana" };
    const [entryId, otherEntry] = [randomUUID(), randomUUID()];
    const make = async (over: Partial<NewTruckingHaulierInvoiceRecord>, c = company) => (await insert(values(c, over))).invoice.id;
    const numbered = (invoiceNumber: string) => ({ invoiceNumber, invoiceNumberKey: invoiceNumber.replace(/\s+/g, "").toUpperCase() });
    const toPay = await make(approved);
    const open = await make({});
    const byHand = await make({ ...approved, paidOn: "2026-11-20" });
    const noted = await make({ ...approved, paidOn: "2026-11-21", paidBankEntryId: entryId });
    // Noted from the bank long ago by an entry asked about: still that entry's.
    const notedLongAgo = await make({ ...approved, paidOn: "2026-10-01", paidBankEntryId: entryId });
    // Paid by hand long before the window: no entry of this statement is its payment.
    await make({ ...approved, paidOn: "2026-11-01" });
    // Paid from another entry long ago, and lately (re-review of system-29): an entry that names one pays it again,
    // whenever the first payment was.
    const otherLongAgo = await make({ ...approved, ...numbered("FV 2026/0123"), paidOn: "2026-10-01", paidBankEntryId: otherEntry });
    const fromBank = await make({ ...approved, ...numbered("fv-2026/0400"), paidOn: "2026-11-19", paidBankEntryId: otherEntry, paidBankText: "Bank statement october.xml" });
    const zeros = await make({ ...approved, ...numbered("DB-000077"), paidOn: "2025-06-30", paidBankEntryId: otherEntry });
    await make({ status: "REJECTED", rejectedAt: new Date() });
    await make(approved, randomUUID());
    await make({ ...approved, ...numbered("FV 2026/0400"), paidOn: "2026-11-19", paidBankEntryId: otherEntry }, randomUUID());
    const none = { numberEnds: [], symbols: [] };
    const ids = async (entries: string[], names: { numberEnds: string[]; symbols: string[] } = none) =>
      (await haulierInvoiceRepository.forBank(company, entries, "2026-11-10", 100, names)).map((r) => r.id);
    expect((await ids([entryId])).slice(0, 2).sort()).toEqual([noted, notedLongAgo].sort());
    // Paid from another entry and named by nothing: not handed, whenever it was paid.
    expect((await ids([entryId])).slice(2)).toEqual([toPay, open, byHand]);
    // Named by a number's last six characters (as compared: capitals and digits), or by a symbol without its zeros.
    expect((await ids([entryId], { numberEnds: ["260400"], symbols: [] })).slice(2)).toEqual([toPay, open, byHand, fromBank]);
    expect((await ids([entryId], { numberEnds: [], symbols: ["20260123"] })).slice(2)).toEqual([toPay, open, byHand, otherLongAgo]);
    expect((await ids([entryId], { numberEnds: ["000077"], symbols: [] })).slice(2)).toEqual([toPay, open, byHand, zeros]);
    expect((await ids([entryId], { numberEnds: [], symbols: ["77"] })).slice(2)).toEqual([toPay, open, byHand, zeros]);
    expect((await ids([entryId], { numberEnds: ["260400", "000077"], symbols: ["20260123"] })).slice(2)).toEqual([toPay, open, byHand, fromBank, otherLongAgo, zeros]);
    // Another piece or symbol names none of them.
    expect((await ids([entryId], { numberEnds: ["260401", "FV2026"], symbols: ["2026012", "7"] })).slice(2)).toEqual([toPay, open, byHand]);
    // Asked about no entry: what the entry paid is one paid from the bank like any other, handed once named.
    expect(await ids([])).toEqual([toPay, open, byHand]);
    // Paid by the entry asked about: read as that entry's, once, also when named.
    const ofOther = await ids([otherEntry], { numberEnds: ["260400"], symbols: ["20260123"] });
    expect(ofOther.slice(0, 3).sort()).toEqual([otherLongAgo, fromBank, zeros].sort());
    expect(ofOther.slice(3)).toEqual([toPay, open, byHand]);
    expect((await inTx((tx) => haulierInvoiceRepository.lockBankEntry(tx, company, entryId))).map((r) => r.id).sort()).toEqual([noted, notedLongAgo].sort());
    expect(await inTx((tx) => haulierInvoiceRepository.lockBankEntry(tx, randomUUID(), entryId))).toEqual([]);
  });

  it("never keeps a bank entry on an invoice that is not paid", async () => {
    await expect(insert(values(randomUUID(), { paidBankEntryId: randomUUID() }))).rejects.toThrow();
  });
});
