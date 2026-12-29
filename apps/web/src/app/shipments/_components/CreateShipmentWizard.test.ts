import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";
import type { ShipmentItem } from "@/hooks/useShipments";
import { COPYABLE_FIELDS, DEFAULT_COPY_FIELDS, NUMBER_GIVEN_ON_CREATE, copyRequest, createLinked, wizardSubtitle } from "./CreateShipmentWizard";

// "Copy from Shipment" (User Council O9/M1, owner's answer Q5): the customer and what the job is come along.
const base = {
  tradeDirection: "Import",
  freightMode: "Sea Freight",
  department: "Operation Department",
  status: "Booking Confirmation Pending [IMP]",
  personInCharge: "anna@cto.cz",
};

const source = {
  id: "s1",
  jobNumber: "CZFCL00000059",
  customer: "Alfa s.r.o.",
  customerId: "c1",
  customerReference: "PO-4471",
  tradeDirection: "Export",
  freightMode: "Sea Freight",
  loadType: "Full Load",
  serviceType: "Door to Port",
  shippingLine: "Hapag-Lloyd",
  shipper: "Alfa s.r.o.",
  pol: "DEHAM",
  pod: "CNSHA",
  origin: "Prague",
  hsCode: "",
} as unknown as ShipmentItem;

describe("the fields offered for a copy", () => {
  it("offer the customer, its reference, direction, mode, load type, service type and shipping line", () => {
    for (const key of ["customer", "customerReference", "tradeDirection", "freightMode", "loadType", "serviceType", "shippingLine"]) {
      expect(COPYABLE_FIELDS).toContain(key);
    }
  });

  it("start ticked, all but the Customer Reference: a new job is a new order", () => {
    expect(DEFAULT_COPY_FIELDS.has("customerReference")).toBe(false);
    expect(COPYABLE_FIELDS.filter((key) => !DEFAULT_COPY_FIELDS.has(key))).toEqual(["customerReference"]);
  });
});

describe("copyRequest", () => {
  it("sends the source's customer, direction, mode, load type, service type and shipping line, not its reference by default", () => {
    const { request, copied, origin } = copyRequest(base, source, DEFAULT_COPY_FIELDS);
    expect(request).toMatchObject({
      customer: "Alfa s.r.o.",
      tradeDirection: "Export",
      freightMode: "Sea Freight",
      loadType: "Full Load",
      serviceType: "Door to Port",
      shippingLine: "Hapag-Lloyd",
      pol: "DEHAM",
      pod: "CNSHA",
      personInCharge: "anna@cto.cz",
    });
    expect(request).not.toHaveProperty("customerReference");
    expect(copied).toContain("customer");
    // The Origin goes by an update after the create; an empty field is not sent.
    expect(origin).toBe("Prague");
    expect(request).not.toHaveProperty("origin");
    expect(request).not.toHaveProperty("hsCode");
  });

  it("sends the Customer Reference when it is ticked", () => {
    const { request } = copyRequest(base, source, new Set([...DEFAULT_COPY_FIELDS, "customerReference"]));
    expect(request.customerReference).toBe("PO-4471");
  });

  it("keeps a blank job's Import by Sea and sends no customer when they are unticked", () => {
    const ticked = new Set([...DEFAULT_COPY_FIELDS].filter((key) => !["customer", "tradeDirection", "freightMode"].includes(key)));
    const { request, copied } = copyRequest(base, source, ticked);
    expect(request).toMatchObject({ tradeDirection: "Import", freightMode: "Sea Freight" });
    expect(request).not.toHaveProperty("customer");
    expect(copied).not.toContain("customer");
  });

  it("leaves the base request as it was", () => {
    copyRequest(base, source, DEFAULT_COPY_FIELDS);
    expect(base.tradeDirection).toBe("Import");
  });
});

// No number before the job exists (User Council O20/E17, owner's answer Q33): the one shown in advance was often not the one given.
describe("wizardSubtitle", () => {
  it("names no job number before the job is created", () => {
    expect(wizardSubtitle("ask-copy", "", "")).toBe(NUMBER_GIVEN_ON_CREATE);
    expect(wizardSubtitle("select-fields", "CZFCL00000059", "")).toBe("From CZFCL00000059 to a new job");
    expect(wizardSubtitle("confirm-costs", "CZFCL00000059", "")).toBe("From CZFCL00000059 to Costs Breakdown");
    for (const step of ["ask-copy", "select-fields", "confirm-costs"] as const) {
      expect(wizardSubtitle(step, "CZFCL00000059", "")).not.toMatch(/Job Number/);
    }
  });

  it("names the number the job was given once it is created", () => {
    expect(wizardSubtitle("created", "", "CZFCL00000060")).toBe("Job Number: CZFCL00000060");
  });
});

describe("a copy whose party was deleted from the Customer Database", () => {
  const links = { customerId: "k0", shipperId: "k1", consigneeId: "k2", agentId: "k4", agentPicContactId: "c4" };
  // The server: refuses the first link that names nobody, as resolveCustomerLinks does.
  const server = (deleted: Record<string, string>) =>
    vi.fn(async (params: object) => {
      const gone = Object.keys(deleted).find((key) => key in params);
      if (gone) throw new APIError(400, { code: ErrCode.InvalidArgument, message: `Unknown ${deleted[gone]}` });
      return { shipment: { id: "new" } } as never;
    });

  it("is created with every other party still linked, also when the agent or several of them are gone", async () => {
    const agentGone = server({ agentId: "agent" });
    await createLinked(agentGone, base, links);
    expect(agentGone.mock.lastCall![0]).toEqual({ ...base, customerId: "k0", shipperId: "k1", consigneeId: "k2" });
    const twoGone = server({ shipperId: "shipper", agentId: "agent" });
    await createLinked(twoGone, base, links);
    expect(twoGone.mock.lastCall![0]).toEqual({ ...base, customerId: "k0", consigneeId: "k2" });
  });

  it("fails as it is on any other refusal, tried once", async () => {
    const refused = vi.fn().mockRejectedValue(new APIError(400, { code: ErrCode.InvalidArgument, message: "Pick a user" }));
    await expect(createLinked(refused, base, links)).rejects.toThrow("Pick a user");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});

describe("the wizard's wiring", () => {
  const wizard = readFileSync(new URL("./CreateShipmentWizard.tsx", import.meta.url), "utf8");

  it("moves between the steps by goToStep, which keeps back the second click of a double-click", () => {
    expect(wizard).toMatch(/const goToStep = [^]*?swallowSecondClick\(window, \{ everyClick: true \}\);\s+setStep\(next\);/);
    expect(wizard).not.toMatch(/onClick=\{\(\) => setStep\(/);
  });

  it("creates from the version of the quote it shows, and reads the quote again when the server says it changed", () => {
    expect(wizard).toContain("expectedQuoteDataVersion: selectedQuote.dataVersion");
    expect(wizard).toMatch(/err\.code === ErrCode\.Aborted\) \{[^]*?await readQuote\(selectedQuote\.quoteNumber\)/);
  });
});
