import { beforeEach, describe, expect, it, vi } from "vitest";

// The bank statement import run for real - reading a file, the same file twice, an entry read again from another
// file, re-worked candidates, confirm over two invoices, a sum above the entry, version clashes, a double click, set
// aside - against stand-ins for its repository, Accounts Receivable (the owed invoices and noteAllocations) and users.
const repo = vi.hoisted(() => ({
  bySha: vi.fn(),
  importStatement: vi.fn(),
  list: vi.fn(),
  byId: vi.fn(),
  statusCounts: vi.fn(),
  entriesOf: vi.fn(),
  entryOf: vi.fn(),
  fileNames: vi.fn(),
  confirm: vi.fn(),
  ignore: vi.fn(),
  ignoreOutgoing: vi.fn(),
  unignoreOutgoing: vi.fn(),
  outgoingSince: vi.fn(),
  takenBack: vi.fn(),
  takenBackKinds: vi.fn(),
  paymentsBetween: vi.fn(),
  confirmedWithRest: vi.fn(),
  byKeys: vi.fn(),
  accountRead: vi.fn(),
  leaningOn: vi.fn(),
  holding: vi.fn(),
  returnsBetween: vi.fn(),
  remove: vi.fn(),
  reopen: vi.fn(),
}));
const profile = vi.hoisted(() => ({ getByCompany: vi.fn() }));
vi.mock("../../repositories/invoiceProfile.repository", () => ({ invoiceProfileRepository: profile }));
vi.mock("../../repositories/bankStatement.repository", () => ({ bankStatementRepository: repo }));
const receivables = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), prepareInvoices: vi.fn(), noteAllocations: vi.fn() }));
vi.mock("../../services/receivable.service", () => ({ receivableService: receivables }));
const followups = vi.hoisted(() => ({ deliverInvoiceFollowups: vi.fn() }));
vi.mock("../../services/invoiceFollowups.service", () => followups);
const users = vi.hoisted(() => ({ userEmailOf: vi.fn() }));
vi.mock("../../../../lib/companyUsers", () => users);
const trucking = vi.hoisted(() => ({ _internalHaulierBankDocuments: vi.fn(), _internalHaulierBankNamed: vi.fn(), _internalHaulierPaidFromBank: vi.fn() }));
vi.mock("~encore/clients", () => ({ trucking }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));

import { APIError } from "encore.dev/api";
import { bankStatementService as service } from "../../services/bankStatement.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const ST = "1a2b3c4d-0000-4000-8000-000000000001";
const ST_OLD = "1a2b3c4d-0000-4000-8000-000000000002";
const E1 = "2b3c4d5e-0000-4000-8000-000000000001";
const E2 = "2b3c4d5e-0000-4000-8000-000000000002";
const INV_A = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";
const INV_B = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6b";
const IBAN = "CZ6508000000192000145399";
const TX = { tx: true };

const manager = { userID: "u-boss", companyID: COMPANY, role: "manager" };
const clerk = { userID: "u-clerk", companyID: COMPANY, role: "user" };

const statement = (over: Record<string, unknown> = {}) => ({
  id: ST,
  createdAt: new Date("2026-11-18T08:00:00Z"),
  updatedAt: new Date("2026-11-18T08:00:00Z"),
  deletedAt: null,
  companyId: COMPANY,
  fileName: "vypis-2026-11-17.xml",
  fileSha256: "abc",
  format: "camt.053.001.02",
  statementRef: "2026-11-17-0145399",
  accountIban: IBAN,
  currency: "CZK",
  fromDate: "2026-11-17",
  toDate: "2026-11-17",
  entries: 2,
  importedByUserId: "u-boss",
  importedBy: "jana@cto.cz",
  ...over,
});

const entry = (over: Record<string, unknown> = {}) => ({
  id: E1,
  createdAt: new Date("2026-11-18T08:00:00Z"),
  updatedAt: new Date("2026-11-18T08:00:00Z"),
  deletedAt: null,
  companyId: COMPANY,
  statementId: ST,
  entryKey: `${IBAN}|20261117-48211`,
  bookingDate: "2026-11-17",
  valueDate: "2026-11-17",
  amount: "2000.00",
  currency: "CZK",
  credit: true,
  variableSymbol: "0000000031",
  constantSymbol: "0308",
  specificSymbol: "",
  endToEndId: "/VS0000000031/SS/KS0308",
  counterpartyName: "Gama Elektro a.s.",
  counterpartyAccount: "CZ5503000000000123456789",
  message: "",
  status: "proposed",
  candidates: [],
  allocations: [],
  decidedAt: null,
  decidedByUserId: null,
  decidedBy: "",
  decisionReason: "",
  version: 1,
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: INV_A,
  number: "INV2026CZ00000031-001",
  customer: "Gama Elektro a.s.",
  jobNumber: "CZ00000031",
  currency: "CZK",
  dueDate: "2026-11-20",
  leftToPay: 1210,
  status: "unpaid",
  version: 4,
  ...over,
});

const owed = (...rows: ReturnType<typeof row>[]) => receivables.list.mockResolvedValue({ rows, truncated: false });

const V02 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>M</MsgId><CreDtTm>2026-11-18T05:12:00</CreDtTm></GrpHdr>
<Stmt><Id>2026-11-17-0145399</Id><FrToDt><FrDtTm>2026-11-17T00:00:00</FrDtTm><ToDtTm>2026-11-17T23:59:59</ToDtTm></FrToDt>
<Acct><Id><IBAN>${IBAN}</IBAN></Id><Ccy>CZK</Ccy></Acct>
<Ntry><Amt Ccy="CZK">1210.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-17</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef>
<NtryDtls><TxDtls><Refs><EndToEndId>/VS0000000031/SS/KS0308</EndToEndId></Refs><RltdPties><Dbtr><Nm>Gama Elektro a.s.</Nm></Dbtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="CZK">8400.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-17</Dt></BookgDt><AcctSvcrRef>R2</AcctSvcrRef></Ntry>
<Ntry><Amt Ccy="CZK">99.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2026-11-17</Dt></BookgDt><AcctSvcrRef>R3</AcctSvcrRef></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return { code: (err as { code?: string }).code, message: (err as Error).message };
  }
  throw new Error("not refused");
};

beforeEach(() => {
  vi.resetAllMocks();
  users.userEmailOf.mockResolvedValue("jana@cto.cz");
  repo.bySha.mockResolvedValue(null);
  repo.byId.mockResolvedValue(statement());
  repo.entriesOf.mockResolvedValue([]);
  repo.fileNames.mockResolvedValue(new Map());
  repo.statusCounts.mockResolvedValue([]);
  repo.outgoingSince.mockResolvedValue([]);
  repo.paymentsBetween.mockResolvedValue([]);
  repo.confirmedWithRest.mockResolvedValue([]);
  repo.byKeys.mockResolvedValue([]);
  repo.accountRead.mockResolvedValue(false);
  repo.leaningOn.mockResolvedValue(null);
  repo.returnsBetween.mockResolvedValue([]);
  repo.holding.mockImplementation(async (_c: string, _id: string, work: (e: unknown) => Promise<unknown>) => ({ done: await work(await repo.entryOf()) }));
  profile.getByCompany.mockResolvedValue({ bankAccounts: [{ iban: IBAN, accountNumber: "" }] });
  trucking._internalHaulierBankDocuments.mockResolvedValue({ documents: [], cut: false });
  trucking._internalHaulierBankNamed.mockResolvedValue({ documents: [], cut: false });
  repo.takenBack.mockResolvedValue(new Set());
  // The kinds as the take-backs say (a test that names reversed ones sets them itself).
  repo.takenBackKinds.mockImplementation(async (c: string, ids: string[]) => ({ takenBack: await repo.takenBack(c, ids), reversed: new Set<string>() }));
  followups.deliverInvoiceFollowups.mockResolvedValue(undefined);
  owed(row());
});

