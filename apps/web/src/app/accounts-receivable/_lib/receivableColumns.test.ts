import { describe, expect, it } from "vitest";
import { CHECK_KEY, knownFilters, matchesTableFilters, normalizeColumns } from "@/lib/tableModel";
import {
  byPerson,
  customerCellText,
  customerRowsOf,
  customerTable,
  personShown,
  RECEIVABLE_DEFAULT_COLUMNS,
  receivableCellText,
  receivableTable,
  type NameOf,
} from "./receivableColumns";
import { limitStates, limitUsedPct, type ReceivableCustomer, type ReceivableRow } from "./receivables";
import { formatAmount } from "@/lib/money";

const row = (over: Partial<ReceivableRow> = {}): ReceivableRow => ({
  id: "inv-1",
  number: "INV2026CZFCL00000023-001",
  customerId: "c-alfa",
  customer: "Alfa Trading s.r.o.",
  shipmentId: "s-23",
  jobNumber: "CZFCL00000023",
  issueDate: "2026-10-20",
  duzp: "2026-10-19",
  dueDate: "2026-11-03",
  currency: "CZK",
  net: 40000,
  vat: 8400,
  gross: 48400,
  grossCzk: 48400,
  credited: 0,
  paid: 0,
  writtenOff: 0,
  bankCharges: 0,
  leftToPay: 48400,
  status: "unpaid",
  marks: ["overdue", "reminded"],
  daysOverdue: 15,
  agingBucket: "1-30",
  paymentTerms: "14 days",
  promisedOn: null,
  disputed: false,
  reminderLevel: 1,
  lastRemindedOn: "2026-11-12",
  lastPaidOn: null,
  creditNoteNumbers: [],
  creditNotes: [],
  personInCharge: "jana@example.com",
  holidayCover: "tom@example.com",
  salesOwner: "petr@example.com",
  mine: false,
  myCustomer: false,
  issuedBy: "libor@example.com",
  version: 1,
  ...over,
});

const TABLE = receivableTable("2026-11-18");
const check = (value: string) => ({ key: CHECK_KEY, value });

