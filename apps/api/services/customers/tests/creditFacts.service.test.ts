import { beforeEach, describe, expect, it, vi } from "vitest";

// What the managers' pages count a customer as owing (fault 280): Invoicing's own figures and the rows typed by hand,
// and this list alone only when Invoicing can't be asked.
const clients = vi.hoisted(() => ({ customersOwed: vi.fn() }));
vi.mock("~encore/clients", () => ({ invoicing: { _internalCustomersOwed: clients.customersOwed } }));
const list = vi.hoisted(() => ({ owedEntriesOf: vi.fn() }));
vi.mock("../repositories/customerInvoice.repository", () => ({ customerInvoiceRepository: list }));
const customers = vi.hoisted(() => ({ creditLimitsOf: vi.fn() }));
vi.mock("../repositories/customer.repository", () => ({ customerRepository: customers }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { creditFactsService as service } from "../services/creditFacts.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const A = "3f2b8c1a-0d4e-4c55-9a7b-1e2d3c4b5a69";
const entry = (amount: number, over = {}) => ({ customerId: A, currency: "CZK", amount, leftToPay: null, status: "Open", dueDate: "2020-01-01", ...over });

beforeEach(() => {
  vi.resetAllMocks();
  customers.creditLimitsOf.mockResolvedValue([{ id: A, creditLimit: 1000, currency: "CZK" }]);
});

describe("factsOf", () => {
  it("adds the rows typed by hand to Invoicing's own figures", async () => {
    clients.customersOwed.mockResolvedValue({ customers: [{ customerId: A, owed: { unpaid: [{ currency: "CZK", amount: 700 }], overdueCount: 1, oldestOverdueDue: "2026-11-01" } }] });
    list.owedEntriesOf.mockResolvedValue([entry(300)]);
    const [facts] = await service.factsOf(COMPANY, [A]);
    expect(list.owedEntriesOf).toHaveBeenCalledWith(COMPANY, [A], { typedOnly: true });
    expect(facts).toMatchObject({ customerId: A, unpaid: [{ currency: "CZK", amount: 1000 }], overdueCount: 2, oldestOverdueDue: "2020-01-01" });
  });

  it("counts the customer's list when Invoicing can't be asked", async () => {
    clients.customersOwed.mockRejectedValue(new Error("down"));
    list.owedEntriesOf.mockResolvedValue([entry(300), entry(50)]);
    expect(await service.factsOf(COMPANY, [A])).toMatchObject([{ unpaid: [{ currency: "CZK", amount: 350 }], overdueCount: 2 }]);
    expect(list.owedEntriesOf).toHaveBeenCalledWith(COMPANY, [A]);
  });
});

describe("owedByHand", () => {
  it("answers only the rows typed by hand, per currency", async () => {
    list.owedEntriesOf.mockResolvedValue([entry(300), entry(10, { currency: "EUR" })]);
    expect(await service.owedByHand(COMPANY, [A, "nope"])).toEqual([
      { customerId: A, currency: "CZK", amount: 300 },
      { customerId: A, currency: "EUR", amount: 10 },
    ]);
  });
});