describe("reading a file", () => {
  it("a manager reads it: booked entries kept, money out for the record, the credit proposed, nothing noted", async () => {
    repo.importStatement.mockImplementation(async (st: Record<string, unknown>) => ({ statement: statement({ ...st, id: ST }), added: 2 }));
    await service.importFile(manager, { fileName: " vypis.xml ", contentBase64: b64(V02) });
    const [st, rows] = repo.importStatement.mock.calls[0]!;
    expect(st).toMatchObject({ companyId: COMPANY, fileName: "vypis.xml", format: "camt.053.001.02", statementRef: "2026-11-17-0145399", accountIban: IBAN, currency: "CZK", fromDate: "2026-11-17", toDate: "2026-11-17", entries: 2, importedBy: "jana@cto.cz" });
    expect(st.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ entryKey: `${IBAN}|R1`, amount: "1210.00", credit: true, variableSymbol: "0000000031", status: "proposed" });
    expect(rows[0].candidates).toEqual([expect.objectContaining({ invoiceId: INV_A, score: 3 })]);
    expect(rows[0].candidates[0]).not.toHaveProperty("version");
    expect(rows[1]).toMatchObject({ entryKey: `${IBAN}|R2`, credit: false, status: "not_incoming", candidates: [] });
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("the same file twice is refused, saying when and by whom", async () => {
    repo.bySha.mockResolvedValue(statement({ createdAt: new Date("2026-11-17T23:30:00Z") }));
    expect(await code(service.importFile(manager, { fileName: "again.xml", contentBase64: b64(V02) }))).toEqual({ code: "already_exists", message: "This statement was read on 18.11.2026 by jana@cto.cz" });
    expect(repo.importStatement).not.toHaveBeenCalled();
  });

  it("the same file stored by someone else a moment ago is refused the same way", async () => {
    repo.bySha.mockResolvedValueOnce(null).mockResolvedValueOnce(statement({ importedBy: "petr@cto.cz" }));
    repo.importStatement.mockResolvedValue(null);
    expect((await code(service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02) }))).message).toBe("This statement was read on 18.11.2026 by petr@cto.cz");
  });

  it("a file that is not a statement is refused with what is wrong; a user may not read one", async () => {
    expect(await code(service.importFile(manager, { fileName: "a.xml", contentBase64: b64("<Document><x></Document>") }))).toEqual({
      code: "invalid_argument",
      message: "The file is not well-formed XML (line 1): </Document> closes <x>",
    });
    expect((await code(service.importFile(manager, { fileName: "a.xml", contentBase64: "%%%" }))).code).toBe("invalid_argument");
    expect((await code(service.importFile(clerk, { fileName: "a.xml", contentBase64: b64(V02) }))).code).toBe("permission_denied");
  });
});

describe("opening a statement", () => {
  it("re-works an open entry's candidates (an invoice paid meanwhile drops out) and shows an entry read first elsewhere as decided there", async () => {
    repo.entriesOf.mockResolvedValue([
      entry({ candidates: [{ invoiceId: INV_A, number: "INV2026CZ00000031-001", customer: "", jobNumber: "", leftToPay: 1210, currency: "CZK", reasons: [], score: 1 }] }),
      entry({ id: E2, statementId: ST_OLD, entryKey: `${IBAN}|R9`, status: "confirmed", allocations: [{ invoiceId: INV_B, number: "INV-B", amount: 1500, paymentId: "p-1" }], decidedBy: "petr@cto.cz", version: 2 }),
    ]);
    repo.fileNames.mockResolvedValue(new Map([[ST_OLD, "vypis-older.xml"]]));
    owed(row({ id: INV_B, jobNumber: "CZ00000099", number: "INV2026CZ00000099-001" })); // INV_A is paid now
    const d = await service.detail(manager, ST);
    expect(d.entries[0]).toMatchObject({ status: "no_match", candidates: [], firstReadIn: null });
    expect(d.entries[1]).toMatchObject({ status: "confirmed", firstReadIn: { statementId: ST_OLD, fileName: "vypis-older.xml" }, unallocated: 500, decidedBy: "petr@cto.cz" });
    expect(d.statement.counts).toMatchObject({ toDecide: 1, noMatch: 1, seenBefore: 1 });
    expect(d).toMatchObject({ canAct: true, fileKept: false, candidatesCapped: false });
  });

  it("says invoices may be missing from the candidates when the owed ones were cut, not when the settled ones were", async () => {
    repo.entriesOf.mockResolvedValue([entry()]);
    receivables.list.mockResolvedValue({ rows: [], truncated: true } as never);
    expect((await service.detail(manager, ST)).candidatesCapped).toBe(false);
    receivables.list.mockResolvedValue({ rows: [], truncated: false, owedTruncated: true } as never);
    expect((await service.detail(manager, ST)).candidatesCapped).toBe(true);
  });

  it("proposes no invoice issued after the entry was booked - a confirm would refuse it - unless on prepayment or issued again (Y2)", async () => {
    repo.entriesOf.mockResolvedValue([entry({ amount: "1210.00" })]);
    // Booked on the 17th; the invoice issued on the 18th.
    owed(row({ issueDate: "2026-11-18", paymentTerms: "14 days" }));
    expect((await service.detail(manager, ST)).entries[0]).toMatchObject({ status: "no_match", candidates: [] });
    owed(row({ issueDate: "2026-11-18", paymentTerms: "PREPAYMENT" }));
    expect((await service.detail(manager, ST)).entries[0]!.candidates.map((c) => c.invoiceId)).toEqual([INV_A]);
    owed(row({ issueDate: "2026-11-18", paymentTerms: "14 days", issuedAgainFrom: "2026-11-10" }));
    expect((await service.detail(manager, ST)).entries[0]!.candidates.map((c) => c.invoiceId)).toEqual([INV_A]);
    owed(row({ issueDate: "2026-11-17", paymentTerms: "14 days" }));
    expect((await service.detail(manager, ST)).entries[0]!.candidates.map((c) => c.invoiceId)).toEqual([INV_A]);
  });

  it("is for managers only, the list too: a statement shows money out with names, accounts and messages (X6)", async () => {
    repo.entriesOf.mockResolvedValue([entry()]);
    expect((await code(service.detail(clerk, ST))).code).toBe("permission_denied");
    expect((await code(service.list(clerk))).code).toBe("permission_denied");
    expect(repo.byId).not.toHaveBeenCalled();
    expect(repo.list).not.toHaveBeenCalled();
    for (const role of ["superadmin", "admin", "manager"]) {
      repo.list.mockResolvedValue([]);
      repo.statusCounts.mockResolvedValue([]);
      await expect(service.list({ ...manager, role })).resolves.toMatchObject({ statements: [], canAct: true });
    }
  });
});