describe("the invoices' Filter panel", () => {
  it("matches a column's text as the row shows it, and the status and the age exactly", () => {
    const r = row();
    expect(matchesTableFilters(TABLE, r, [{ key: "customer", value: "alfa" }])).toBe(true);
    expect(matchesTableFilters(TABLE, r, [{ key: "due", value: "15 days overdue" }])).toBe(true);
    expect(matchesTableFilters(TABLE, r, [{ key: "status", value: "Unpaid" }])).toBe(true);
    expect(matchesTableFilters(TABLE, r, [{ key: "status", value: "Unpa" }])).toBe(false);
    expect(matchesTableFilters(TABLE, r, [{ key: "aging", value: "1–30 days" }])).toBe(true);
    expect(matchesTableFilters(TABLE, r, [{ key: "pic", value: "tom@" }])).toBe(true);
    expect(receivableCellText(r, "reminder")).toBe("Reminder 1 12.11.2026");
    expect(receivableCellText(row({ paid: 20000, lastPaidOn: "2026-11-14" }), "paid")).toContain("20,000.00 CZK · 14.11.2026");
    // As typed without the commas too.
    expect(receivableCellText(row({ paid: 20000, lastPaidOn: "2026-11-14" }), "paid")).toContain("20000.00");
    expect(receivableCellText(row({ status: "cancelled", leftToPay: 0 }), "due")).toBe("");
  });

  it("finds a person by the name the list shows, and still by the e-mail they are stored by (mock test run)", () => {
    const names: Record<string, string> = { "jana@example.com": "Jana Nováková", "tom@example.com": "Tomáš Dvořák", "libor@example.com": "Libor Král" };
    const named = receivableTable("2026-11-18", null, (email) => names[email] ?? "");
    const r = row();
    expect(matchesTableFilters(named, r, [{ key: "pic", value: "novakova" }])).toBe(true);
    expect(matchesTableFilters(named, r, [{ key: "pic", value: "Dvořák" }])).toBe(true);
    expect(matchesTableFilters(named, r, [{ key: "pic", value: "tom@" }])).toBe(true);
    expect(matchesTableFilters(named, r, [{ key: "issuedBy", value: "Král" }])).toBe(true);
    expect(matchesTableFilters(named, r, [{ key: "issuedBy", value: "libor@" }])).toBe(true);
    expect(matchesTableFilters(named, r, [{ key: "issuedBy", value: "Jana" }])).toBe(false);
    // Before the users are read: by e-mail, as before.
    expect(receivableCellText(r, "issuedBy")).toBe("libor@example.com");
    expect(receivableCellText(row({ holidayCover: "" }), "pic")).toBe("jana@example.com");
  });

  // Review of system-22: the cells show the name, and the column sorted by the e-mail behind it.
  it("sorts Person in Charge and Issued by by the name the list shows, an e-mail no user has among them", () => {
    const names: Record<string, string> = { "z.adam@example.com": "Adam Zelený", "eva@example.com": "Eva Nová", "b.zdenek@example.com": "Zdeněk Bureš" };
    const nameOf = (email: string) => names[email] ?? "";
    const rows = [
      row({ id: "eva", personInCharge: "eva@example.com", issuedBy: "eva@example.com" }),
      row({ id: "zdenek", personInCharge: "b.zdenek@example.com", issuedBy: "b.zdenek@example.com" }),
      row({ id: "unknown", personInCharge: "carl@example.com", issuedBy: " carl@example.com " }),
      row({ id: "adam", personInCharge: "z.adam@example.com", issuedBy: "z.adam@example.com" }),
    ];
    const order = (key: "personInCharge" | "issuedBy", by: NameOf | undefined) => [...rows].sort(byPerson((r) => r[key], by)).map((r) => r.id);
    expect(order("personInCharge", nameOf)).toEqual(["adam", "unknown", "eva", "zdenek"]);
    expect(order("issuedBy", nameOf)).toEqual(["adam", "unknown", "eva", "zdenek"]);
    // Before the users are read the cells show the e-mails, and so does the order.
    expect(order("personInCharge", undefined)).toEqual(["zdenek", "unknown", "eva", "adam"]);
    expect(personShown(" z.adam@example.com ", nameOf)).toBe("Adam Zelený");
    expect(personShown(" carl@example.com ", nameOf)).toBe("carl@example.com");
  });

  it("finds an invoice by a credit note's number in the number column", () => {
    expect(matchesTableFilters(TABLE, row({ creditNoteNumbers: ["CN2026CZFCL00000023-001"] }), [{ key: "number", value: "CN2026" }])).toBe(true);
    expect(matchesTableFilters(TABLE, row(), [{ key: "number", value: "CN2026" }])).toBe(false);
  });

  it("keeps the rows every check holds for, by the day it was made for", () => {
    const dueSoon = row({ dueDate: "2026-11-20", daysOverdue: 0, marks: [], agingBucket: "current" });
    expect(matchesTableFilters(TABLE, dueSoon, [check("Due this week")])).toBe(true);
    expect(matchesTableFilters(TABLE, row(), [check("Due this week")])).toBe(false);
    expect(matchesTableFilters(receivableTable("2026-11-21"), dueSoon, [check("Due this week")])).toBe(false);
    expect(matchesTableFilters(TABLE, row({ daysOverdue: 75 }), [check("over 60 days overdue")])).toBe(true);
    expect(matchesTableFilters(TABLE, row({ daysOverdue: 75 }), [check("Over 60 days overdue"), check("Prepayment")])).toBe(false);
  });

  it("ignores a saved check since renamed, and drops it from a saved set", () => {
    expect(matchesTableFilters(TABLE, row(), [check("Something old")])).toBe(true);
    expect(knownFilters(TABLE, [check("Something old"), check("To refund"), { key: "gone", value: "x" }, { key: "job", value: "CZ" }])).toEqual([check("To refund"), { key: "job", value: "CZ" }]);
  });
});

