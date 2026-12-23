import { beforeEach, describe, expect, it, vi } from "vitest";

const addresses = vi.hoisted(() => ({
  createWithSeat: vi.fn(),
  updateWithSeat: vi.fn(),
  softDeleteWithSeat: vi.fn(),
  moveBilling: vi.fn(),
  findLive: vi.fn(),
}));
const requireLive = vi.hoisted(() => vi.fn());
// Logo links are signed with a secret, which needs the Encore runtime.
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("../repositories/customerAddress.repository", () => ({ customerAddressRepository: addresses }));
vi.mock("../services/customer.service", () => ({ customerService: { requireLive } }));
// The Encore runtime isn't loaded under vitest; APIError only needs to carry its message here.
vi.mock("encore.dev/api", () => ({
  APIError: {
    notFound: (msg: string) => new Error(msg),
    invalidArgument: (msg: string) => new Error(msg),
    alreadyExists: (msg: string) => new Error(msg),
    aborted: (msg: string) => new Error(msg),
    permissionDenied: (msg: string) => new Error(msg),
  },
}));

import { customerAddressService } from "../services/customerAddress.service";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const now = new Date("2026-10-14T08:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({
  id: "a1", customerId: "c1", companyId: COMPANY, types: ["Pickup"], label: "", street: "Průmyslová 5", city: "Kolín", postalCode: "280 02",
  country: "CZ", createdAt: now, updatedAt: now, deletedAt: null, ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("customer addresses", () => {
  it("are added under a live customer of the company, trimmed, the country in capitals", async () => {
    requireLive.mockResolvedValue({ id: "c1" });
    addresses.createWithSeat.mockResolvedValue(row());
    const item = await customerAddressService.create(COMPANY, "c1", {
      types: ["Pickup"], label: " Plant ", street: " Průmyslová 5 ", city: "Kolín", postalCode: "280 02", country: "cz",
    });
    expect(requireLive).toHaveBeenCalledWith("c1", COMPANY);
    expect(addresses.createWithSeat).toHaveBeenCalledWith(COMPANY, {
      customerId: "c1", types: ["Pickup"], label: "Plant", street: "Průmyslová 5", city: "Kolín", postalCode: "280 02", country: "CZ",
    });
    expect(item).not.toHaveProperty("companyId");
    expect(item.createdAt).toBe(now.toISOString());
  });

  it("keep each type once, in the list's order, and need at least one", async () => {
    requireLive.mockResolvedValue({ id: "c1" });
    addresses.createWithSeat.mockResolvedValue(row({ types: ["Registered", "Pickup", "Delivery"] }));
    const item = await customerAddressService.create(COMPANY, "c1", {
      types: ["Delivery", "Registered", "Pickup", "Delivery"], street: "a", city: "b", postalCode: "c", country: "CZ",
    });
    expect(addresses.createWithSeat).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ types: ["Registered", "Pickup", "Delivery"] }));
    expect(item.types).toEqual(["Registered", "Pickup", "Delivery"]);
    await expect(customerAddressService.update("a1", COMPANY, { types: [] })).rejects.toThrow("Choose at least one type");
    expect(addresses.updateWithSeat).not.toHaveBeenCalled();
  });

  // Test Council S7-03: the Registered address's country is copied onto the company, and it decides whether the Czech
  // VAT register's rules apply to what we pay a haulier.
  it("leave the country of a supplier's registered address to a manager", async () => {
    const REFUSED = "Only a manager can change the country of a supplier's registered address";
    const haulier = { id: "c1", roles: ["haulier"], country: "CZ" };
    requireLive.mockResolvedValue(haulier);
    addresses.findLive.mockResolvedValue(row({ types: ["Registered"], country: "CZ" }));
    addresses.updateWithSeat.mockResolvedValue(row({ types: ["Registered"] }));
    addresses.createWithSeat.mockResolvedValue(row({ types: ["Registered"] }));

    // The seat moved abroad, another address made the seat, a new seat in another country: a plain user's is refused.
    await expect(customerAddressService.update("a1", COMPANY, { country: "sk" }, "user")).rejects.toThrow(REFUSED);
    addresses.findLive.mockResolvedValue(row({ types: ["Pickup"], country: "SK" }));
    await expect(customerAddressService.update("a1", COMPANY, { addTypes: ["Registered"] }, "user")).rejects.toThrow(REFUSED);
    await expect(customerAddressService.update("a1", COMPANY, { types: ["Registered", "Pickup"] }, "user")).rejects.toThrow(REFUSED);
    await expect(customerAddressService.create(COMPANY, "c1", { types: ["Registered"], street: "a", city: "b", postalCode: "c", country: "SK" }, "user")).rejects.toThrow(REFUSED);
    expect(addresses.updateWithSeat).not.toHaveBeenCalled();
    expect(addresses.createWithSeat).not.toHaveBeenCalled();

    // A manager may; so may a plain user who leaves the seat's country alone, or edits another address.
    await customerAddressService.update("a1", COMPANY, { addTypes: ["Registered"] }, "manager");
    addresses.findLive.mockResolvedValue(row({ types: ["Registered"], country: "CZ" }));
    await customerAddressService.update("a1", COMPANY, { street: "Nová 1" }, "user");
    await customerAddressService.update("a1", COMPANY, { country: "CZ" }, "user");
    addresses.findLive.mockResolvedValue(row({ types: ["Pickup"], country: "CZ" }));
    await customerAddressService.update("a1", COMPANY, { country: "SK" }, "user");
    await customerAddressService.create(COMPANY, "c1", { types: ["Registered"], street: "a", city: "b", postalCode: "c", country: "CZ" }, "user");
    expect(addresses.updateWithSeat).toHaveBeenCalledTimes(4);

    // Review 3, minor 1: a seat whose country already differs from the company's (older data) is not held against a
    // plain user's ordinary edit - only a write that changes the seat's country is judged.
    addresses.findLive.mockResolvedValue(row({ types: ["Registered"], country: "SK" }));
    await customerAddressService.update("a1", COMPANY, { types: ["Registered", "Pickup"] }, "user");
    await customerAddressService.update("a1", COMPANY, { country: "SK", street: "Nová 2" }, "user");
    await expect(customerAddressService.update("a1", COMPANY, { country: "PL" }, "user")).rejects.toThrow(REFUSED);
    expect(addresses.updateWithSeat).toHaveBeenCalledTimes(6);
    addresses.updateWithSeat.mockClear();
    addresses.updateWithSeat.mockResolvedValue(row({ types: ["Registered"] }));
    for (let i = 0; i < 4; i++) await customerAddressService.update("a1", COMPANY, { street: "Nová 3" }, "user");

    // A company that is a customer only keeps its addresses anyone's to edit.
    requireLive.mockResolvedValue({ id: "c1", roles: ["customer"], country: "CZ" });
    addresses.findLive.mockResolvedValue(row({ types: ["Registered"], country: "CZ" }));
    await customerAddressService.update("a1", COMPANY, { country: "SK" }, "user");
    expect(addresses.updateWithSeat).toHaveBeenCalledTimes(5);
  });

  it("can't be added under a customer that isn't live in the company", async () => {
    requireLive.mockRejectedValue(new Error("Customer not found"));
    await expect(
      customerAddressService.create(COMPANY, "x", { types: ["Billing"], street: "a", city: "b", postalCode: "c", country: "CZ" }),
    ).rejects.toThrow("Customer not found");
    expect(addresses.createWithSeat).not.toHaveBeenCalled();
  });

  it("change only what is sent, and report one that is gone", async () => {
    addresses.updateWithSeat.mockResolvedValueOnce(row({ city: "Praha" })).mockResolvedValueOnce(null);
    await customerAddressService.update("a1", COMPANY, { city: " Praha " });
    expect(addresses.updateWithSeat).toHaveBeenCalledWith("a1", COMPANY, { city: "Praha" });
    await expect(customerAddressService.update("a1", COMPANY, { city: "Brno" })).rejects.toThrow("Address not found");
  });

  it("refuses a field of only spaces instead of storing it empty", async () => {
    await expect(customerAddressService.update("a1", COMPANY, { street: "   " })).rejects.toThrow("street is required");
    expect(addresses.updateWithSeat).not.toHaveBeenCalled();
  });

  it("are deleted through the write that also keeps the customer's seat columns in step, and report one that is gone", async () => {
    addresses.softDeleteWithSeat.mockResolvedValueOnce(row({ types: ["Registered"] })).mockResolvedValueOnce(null);
    await customerAddressService.softDelete("a1", COMPANY);
    expect(addresses.softDeleteWithSeat).toHaveBeenCalledWith("a1", COMPANY);
    await expect(customerAddressService.softDelete("a1", COMPANY)).rejects.toThrow("Address not found");
  });

  it("answers a second registered address plainly instead of with a 500", async () => {
    requireLive.mockResolvedValue({ id: "c1" });
    addresses.createWithSeat.mockRejectedValueOnce(Object.assign(new Error("Failed query"), { cause: { code: "23505" } }));
    await expect(
      customerAddressService.create(COMPANY, "c1", { types: ["Registered"], street: "A 1", city: "Praha", postalCode: "110 00", country: "CZ" }),
    ).rejects.toThrow("already has a registered address");
  });

  it("tells a second billing address apart from a second registered address", async () => {
    requireLive.mockResolvedValue({ id: "c1" });
    const second = Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "customer_address_one_billing" } });
    addresses.createWithSeat.mockRejectedValueOnce(second);
    await expect(
      customerAddressService.create(COMPANY, "c1", { types: ["Billing"], street: "A 1", city: "Praha", postalCode: "110 00", country: "CZ" }),
    ).rejects.toThrow("add this one without Billing");
    // Moving Billing at the same moment as somebody else: reload, not "use Use for invoices".
    addresses.moveBilling.mockRejectedValueOnce(second);
    await expect(customerAddressService.makeBilling("a1", COMPANY)).rejects.toThrow("changed by someone else at the same moment");
  });

  it("says so when the seat moved to a country where another customer has the same registration number", async () => {
    requireLive.mockResolvedValue({ id: "c1" });
    addresses.createWithSeat.mockRejectedValueOnce(Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "customer_company_country_ico_unique" } }));
    await expect(
      customerAddressService.create(COMPANY, "c1", { types: ["Registered"], street: "Weg 1", city: "Wien", postalCode: "1010", country: "AT" }),
    ).rejects.toThrow("Another customer in that country has the same registration number");
  });

  it("makes an address the billing address through the write that moves Billing, and reports one that is gone", async () => {
    addresses.moveBilling.mockResolvedValueOnce(row({ types: ["Billing", "Pickup"] }));
    const item = await customerAddressService.makeBilling("a1", COMPANY);
    expect(addresses.moveBilling).toHaveBeenCalledWith("a1", COMPANY, undefined);
    expect(item.types).toEqual(["Billing", "Pickup"]);
    addresses.moveBilling.mockResolvedValueOnce(null);
    await expect(customerAddressService.makeBilling("gone", COMPANY)).rejects.toThrow("Address not found");
  });

  // Review of system-23: "Add to the Registered address" sent the whole list as the page last read it, so a
  // Billing moved to the address meanwhile ("Use for invoices" in another tab) was taken off it again.
  it("is not made the billing address over a colleague's choice", async () => {
    const asks = (billingId: string) =>
      addresses.moveBilling.mockImplementationOnce(async (_id: string, _company: string, check?: (id: string) => void) => {
        check?.(billingId);
        return row({ types: ["Billing"] });
      });
    asks("a3");
    await expect(customerAddressService.makeBilling("a1", COMPANY, "a2")).rejects.toThrow("Someone else changed the billing address meanwhile: reload the page and make your change again");
    asks("a2");
    await expect(customerAddressService.makeBilling("a1", COMPANY, "a2")).resolves.toMatchObject({ types: ["Billing"] });
  });

  it("is not saved over a colleague's change, judged on the row as it is locked", async () => {
    const shown = { types: ["Pickup" as const], label: "", street: "Průmyslová 5", city: "Kolín", postalCode: "280 02", country: "CZ" };
    const locks = (over: Record<string, unknown>) =>
      addresses.updateWithSeat.mockImplementationOnce(async (_id: string, _company: string, change: (locked: unknown) => unknown) => row({ ...over, ...(change(row(over)) as object) }));
    const sent = { ...shown, street: "Nová 1" };
    locks({ city: "Kutná Hora" });
    await expect(customerAddressService.update("a1", COMPANY, sent, "manager", shown)).rejects.toThrow("Someone else changed this address meanwhile: reload the page and make your change again");
    locks({ types: ["Pickup", "Billing"] });
    await expect(customerAddressService.update("a1", COMPANY, sent, "manager", shown)).rejects.toThrow("Someone else changed this address");
    // Only its site or its time of change moved, or it is stored already as sent.
    locks({ updatedAt: new Date() });
    await expect(customerAddressService.update("a1", COMPANY, sent, "manager", shown)).resolves.toMatchObject({ street: "Nová 1" });
    locks({ street: "Nová 1" });
    await expect(customerAddressService.update("a1", COMPANY, sent, "manager", shown)).resolves.toMatchObject({ street: "Nová 1" });
  });

  it("add types to the address as the write finds it, not as the page last read it", async () => {
    // The write hands the change the row it locked: meanwhile made [Registered, Billing].
    addresses.updateWithSeat.mockImplementationOnce(async (_id: string, _c: string, change: unknown) =>
      row(typeof change === "function" ? change({ types: ["Registered", "Billing"] }) : (change as Record<string, unknown>)),
    );
    const item = await customerAddressService.update("a1", COMPANY, { addTypes: ["Pickup", "Registered"] });
    expect(addresses.updateWithSeat).toHaveBeenCalledWith("a1", COMPANY, expect.any(Function));
    expect(item.types).toEqual(["Registered", "Billing", "Pickup"]);
  });

  it("refuses types added together with the whole list, or no known type to add", async () => {
    await expect(customerAddressService.update("a1", COMPANY, { types: ["Registered"], addTypes: ["Pickup"] })).rejects.toThrow("not both");
    await expect(customerAddressService.update("a1", COMPANY, { addTypes: [] })).rejects.toThrow("Choose at least one type");
    expect(addresses.updateWithSeat).not.toHaveBeenCalled();
  });

  it("change the whole list of types as the Edit dialog sends it", async () => {
    addresses.updateWithSeat.mockResolvedValueOnce(row({ types: ["Registered", "Pickup"] }));
    await customerAddressService.update("a1", COMPANY, { types: ["Pickup", "Registered"] });
    expect(addresses.updateWithSeat).toHaveBeenCalledWith("a1", COMPANY, { types: ["Registered", "Pickup"] });
  });

  it("tells a site given to the address by another save at the same moment apart from a second registered address", async () => {
    const race = Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "customer_site_one_per_address" } });
    addresses.updateWithSeat.mockRejectedValueOnce(race);
    await expect(customerAddressService.update("a1", COMPANY, { types: ["Pickup"] })).rejects.toThrow("changed by someone else at the same moment");
  });
});