describe("confirming an entry", () => {
  const items = [
    { invoiceId: INV_A, receivableVersion: 4, amount: 1210 },
    { invoiceId: INV_B, receivableVersion: 7, amount: 790 },
  ];
  beforeEach(() => {
    repo.entryOf.mockResolvedValue(entry());
    owed(row(), row({ id: INV_B, number: "INV2026CZ00000031-002", leftToPay: 790, version: 7 }));
    repo.confirm.mockImplementation(async (_c: string, _id: string, _v: number, _d: unknown, work: (tx: unknown) => Promise<unknown>) => entry({ status: "confirmed", allocations: await work(TX), version: 2 }));
    receivables.noteAllocations.mockResolvedValue([
      { invoiceId: INV_A, paymentId: "pay-a" },
      { invoiceId: INV_B, paymentId: "pay-b" },
    ]);
  });

  it("one bank payment over two invoices: noted by noteAllocations in the entry's transaction, the payments stored on it", async () => {
    await service.confirm(manager, ST, E1, { version: 1, items });
    expect(receivables.prepareInvoices).toHaveBeenCalledWith(manager, [INV_A, INV_B]);
    expect(receivables.prepareInvoices.mock.invocationCallOrder[0]).toBeLessThan(repo.confirm.mock.invocationCallOrder[0]!);
    expect(repo.confirm).toHaveBeenCalledWith(COMPANY, E1, 1, { userId: "u-boss", by: "jana@cto.cz" }, expect.any(Function), false);
    expect(receivables.noteAllocations).toHaveBeenCalledWith(
      manager,
      {
        paidOn: "2026-11-17",
        bankRef: "20261117-48211",
        note: "Bank statement vypis-2026-11-17.xml, Gama Elektro a.s.",
        idempotencyKeyPrefix: `bank:${E1}`,
        currency: "CZK",
        items: [
          { invoiceId: INV_A, version: 4, amount: 1210 },
          { invoiceId: INV_B, version: 7, amount: 790 },
        ],
      },
      TX,
    );
    const work = repo.confirm.mock.calls[0]![4];
    expect(await work(TX)).toEqual([
      { invoiceId: INV_A, number: "INV2026CZ00000031-001", amount: 1210, paymentId: "pay-a" },
      { invoiceId: INV_B, number: "INV2026CZ00000031-002", amount: 790, paymentId: "pay-b" },
    ]);
    expect(followups.deliverInvoiceFollowups).toHaveBeenCalledWith(INV_A);
    expect(followups.deliverInvoiceFollowups).toHaveBeenCalledWith(INV_B);
  });

  it("together above the entry's amount is refused and nothing is noted", async () => {
    owed(row({ leftToPay: 5000 }), row({ id: INV_B, number: "INV2026CZ00000031-002", leftToPay: 5000, version: 7 }));
    const r = await code(service.confirm(manager, ST, E1, { version: 1, items: [{ ...items[0]!, amount: 1500 }, { ...items[1]!, amount: 500.01 }] }));
    expect(r).toEqual({ code: "failed_precondition", message: "Together more than the payment (2,000.00 CZK)" });
    expect(repo.confirm).not.toHaveBeenCalled();
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("an invoice in another currency, or one beyond the page read on its own and found paid, is refused", async () => {
    owed(row({ currency: "EUR" }));
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items: [items[0]!] }))).message).toBe("INV2026CZ00000031-001 is in EUR, the payment in CZK");
    owed();
    receivables.detail.mockResolvedValue({ row: row({ status: "paid", leftToPay: 0 }) });
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items: [items[0]!] }))).message).toBe("INV2026CZ00000031-001 is not owed any more: open the statement again");
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("an invoice beyond the page that can't be read just now says so, never that it is not owed", async () => {
    owed();
    receivables.detail.mockRejectedValue(APIError.unavailable("Accounts Receivable could not be read just now"));
    expect(await code(service.confirm(manager, ST, E1, { version: 1, items: [items[0]!] }))).toEqual({ code: "unavailable", message: "Accounts Receivable could not be read just now" });
    receivables.detail.mockRejectedValue(APIError.notFound("Invoice not found"));
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items: [items[0]!] }))).message).toBe("An invoice chosen is not owed any more: open the statement again");
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("a version clash: an old version is refused; a second manager who loses the race too", async () => {
    expect(await code(service.confirm(manager, ST, E1, { version: 0, items }))).toEqual({ code: "aborted", message: "This entry changed meanwhile: open the statement again to see how it is now" });
    repo.confirm.mockResolvedValue(null);
    repo.entryOf.mockResolvedValueOnce(entry()).mockResolvedValueOnce(entry({ status: "confirmed", decidedBy: "petr@cto.cz", decidedAt: new Date("2026-11-18T09:00:00Z"), allocations: [{ invoiceId: INV_A, number: "x", amount: 2000, paymentId: "p" }], version: 2 }));
    expect(await code(service.confirm(manager, ST, E1, { version: 1, items }))).toEqual({ code: "failed_precondition", message: "This entry was confirmed already by petr@cto.cz on 18.11.2026" });
  });

  it("a double click: the entry confirmed with the same invoices and amounts answers as the first did, nothing noted twice", async () => {
    repo.entryOf.mockResolvedValue(entry({ status: "confirmed", version: 2, allocations: [
      { invoiceId: INV_B, number: "b", amount: 790, paymentId: "pay-b" },
      { invoiceId: INV_A, number: "a", amount: 1210, paymentId: "pay-a" },
    ] }));
    await service.confirm(manager, ST, E1, { version: 1, items });
    expect(repo.confirm).not.toHaveBeenCalled();
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("a payment noteAllocations can't name rolls the confirm back", async () => {
    receivables.noteAllocations.mockResolvedValue([{ invoiceId: INV_A, paymentId: "pay-a" }]);
    await expect(service.confirm(manager, ST, E1, { version: 1, items })).rejects.toThrow(/named no payment/);
  });

  it("money out, an entry with no day, a user: refused", async () => {
    repo.entryOf.mockResolvedValue(entry({ credit: false, status: "not_incoming" }));
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items }))).message).toMatch(/money out/);
    repo.entryOf.mockResolvedValue(entry({ bookingDate: null, valueDate: null }));
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items }))).message).toMatch(/no booking day/);
    expect((await code(service.confirm(clerk, ST, E1, { version: 1, items }))).code).toBe("permission_denied");
  });
});