describe("the invoices' Columns", () => {
  it("shows the mock's columns at first, the optional ones off", () => {
    expect(TABLE.view.defaults).toEqual(RECEIVABLE_DEFAULT_COLUMNS);
    expect(TABLE.view.defaults).not.toContain("duzp");
    expect(TABLE.view.defaults).not.toContain("czk");
    expect(TABLE.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["duzp", "czk", "credited", "salesOwner", "pic", "issuedBy", "terms", "reminder"]));
    // One stable defaults array, whatever the day: the saved columns are read once.
    expect(receivableTable("2026-11-19").view).toBe(TABLE.view);
  });

  it("puts Status right after the number and Issued after Paid (A5), and keeps a set saved in the old order whole", () => {
    expect(RECEIVABLE_DEFAULT_COLUMNS).toEqual(["number", "status", "customer", "job", "due", "gross", "left", "currency", "paid", "issued"]);
    expect(TABLE.columns.slice(0, 10).map((c) => c.key)).toEqual(RECEIVABLE_DEFAULT_COLUMNS);
    // A set saved before the move (the old defaults, in their old order): nothing lost, nothing added - only the order is the table's.
    const saved = ["number", "customer", "job", "issued", "due", "gross", "left", "currency", "status", "paid"];
    expect(normalizeColumns(TABLE, saved)).toEqual(RECEIVABLE_DEFAULT_COLUMNS);
    expect(normalizeColumns(TABLE, ["number", "customer", "status", "czk"])).toEqual(["number", "status", "customer", "czk"]);
  });

  it("keeps the shown columns in table order, the number always among them", () => {
    expect(normalizeColumns(TABLE, ["czk", "customer", "nope"])).toEqual(["number", "customer", "czk"]);
    expect(normalizeColumns(TABLE, null)).toEqual(["number"]);
  });
});

describe("By customer's Filter panel", () => {
  const zeta: ReceivableCustomer = {
    customerId: "c-zeta",
    customer: "Zeta Logistik s.r.o.",
    salesOwner: "eva@example.com",
    currency: "CZK",
    unpaid: 184200,
    current: 0,
    d1to30: 60500,
    d31to60: 91200,
    d61to90: 32500,
    d90plus: 0,
    oldestDue: "2026-09-08",
    invoices: 4,
    creditLimit: 150000,
    creditCurrency: "CZK",
  };

  it("checks Over limit and debt over 60 days, and finds a Sales Owner by name", () => {
    const CUSTOMER_TABLE = customerTable((email) => (email === "eva@example.com" ? "Eva Nová" : ""));
    expect(matchesTableFilters(CUSTOMER_TABLE, customerRowsOf([zeta], new Map())[0]!, [{ key: "salesOwner", value: "nova" }])).toBe(true);
    const [over] = customerRowsOf([zeta], limitStates([zeta], { CZK: 1 }));
    const [under] = customerRowsOf([{ ...zeta, creditLimit: 500000 }], limitStates([{ ...zeta, creditLimit: 500000 }], { CZK: 1 }));
    expect(matchesTableFilters(CUSTOMER_TABLE, over!, [check("Over limit")])).toBe(true);
    expect(matchesTableFilters(CUSTOMER_TABLE, under!, [check("Over limit")])).toBe(false);
    expect(matchesTableFilters(CUSTOMER_TABLE, under!, [check("Owes over 60 days")])).toBe(true);
    expect(matchesTableFilters(CUSTOMER_TABLE, { ...under!, d61to90: 0 }, [check("Owes over 60 days")])).toBe(false);
    expect(customerCellText(over!, "customer")).toBe("Zeta Logistik s.r.o. Over limit");
    expect(over!.key).toBe("c-zeta|CZK");
  });

  it("shows the credit limit and the share of it used, for who is close (A15)", () => {
    const [over] = customerRowsOf([zeta], limitStates([zeta], { CZK: 1 }));
    const [under] = customerRowsOf([{ ...zeta, creditLimit: 200000 }], limitStates([{ ...zeta, creditLimit: 200000 }], { CZK: 1 }));
    expect(customerCellText(over!, "creditLimit")).toBe(`${formatAmount(150000, "CZK")} · 123 % used`);
    expect(customerCellText(under!, "creditLimit")).toBe(`${formatAmount(200000, "CZK")} · 92 % used`);
    expect(limitUsedPct(under!.limit!)).toBe(92);
    // no limit: nothing to show
    const [none] = customerRowsOf([{ ...zeta, creditLimit: 0 }], limitStates([{ ...zeta, creditLimit: 0 }], { CZK: 1 }));
    expect(customerCellText(none!, "creditLimit")).toBe("");
    // what has no rate today is named, not counted
    const eur = { ...zeta, currency: "EUR", unpaid: 1000 };
    const [part] = customerRowsOf([zeta, eur], limitStates([{ ...zeta, creditLimit: 200000 }, { ...eur, creditLimit: 200000 }], { CZK: 1 }));
    expect(customerCellText(part!, "creditLimit")).toBe(`${formatAmount(200000, "CZK")} · 92 % used (without ${formatAmount(1000, "EUR")})`);
  });
});