describe("an entry whose payment was taken back", () => {
  // Confirmed over two invoices; the payment on INV_B (790) was taken back on the invoice since.
  const confirmed = () =>
    entry({
      status: "confirmed",
      version: 2,
      decidedBy: "petr@cto.cz",
      decidedAt: new Date("2026-11-18T09:00:00Z"),
      allocations: [
        { invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a" },
        { invoiceId: INV_B, number: "INV-B", amount: 790, paymentId: "pay-b" },
      ],
    });
  beforeEach(() => {
    repo.entriesOf.mockResolvedValue([confirmed()]);
    repo.entryOf.mockResolvedValue(confirmed());
    repo.takenBack.mockResolvedValue(new Set(["pay-b"]));
    owed(row({ id: INV_B, number: "INV-B", leftToPay: 790, version: 9 }));
    repo.confirm.mockImplementation(async (_c: string, _id: string, _v: number, _d: unknown, work: (tx: unknown) => Promise<unknown>) => entry({ status: "confirmed", allocations: await work(TX), version: 3 }));
    receivables.noteAllocations.mockResolvedValue([{ invoiceId: INV_B, paymentId: "pay-b2" }]);
  });

  it("shows that allocation as taken back and the entry as to decide again, for what is free on it", async () => {
    const d = await service.detail(manager, ST);
    expect(d.entries[0]).toMatchObject({ status: "proposed", reopened: true, unallocated: 790 });
    expect(d.entries[0]!.allocations.map((a) => [a.paymentId, a.takenBack])).toEqual([
      ["pay-a", false],
      ["pay-b", true],
    ]);
    expect(d.entries[0]!.candidates.map((c) => c.invoiceId)).toEqual([INV_B]);
    expect(d.statement.counts).toMatchObject({ toDecide: 1, confirmed: 0 });
  });

  it("stays decided when the payment was taken back as reversed (a bank return): the money went back, nothing is free (P8)", async () => {
    repo.takenBackKinds.mockResolvedValue({ takenBack: new Set(["pay-b"]), reversed: new Set(["pay-b"]) });
    const d = await service.detail(manager, ST);
    expect(d.entries[0]).toMatchObject({ status: "confirmed", reopened: false, unallocated: 0 });
    expect(d.entries[0]!.allocations.map((a) => [a.paymentId, a.takenBack])).toEqual([
      ["pay-a", false],
      ["pay-b", true],
    ]);
  });

  it("a manager confirms it again for what is free, with keys of its own, the earlier allocations kept", async () => {
    await service.confirm(manager, ST, E1, { version: 2, items: [{ invoiceId: INV_B, receivableVersion: 9, amount: 790 }] });
    expect(repo.confirm).toHaveBeenCalledWith(COMPANY, E1, 2, { userId: "u-boss", by: "jana@cto.cz" }, expect.any(Function), true);
    expect(receivables.noteAllocations.mock.calls[0]![1]).toMatchObject({ idempotencyKeyPrefix: `bank:${E1}:2`, items: [{ invoiceId: INV_B, version: 9, amount: 790 }] });
    const work = repo.confirm.mock.calls[0]![4];
    expect(await work(TX)).toEqual([
      { invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a" },
      { invoiceId: INV_B, number: "INV-B", amount: 790, paymentId: "pay-b" },
      { invoiceId: INV_B, number: "INV-B", amount: 790, paymentId: "pay-b2", round: 2 },
    ]);
  });

  it("more than is free is refused; with nothing taken back a confirmed entry stays decided", async () => {
    owed(row({ id: INV_B, number: "INV-B", leftToPay: 5000, version: 9 }));
    expect((await code(service.confirm(manager, ST, E1, { version: 2, items: [{ invoiceId: INV_B, receivableVersion: 9, amount: 800 }] }))).message).toBe("Together more than the payment (790.00 CZK)");
    repo.takenBack.mockResolvedValue(new Set());
    expect((await code(service.confirm(manager, ST, E1, { version: 2, items: [{ invoiceId: INV_B, receivableVersion: 9, amount: 790 }] }))).message).toBe("This entry was confirmed already by petr@cto.cz on 18.11.2026");
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
  });

  it("a double click of the second confirmation answers as the first did", async () => {
    repo.entryOf.mockResolvedValue(
      entry({
        status: "confirmed",
        version: 3,
        allocations: [...confirmed().allocations, { invoiceId: INV_B, number: "INV-B", amount: 790, paymentId: "pay-b2", round: 2 }],
      }),
    );
    await service.confirm(manager, ST, E1, { version: 2, items: [{ invoiceId: INV_B, receivableVersion: 9, amount: 790 }] });
    expect(repo.confirm).not.toHaveBeenCalled();
  });

  it("or a manager sets the rest aside", async () => {
    repo.ignore.mockResolvedValue(entry({ status: "ignored", version: 3 }));
    await service.ignore(manager, ST, E1, { version: 2, reason: "Refunded to the customer" });
    expect(repo.ignore).toHaveBeenCalledWith(COMPANY, E1, 2, { userId: "u-boss", by: "jana@cto.cz", reason: "Refunded to the customer" }, true);
  });
});

describe("setting an entry aside", () => {
  beforeEach(() => repo.entryOf.mockResolvedValue(entry({ status: "no_match" })));

  it("with a reason, from the version seen", async () => {
    repo.ignore.mockResolvedValue(entry({ status: "ignored", version: 2 }));
    await service.ignore(manager, ST, E1, { version: 1, reason: "  Owner's loan  " });
    expect(repo.ignore).toHaveBeenCalledWith(COMPANY, E1, 1, { userId: "u-boss", by: "jana@cto.cz", reason: "Owner's loan" }, false);
  });

  it("refused: no reason, an old version, an entry decided already, a user", async () => {
    expect(await code(service.ignore(manager, ST, E1, { version: 1, reason: "ok" }))).toEqual({ code: "invalid_argument", message: "Say why this entry is set aside" });
    expect((await code(service.ignore(manager, ST, E1, { version: 3, reason: "Owner's loan" }))).code).toBe("aborted");
    repo.entryOf.mockResolvedValue(entry({ status: "confirmed", decidedBy: "petr@cto.cz" }));
    expect((await code(service.ignore(manager, ST, E1, { version: 1, reason: "Owner's loan" }))).message).toBe("This entry was confirmed already by petr@cto.cz");
    expect((await code(service.ignore(clerk, ST, E1, { version: 1, reason: "Owner's loan" }))).code).toBe("permission_denied");
    expect(repo.ignore).not.toHaveBeenCalled();
  });
});

describe("money out that paid haulier invoices (Owl Council 4, step 8)", () => {
  const FV = "6e1d8b2f-0000-4000-8000-000000000001";
  const documents = (over: Record<string, unknown> = {}) => ({
    documents: [
      {
        id: FV,
        invoiceNumber: "FV 2026/0123",
        haulierCustomerId: "h1",
        haulierName: "Dopravce s.r.o.",
        creditNote: false,
        issueDate: "2026-11-01",
        dueDate: "2026-11-30",
        totalGross: 8400,
        currency: "CZK",
        bankAccount: "",
        state: "to_pay",
        paidOn: null,
        paidBy: "",
        bankEntryId: null,
        version: 3,
        ...over,
      },
    ],
    cut: false,
  });
  const paidOut = (over: Record<string, unknown> = {}) =>
    entry({ credit: false, status: "not_incoming", amount: "8400.00", variableSymbol: "20260123", endToEndId: "", counterpartyName: "Dopravce s.r.o.", counterpartyAccount: "19-2000145399/0800", ...over });

  it("the statement proposes the invoice, and says when Trucking could not be read", async () => {
    repo.entriesOf.mockResolvedValue([paidOut()]);
    trucking._internalHaulierBankDocuments.mockResolvedValue(documents());
    const d = await service.detail(manager, ST);
    // Payments noted by hand are asked for from ten days before the first entry; those paid from the bank that the entry
    // may pay again by its account and symbols.
    expect(trucking._internalHaulierBankDocuments).toHaveBeenCalledWith({ entryIds: [E1], handSince: "2026-11-07" });
    expect(trucking._internalHaulierBankNamed).toHaveBeenCalledWith({ names: { symbols: ["20260123"] } });
    expect(d.entries[0]!.haulier).toMatchObject({ state: "waiting", suggested: [FV], candidates: [{ id: FV, number: "FV 2026/0123", total: 8400, version: 3 }] });
    expect(d).toMatchObject({ hauliersRead: true, statement: { counts: { toDecide: 0, hauliersToDecide: 1 } } });
    trucking._internalHaulierBankDocuments.mockRejectedValue(new Error("down"));
    expect(await service.detail(manager, ST)).toMatchObject({ hauliersRead: false, entries: [{ haulier: null }], statement: { counts: { hauliersToDecide: 0 } } });
  });

  // Re-review of system-29 (scratch-rr/fromBankWindow.ts): FV 2026/0400 was noted paid from the bank on 18.10, long before
  // this statement's handSince; E1 pays it again to the same account. The haulier's other invoice of the amount was ticked.
  describe("a second payment of an invoice paid from the bank long before", () => {
    const account = "19-2000145399/0800";
    const [A, B] = ["6e1d8b2f-0000-4000-8000-00000000000a", "6e1d8b2f-0000-4000-8000-00000000000b"];
    const base = () => documents({ totalGross: 12_100, bankAccount: account }).documents[0]!;
    const paidLongAgo = () => ({ ...base(), id: A, invoiceNumber: "FV 2026/0400", state: "from_bank", paidOn: "2026-10-18", bankEntryId: "6e1d8b2f-0000-4000-8000-0000000000e0", paidFrom: "Bank statement october.xml" });
    const otherToPay = () => ({ ...base(), id: B, invoiceNumber: "FV 2026/0455" });
    const again = (over: Record<string, unknown> = {}) => paidOut({ amount: "12100.00", variableSymbol: "20260400", message: "uhrada FV2026/0400", counterpartyName: "Alfa Trans", counterpartyAccount: account, ...over });
    beforeEach(() => {
      trucking._internalHaulierBankDocuments.mockResolvedValue({ documents: [otherToPay()], cut: false });
      // Trucking as its paidFromBankNamed reads: by the symbol, on any account.
      trucking._internalHaulierBankNamed.mockImplementation(async ({ names }: { names: { symbols: string[] } }) => ({
        documents: names.symbols.includes("20260400") ? [paidLongAgo()] : [],
        cut: false,
      }));
    });

    it("is said, and the haulier's other invoice of the amount is not ticked", async () => {
      repo.entriesOf.mockResolvedValue([again()]);
      const d = await service.detail(manager, ST);
      expect(d.entries[0]!.haulier).toMatchObject({ state: "from_bank", suggested: [], fromBank: [{ id: A, number: "FV 2026/0400" }] });
      // Naming nothing, the same amount to the same account is the haulier's invoice to pay.
      repo.entriesOf.mockResolvedValue([again({ variableSymbol: "", message: "" })]);
      expect((await service.detail(manager, ST)).entries[0]!.haulier).toMatchObject({ state: "waiting", suggested: [B], fromBank: [] });
    });

    it("the list asks only about the payments still waiting, and counts one paid twice apart (224)", async () => {
      repo.list.mockResolvedValue([statement()]);
      const nothing = paidOut({ id: "2b3c4d5e-0000-4000-8000-0000000000f9", amount: "77.00", variableSymbol: "", message: "rent", counterpartyName: "Landlord", counterpartyAccount: "" });
      repo.outgoingSince.mockResolvedValue([again(), nothing]);
      const listed = await service.list(manager);
      expect(trucking._internalHaulierBankNamed).toHaveBeenCalledTimes(1);
      expect(trucking._internalHaulierBankNamed).toHaveBeenCalledWith({ names: { symbols: ["20260400"] } });
      expect(listed.statements[0]!.counts).toMatchObject({ hauliersToDecide: 0, hauliersTwice: 1 });
      // Nothing waits: nothing more is asked.
      trucking._internalHaulierBankNamed.mockClear();
      repo.outgoingSince.mockResolvedValue([nothing]);
      await service.list(manager);
      expect(trucking._internalHaulierBankNamed).not.toHaveBeenCalled();
    });

    it("says Trucking was not read when the second read fails, never that nothing was paid twice", async () => {
      repo.entriesOf.mockResolvedValue([again()]);
      trucking._internalHaulierBankNamed.mockRejectedValue(new Error("down"));
      expect(await service.detail(manager, ST)).toMatchObject({ hauliersRead: false, entries: [{ haulier: null }] });
    });
  });

  it("a statement without money out never asks Trucking", async () => {
    repo.entriesOf.mockResolvedValue([entry()]);
    owed();
    expect(await service.detail(manager, ST)).toMatchObject({ hauliersRead: true, entries: [{ haulier: null }] });
    expect(trucking._internalHaulierBankDocuments).not.toHaveBeenCalled();
  });

  it("the list counts them on the statement that read them", async () => {
    repo.list.mockResolvedValue([statement(), statement({ id: ST_OLD })]);
    repo.outgoingSince.mockResolvedValue([paidOut({ statementId: ST_OLD })]);
    trucking._internalHaulierBankDocuments.mockResolvedValue(documents());
    const { statements, hauliersRead, hauliersCapped } = await service.list(manager);
    expect(hauliersRead).toBe(true);
    expect(hauliersCapped).toBe(false);
    expect(statements.map((s) => s.counts.hauliersToDecide)).toEqual([0, 1]);
  });

  it("the list says when it counted less than there is: more money out than it reads, or more haulier invoices than Trucking hands (review of system-29)", async () => {
    repo.list.mockResolvedValue([statement()]);
    // One more than it counts is read, to know there is more; the newest 5,000 are counted.
    repo.outgoingSince.mockResolvedValue(Array.from({ length: 5001 }, (_, k) => paidOut({ id: `2b3c4d5e-0000-4000-8000-${String(k).padStart(12, "0")}` })));
    trucking._internalHaulierBankDocuments.mockResolvedValue(documents());
    const capped = await service.list(manager);
    expect(repo.outgoingSince).toHaveBeenCalledWith(COMPANY, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 5001);
    expect(capped).toMatchObject({ hauliersRead: true, hauliersCapped: true, statements: [{ counts: { hauliersToDecide: 5000 } }] });
    expect(trucking._internalHaulierBankDocuments.mock.calls[0]![0].entryIds).toHaveLength(5000);

    repo.outgoingSince.mockResolvedValue([paidOut()]);
    trucking._internalHaulierBankDocuments.mockResolvedValue({ ...documents(), cut: true });
    expect(await service.list(manager)).toMatchObject({ hauliersCapped: true, statements: [{ counts: { hauliersToDecide: 1 } }] });
  });

  it("a manager confirms: Trucking notes it on the booking day, and nothing is written here", async () => {
    repo.entryOf.mockResolvedValue(paidOut());
    trucking._internalHaulierPaidFromBank.mockResolvedValue({ noted: true, reasons: [] });
    await service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] });
    expect(trucking._internalHaulierPaidFromBank).toHaveBeenCalledWith({
      entry: { id: E1, amount: 8400, currency: "CZK", day: "2026-11-17", account: "19-2000145399/0800", text: "Bank statement vypis-2026-11-17.xml" },
      items: [{ id: FV, version: 3 }],
      reason: undefined,
    });
    expect(repo.confirm).not.toHaveBeenCalled();
    expect(await code(service.payHauliers(clerk, ST, E1, { items: [{ id: FV, version: 3 }] }))).toMatchObject({ code: "permission_denied" });
    expect(await code(service.payHauliers(manager, ST, E1, { items: [] }))).toMatchObject({ code: "invalid_argument" });
  });

  it("what stands against it comes back with its reasons; money in and an entry set aside are refused", async () => {
    repo.entryOf.mockResolvedValue(paidOut());
    trucking._internalHaulierPaidFromBank.mockResolvedValue({ noted: false, reasons: ["100.00 CZK less was paid"] });
    await expect(service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] })).rejects.toMatchObject({ code: "failed_precondition", details: { payReasons: ["100.00 CZK less was paid"] } });
    trucking._internalHaulierPaidFromBank.mockClear();
    repo.entryOf.mockResolvedValue(entry());
    expect(await code(service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] }))).toMatchObject({ code: "failed_precondition" });
    repo.entryOf.mockResolvedValue(paidOut({ status: "ignored", decidedBy: "jana@cto.cz" }));
    expect((await code(service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] }))).message).toContain("set aside already");
    expect(trucking._internalHaulierPaidFromBank).not.toHaveBeenCalled();
  });

  it("money out that only looks like a haulier's is set aside with a reason, and no longer matched", async () => {
    repo.entryOf.mockResolvedValue(paidOut());
    repo.ignoreOutgoing.mockResolvedValue(paidOut({ status: "ignored" }));
    repo.entriesOf.mockResolvedValue([paidOut({ status: "ignored" })]);
    const d = await service.ignore(manager, ST, E1, { version: 1, reason: "A deposit" });
    expect(repo.ignoreOutgoing).toHaveBeenCalledWith(COMPANY, E1, 1, { userId: "u-boss", by: "jana@cto.cz", reason: "A deposit" });
    expect(repo.ignore).not.toHaveBeenCalled();
    expect(d.entries[0]).toMatchObject({ status: "ignored", haulier: null });
  });

  it("money out noted on a haulier invoice is not set aside - also when it was noted at the same moment (review of step 8)", async () => {
    const noted = documents({ state: "noted", paidOn: "2026-11-17", bankEntryId: E1 });
    repo.entryOf.mockResolvedValue(paidOut());
    trucking._internalHaulierBankDocuments.mockResolvedValue(noted);
    await expect(service.ignore(manager, ST, E1, { version: 1, reason: "A deposit" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("noted on FV 2026/0123 in Trucking") });
    expect(repo.ignoreOutgoing).not.toHaveBeenCalled();
    // Noted between the check and the write: the write is undone.
    trucking._internalHaulierBankDocuments.mockResolvedValueOnce(documents()).mockResolvedValue(noted);
    repo.ignoreOutgoing.mockResolvedValue(paidOut({ status: "ignored", version: 2 }));
    await expect(service.ignore(manager, ST, E1, { version: 1, reason: "A deposit" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.unignoreOutgoing).toHaveBeenCalledWith(COMPANY, E1);
    // Trucking not answering: what it paid is not known, so it is not set aside.
    repo.ignoreOutgoing.mockClear();
    trucking._internalHaulierBankDocuments.mockReset();
    trucking._internalHaulierBankDocuments.mockRejectedValue(new Error("down"));
    await expect(service.ignore(manager, ST, E1, { version: 1, reason: "A deposit" })).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.ignoreOutgoing).not.toHaveBeenCalled();
  });

  it("a payment noted while somebody set its entry aside puts the entry back", async () => {
    repo.entryOf.mockResolvedValue(paidOut());
    trucking._internalHaulierPaidFromBank.mockResolvedValue({ noted: true, reasons: [] });
    await service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] });
    expect(repo.unignoreOutgoing).toHaveBeenCalledWith(COMPANY, E1);
  });

  it("Trucking notes it only under the entry's lock, never when its statement was removed meanwhile", async () => {
    repo.entryOf.mockResolvedValue(paidOut());
    repo.holding.mockResolvedValue(null);
    expect(await code(service.payHauliers(manager, ST, E1, { items: [{ id: FV, version: 3 }] }))).toMatchObject({ code: "not_found" });
    expect(repo.holding).toHaveBeenCalledWith(COMPANY, E1, expect.any(Function));
    expect(trucking._internalHaulierPaidFromBank).not.toHaveBeenCalled();
    expect(repo.unignoreOutgoing).not.toHaveBeenCalled();
  });
});

// ── Finance mock test ──

describe("a payment noted by hand already (226, 313)", () => {
  const byHand = (over: Record<string, unknown> = {}) => ({
    id: "pay-hand",
    invoiceId: INV_A,
    number: "INV2026CZ00000031-001",
    jobNumber: "CZ00000031",
    amount: 1210,
    currency: "CZK",
    paidOn: "2026-11-16",
    by: "petr@cto.cz",
    idempotencyKey: "k-1",
    takenBack: null,
    reversedOn: null,
    ...over,
  });
  const items = [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }];
  beforeEach(() => {
    const e = entry({ amount: "1210.00" });
    repo.entriesOf.mockResolvedValue([e]);
    repo.entryOf.mockResolvedValue(e);
    repo.confirm.mockImplementation(async (_c: string, _id: string, _v: number, _d: unknown, work: (tx: unknown) => Promise<unknown>) => entry({ status: "confirmed", allocations: await work(TX), version: 2 }));
    receivables.noteAllocations.mockResolvedValue([{ invoiceId: INV_A, paymentId: "pay-a" }]);
  });

  it("the statement says so, although the invoice is paid and no longer owed", async () => {
    owed();
    repo.paymentsBetween.mockResolvedValue([byHand()]);
    const d = await service.detail(manager, ST);
    expect(repo.paymentsBetween).toHaveBeenCalledWith(COMPANY, "2026-11-07", "2026-11-27");
    expect(d.entries[0]).toMatchObject({ status: "no_match", notedAlready: [{ invoiceId: INV_A, number: "INV2026CZ00000031-001", amount: 1210, currency: "CZK", paidOn: "2026-11-16", by: "petr@cto.cz", from: "hand" }] });
  });

  it("a confirm is refused with the payment named, until the manager says it is another one", async () => {
    repo.paymentsBetween.mockResolvedValue([byHand()]);
    await expect(service.confirm(manager, ST, E1, { version: 1, items })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This payment seems to be noted already: 1,210.00 CZK on INV2026CZ00000031-001 (paid on 16.11.2026, noted by hand). Set the entry aside, or confirm that it is another payment",
      details: { notedAlready: [{ number: "INV2026CZ00000031-001", from: "hand" }] },
    });
    expect(receivables.noteAllocations).not.toHaveBeenCalled();
    await service.confirm(manager, ST, E1, { version: 1, items, anotherPayment: true });
    expect(receivables.noteAllocations).toHaveBeenCalledTimes(1);
  });

  it("also when the entry names nothing, but the manager puts it on that very invoice", async () => {
    const e = entry({ amount: "1210.00", variableSymbol: "", endToEndId: "" });
    repo.entryOf.mockResolvedValue(e);
    repo.paymentsBetween.mockResolvedValue([byHand()]);
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items }))).message).toMatch(/noted already/);
  });

  it("one taken back, another amount or a payment of a statement stops nothing", async () => {
    repo.paymentsBetween.mockResolvedValue([byHand({ takenBack: "mistake" }), byHand({ id: "p2", amount: 1200 }), byHand({ id: "p3", idempotencyKey: `bank:${E2}:${INV_A}` })]);
    await service.confirm(manager, ST, E1, { version: 1, items });
    expect(receivables.noteAllocations).toHaveBeenCalledTimes(1);
  });

  it("the same entry twice in one statement: both say so, and the second confirm asks (212)", async () => {
    const first = entry({ amount: "1210.00", status: "confirmed", decidedBy: "jana@cto.cz", allocations: [{ invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a" }] });
    const twin = entry({ id: E2, amount: "1210.00", entryKey: `${first.entryKey}#2` });
    repo.entriesOf.mockResolvedValue([first, twin]);
    const d = await service.detail(manager, ST);
    expect(d.entries.map((e) => [e.repeated, e.bankReference, e.notedAlready.map((n) => n.from)])).toEqual([[true, "20261117-48211", []], [true, "20261117-48211", ["repeat"]]]);
    repo.entryOf.mockResolvedValue(twin);
    repo.byKeys.mockResolvedValue([first, twin]);
    expect((await code(service.confirm(manager, ST, E2, { version: 1, items }))).message).toMatch(/the same entry listed again/);
    expect(repo.byKeys.mock.calls[0]![1].slice(0, 2)).toEqual([first.entryKey, `${first.entryKey}#2`]);
  });
});

describe("a statement of an account not the company's own (210)", () => {
  beforeEach(() => repo.importStatement.mockResolvedValue({ statement: statement(), added: 2 }));
  const account = (iban: string, accountNumber = "") => ({ bankAccounts: [{ iban, accountNumber }] });

  it("asks first, naming the account; reads it all the same when told to", async () => {
    profile.getByCompany.mockResolvedValue(account("CZ5508000000001234567899"));
    await expect(service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02) })).rejects.toMatchObject({ code: "failed_precondition", details: { unknownAccount: IBAN } });
    expect(repo.importStatement).not.toHaveBeenCalled();
    await service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02), otherAccount: true });
    expect(repo.importStatement).toHaveBeenCalledTimes(1);
  });

  it("never asks about an own account (IBAN or Czech number), or one read before", async () => {
    for (const p of [account("CZ65 0800 0000 1920 0014 5399"), account("", "19-2000145399/0800")]) {
      profile.getByCompany.mockResolvedValue(p);
      await service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02) });
    }
    profile.getByCompany.mockResolvedValue(account("CZ5508000000001234567899"));
    repo.accountRead.mockResolvedValue(true);
    await service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02) });
    expect(repo.importStatement).toHaveBeenCalledTimes(3);
  });

  it("asks as well when the company lists no account (118)", async () => {
    for (const p of [account(""), { bankAccounts: [] }, null]) {
      profile.getByCompany.mockResolvedValue(p);
      await expect(service.importFile(manager, { fileName: "a.xml", contentBase64: b64(V02) })).rejects.toMatchObject({ details: { unknownAccount: IBAN } });
    }
    expect(repo.importStatement).not.toHaveBeenCalled();
  });
});

describe("removing a statement read by mistake (211)", () => {
  const removing = (entries: ReturnType<typeof entry>[]) =>
    repo.remove.mockImplementation(async (_c: string, _id: string, _by: unknown, check: (e: unknown[]) => Promise<void>) => {
      await check(entries);
      return statement();
    });

  it("a manager removes it; payments taken back since do not hold it", async () => {
    removing([entry({ status: "confirmed", allocations: [{ invoiceId: INV_A, number: "INV-A", amount: 2000, paymentId: "pay-a" }] })]);
    repo.takenBack.mockResolvedValue(new Set(["pay-a"]));
    expect(await service.remove(manager, ST)).toEqual({ fileName: "vypis-2026-11-17.xml" });
    expect(repo.remove).toHaveBeenCalledWith(COMPANY, ST, { userId: "u-boss", by: "jana@cto.cz" }, expect.any(Function));
    expect((await code(service.remove(clerk, ST))).code).toBe("permission_denied");
  });

  it("is refused while a payment of it stands, on an invoice or in Trucking, or a later statement leans on it", async () => {
    removing([entry({ status: "confirmed", allocations: [{ invoiceId: INV_A, number: "INV-A", amount: 2000, paymentId: "pay-a" }] })]);
    expect((await code(service.remove(manager, ST))).message).toBe("Payments noted from this statement stand on INV-A: take them back on the invoices first");
    removing([entry({ credit: false, status: "not_incoming" })]);
    trucking._internalHaulierBankDocuments.mockRejectedValue(new Error("down"));
    expect((await code(service.remove(manager, ST))).code).toBe("unavailable");
    repo.leaningOn.mockResolvedValue(statement({ id: ST_OLD, fileName: "november.xml" }));
    expect((await code(service.remove(manager, ST))).message).toMatch(/remove november\.xml before this one/);
  });
});

describe("an entry set aside waits again (219)", () => {
  it("as what it was: to decide, confirmed as far as payments stand, or money out", async () => {
    repo.reopen.mockResolvedValue(entry());
    for (const [over, status] of [
      [{ candidates: [{ invoiceId: INV_A }] }, "proposed"],
      [{}, "no_match"],
      [{ allocations: [{ invoiceId: INV_A, number: "a", amount: 10, paymentId: "p" }] }, "confirmed"],
      [{ credit: false }, "not_incoming"],
    ] as const) {
      repo.entryOf.mockResolvedValue(entry({ status: "ignored", version: 3, ...over }));
      await service.reopen(manager, ST, E1, { version: 3 });
      expect(repo.reopen).toHaveBeenLastCalledWith(COMPANY, E1, 3, status);
    }
    expect((await code(service.reopen(manager, ST, E1, { version: 2 }))).code).toBe("aborted");
    expect((await code(service.reopen(clerk, ST, E1, { version: 3 }))).code).toBe("permission_denied");
    repo.entryOf.mockResolvedValue(entry());
    expect((await code(service.reopen(manager, ST, E1, { version: 1 }))).code).toBe("failed_precondition");
  });
});

describe("what still waits on a statement", () => {
  const overpaid = () => entry({ status: "confirmed", version: 2, allocations: [{ invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a" }] });

  it("the rest of an overpayment is put on another invoice, with keys of its own (227)", async () => {
    repo.entryOf.mockResolvedValue(overpaid());
    owed(row({ id: INV_B, number: "INV-B", leftToPay: 790, version: 9 }));
    repo.confirm.mockResolvedValue(entry());
    await service.confirm(manager, ST, E1, { version: 2, items: [{ invoiceId: INV_B, receivableVersion: 9, amount: 790 }] });
    expect(repo.confirm).toHaveBeenCalledWith(COMPANY, E1, 2, expect.anything(), expect.any(Function), true);
  });

  it("the first confirm sent again is no second payment, though something is left of the entry (227)", async () => {
    repo.entryOf.mockResolvedValue(overpaid());
    await service.confirm(manager, ST, E1, { version: 1, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] });
    expect(repo.confirm).not.toHaveBeenCalled();
  });

  it("the list counts an overpayment, an entry to decide again and a payment that came back (220, 222, 227)", async () => {
    repo.list.mockResolvedValue([statement()]);
    repo.statusCounts.mockResolvedValue([{ statementId: ST, status: "confirmed", n: 3 }]);
    repo.confirmedWithRest.mockResolvedValue([overpaid(), entry({ id: E2, status: "confirmed", allocations: [{ invoiceId: INV_B, number: "INV-B", amount: 2000, paymentId: "pay-b" }] })]);
    repo.takenBack.mockResolvedValue(new Set(["pay-b"]));
    repo.outgoingSince.mockResolvedValue([entry({ id: ST_OLD, credit: false, reversal: true, status: "not_incoming" })]);
    const { statements } = await service.list(manager);
    expect(statements[0]!.counts).toMatchObject({ toDecide: 1, confirmed: 2, overpaid: 1, returned: 1 });
  });

  describe("its rest set aside, then its payment taken back by mistake (219, 221, 227)", () => {
    const aside = () => ({ ...overpaid(), status: "ignored", version: 3, decidedAt: new Date("2026-11-18T09:00:00Z") }) as unknown as ReturnType<typeof entry>;
    beforeEach(() => {
      repo.entryOf.mockResolvedValue(aside());
      repo.entriesOf.mockResolvedValue([aside()]);
      repo.takenBackKinds.mockResolvedValue({ takenBack: new Set(["pay-a"]), reversed: new Set(), amounts: new Map([["pay-a", 1210]]), takenBackAt: new Map([["pay-a", new Date("2026-11-19T09:00:00Z")]]) });
    });

    it("waits again on the page and in the list, for what was taken back (the 790 set aside stays so)", async () => {
      const d = await service.detail(manager, ST);
      expect(d.entries[0]).toMatchObject({ reopened: true, unallocated: 1210 });
      expect(d.statement.counts.toDecide).toBe(1);
      repo.list.mockResolvedValue([statement()]);
      repo.statusCounts.mockResolvedValue([{ statementId: ST, status: "ignored", n: 1 }]);
      repo.confirmedWithRest.mockResolvedValue([aside()]);
      expect((await service.list(manager)).statements[0]!.counts).toMatchObject({ toDecide: 1, ignored: 0 });
    });

    it("may be confirmed again, or set aside for the amount the manager saw", async () => {
      repo.confirm.mockResolvedValue(entry());
      await service.confirm(manager, ST, E1, { version: 3, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] });
      expect(repo.confirm).toHaveBeenCalledWith(COMPANY, E1, 3, expect.anything(), expect.any(Function), true);
      repo.ignore.mockResolvedValue(entry());
      expect((await code(service.ignore(manager, ST, E1, { version: 3, reason: "A deposit", free: 2000 }))).code).toBe("aborted");
      expect(repo.ignore).not.toHaveBeenCalled();
      await service.ignore(manager, ST, E1, { version: 3, reason: "A deposit", free: 1210 });
      expect(repo.ignore).toHaveBeenCalledWith(COMPANY, E1, 3, expect.objectContaining({ reason: "A deposit" }), true);
    });

    it("confirmed again, it stays set aside and waits no more; the same confirm sent again notes nothing", async () => {
      const again = { ...aside(), version: 4, allocations: [...aside().allocations, { invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a2", round: 2 }] } as ReturnType<typeof entry>;
      repo.entryOf.mockResolvedValue(again);
      repo.entriesOf.mockResolvedValue([again]);
      repo.takenBackKinds.mockResolvedValue({
        takenBack: new Set(["pay-a"]),
        reversed: new Set(),
        amounts: new Map([["pay-a", 1210], ["pay-a2", 1210]]),
        takenBackAt: new Map([["pay-a", new Date("2026-11-19T09:00:00Z")]]),
        notedAt: new Map([["pay-a", new Date("2026-11-17T09:00:00Z")], ["pay-a2", new Date("2026-11-20T09:00:00Z")]]),
      });
      expect((await service.detail(manager, ST)).entries[0]).toMatchObject({ status: "ignored", reopened: false, unallocated: 0 });
      await service.confirm(manager, ST, E1, { version: 3, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] });
      expect(repo.confirm).not.toHaveBeenCalled();
    });
  });

  // Its round taken back by mistake before the set-aside: the set-aside decided it, and that round stands no more.
  describe("set aside after its payment was taken back by mistake", () => {
    const pay = { invoiceId: INV_A, number: "INV-A", amount: 1210, paymentId: "pay-a", round: 1 };
    const aside = () => entry({ status: "ignored", version: 3, decidedBy: "petr@cto.cz", decidedAt: new Date("2026-11-20T09:00:00Z"), allocations: [pay] });
    beforeEach(() => {
      repo.takenBackKinds.mockResolvedValue({
        takenBack: new Set(["pay-a"]),
        reversed: new Set(),
        amounts: new Map([["pay-a", 1210]]),
        takenBackAt: new Map([["pay-a", new Date("2026-11-19T09:00:00Z")]]),
        notedAt: new Map([["pay-a", new Date("2026-11-17T09:00:00Z")]]),
      });
    });

    it("refuses that round confirmed again as set aside already, never answering it as noted", async () => {
      repo.entryOf.mockResolvedValue(aside());
      expect(await code(service.confirm(manager, ST, E1, { version: 3, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] }))).toMatchObject({
        code: "failed_precondition",
        message: expect.stringMatching(/set aside already by petr@cto\.cz/),
      });
      expect(repo.confirm).not.toHaveBeenCalled();
    });

    it("refuses it as well when the set-aside landed while the confirm, read as to decide again, was written", async () => {
      // Read confirmed with its payment taken back (to decide again); set aside by another manager before the write.
      repo.entryOf.mockResolvedValueOnce(entry({ status: "confirmed", version: 3, decidedAt: new Date("2026-11-18T09:00:00Z"), allocations: [pay] })).mockResolvedValue(aside());
      repo.confirm.mockResolvedValue(null);
      expect(await code(service.confirm(manager, ST, E1, { version: 3, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] }))).toMatchObject({
        code: "failed_precondition",
        message: expect.stringMatching(/set aside already/),
      });
      expect(repo.confirm).toHaveBeenCalledTimes(1);
    });
  });

  it("a payment that came back names the payment it was, until that is taken back as reversed (222)", async () => {
    const back = entry({ credit: false, reversal: true, status: "not_incoming", amount: "1210.00" });
    repo.entriesOf.mockResolvedValue([back]);
    const paid = { id: "p", invoiceId: INV_A, number: "INV2026CZ00000031-001", jobNumber: "CZ00000031", amount: 1210, currency: "CZK", paidOn: "2026-11-02", by: "", idempotencyKey: null, takenBack: null as string | null, reversedOn: null as string | null };
    repo.paymentsBetween.mockResolvedValue([paid]);
    const d = await service.detail(manager, ST);
    expect(d.entries[0]!.returned).toEqual({ done: false, payments: [{ invoiceId: INV_A, number: "INV2026CZ00000031-001", amount: 1210, paidOn: "2026-11-02", takenBack: false }] });
    expect(d.statement.counts.returned).toBe(1);
    expect(trucking._internalHaulierBankDocuments).not.toHaveBeenCalled();
    repo.paymentsBetween.mockResolvedValue([{ ...paid, takenBack: "reversed", reversedOn: "2026-11-17" }]);
    expect((await service.detail(manager, ST)).statement.counts.returned).toBe(0);
  });

  it("an entry booked before the invoice it names could be paid says so, and the confirm says what to do (213, 215)", async () => {
    const e = entry({ amount: "1210.00" });
    repo.entriesOf.mockResolvedValue([e]);
    repo.entryOf.mockResolvedValue(e);
    owed(row({ issueDate: "2026-11-20", paymentTerms: "14 days" }));
    expect((await service.detail(manager, ST)).entries[0]).toMatchObject({ candidates: [], bookedTooEarly: [{ invoiceId: INV_A, payableFrom: "2026-11-20" }] });
    expect((await code(service.confirm(manager, ST, E1, { version: 1, items: [{ invoiceId: INV_A, receivableVersion: 4, amount: 1210 }] }))).message).toBe(
      "This was booked on 17.11.2026, before INV2026CZ00000031-001 could be paid (20.11.2026): note the payment on the invoice by hand from that day on, then set this entry aside",
    );
  });
});
