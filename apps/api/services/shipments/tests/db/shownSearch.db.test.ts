import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { shownCustomsStatus } from "../../lib/managersCockpitExtra";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { cargoDimensionTable } from "../../schemas/cargoDimension.schema";
import { cargoItemTable } from "../../schemas/cargoItem.schema";
import { commercialInvoiceTable } from "../../schemas/commercialInvoice.schema";
import { containerTable } from "../../schemas/container.schema";
import { shipmentTable, type NewShipmentRecord } from "../../schemas/shipment.schema";
import { shipmentAttachmentTable } from "../../schemas/shipmentAttachment.schema";

// The Shipments and Customs search in the columns whose value is worked out from the job's rows and
// documents: what the grid shows is what is found, against the shipments database. Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

// Without figures or the letters of a word searched for: the Internal Reference is always searched.
let jobs = 0;
const newJob = async (companyId: string, over: Partial<Omit<NewShipmentRecord, "companyId" | "jobNumber">> = {}) => {
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: "Q".repeat(++jobs), ...over }).returning();
  return row!;
};
type Job = { id: string; companyId: string };
const of = (job: Job) => ({ companyId: job.companyId, shipmentId: job.id });
type Papers = { documentType: string; customsStatus: "" | "approved" | "declined"; deletedAt?: Date }[];
const files = async (job: Job, papers: Papers) => {
  if (papers.length) await db.insert(shipmentAttachmentTable).values(papers.map((p) => ({ ...of(job), fileName: "file.pdf", ...p })));
};

const found = async (companyId: string, search: string, ...searchColumns: string[]) => {
  const { data, total } = await shipmentRepository.listFiltered(companyId, { search, searchColumns: searchColumns.length ? searchColumns : undefined, limit: 200, offset: 0, sortDirection: "asc" });
  expect(total).toBe(data.length);
  return data.map((s) => s.id).sort();
};
const ids = (...rows: { id: string }[]) => rows.map((r) => r.id).sort();

describe("the search in a customs status", () => {
  it("finds a job by the status it shows, whatever is stored", async () => {
    const companyId = randomUUID();
    const OK: Papers = [{ documentType: "Invoice", customsStatus: "approved" }, { documentType: "Packing list", customsStatus: "approved" }];
    const cases: { stored: string; papers: Papers }[] = [
      { stored: "", papers: [] },
      { stored: "Customs Cleared/Released", papers: [] },
      { stored: "", papers: [OK[0]!] },
      { stored: "", papers: [OK[0]!, { documentType: "Packing list", customsStatus: "declined" }] },
      { stored: "", papers: [OK[0]!, { documentType: "Packing list", customsStatus: "" }] },
      { stored: "", papers: OK },
      { stored: "", papers: [...OK, { documentType: "Invoice", customsStatus: "declined" }] },
      { stored: "Under Customs Clearance", papers: OK },
      { stored: "Customs Cleared/Released", papers: OK },
      { stored: "Customs Cleared/Released", papers: [...OK, { documentType: "Invoice", customsStatus: "" }] },
      { stored: "Customs Cleared/Released", papers: [...OK, { documentType: "Invoice", customsStatus: "", deletedAt: new Date() }] },
    ];
    const rows: { id: string; shown: string }[] = [];
    for (const { stored, papers } of cases) {
      const job = await newJob(companyId, { customsStatus: stored as NewShipmentRecord["customsStatus"] });
      await files(job, papers);
      rows.push({ id: job.id, shown: shownCustomsStatus(stored, papers.filter((p) => !p.deletedAt)) });
    }
    for (const word of ["waiting", "Pending", "verified", "paperwork", "under", "clearance", "released", "customs"]) {
      expect(await found(companyId, word, "customsStatus"), word).toEqual(ids(...rows.filter((r) => r.shown.toLowerCase().includes(word.toLowerCase()))));
    }
  });

  it("finds a received tick by Yes and No, set by hand or following the documents", async () => {
    const companyId = randomUUID();
    const byDocument = await newJob(companyId);
    await files(byDocument, [{ documentType: "Invoice", customsStatus: "" }]);
    const declined = await newJob(companyId);
    await files(declined, [{ documentType: "Invoice", customsStatus: "declined" }]);
    const byHand = await newJob(companyId, { csRecvInvoice: "yes" });
    const takenOff = await newJob(companyId, { csRecvInvoice: "no" });
    await files(takenOff, [{ documentType: "Invoice", customsStatus: "approved" }]);
    expect(await found(companyId, "yes", "csRecvInvoice")).toEqual(ids(byDocument, byHand));
    expect(await found(companyId, "No", "csRecvInvoice")).toEqual(ids(declined, takenOff));
  });
});

describe("the search in what the cargo rows give", () => {
  it("finds a description, an HS code and a package type of the rows; the stored one only where the rows give none", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const byRows = await newJob(companyId, { cargoDescription: "Old furniture", hsCode: "9401" });
    await db.insert(cargoItemTable).values([
      { ...of(byRows), cargoDescription: "Šicí stroje", hsCode: "845210", packageType: "Pallets" },
      { ...of(byRows), cargoDescription: "Removed goods", deletedAt: new Date() },
    ]);
    const stored = await newJob(companyId, { cargoDescription: "Old furniture", typeOfPackages: "Cartons" });
    await db.insert(containerTable).values({ ...of(byRows), packageType: "Crates" });
    const elsewhere = await newJob(other);
    await db.insert(cargoItemTable).values({ ...of(elsewhere), cargoDescription: "Šicí stroje" });

    expect(await found(companyId, "sici stroje", "cargoDescription")).toEqual(ids(byRows));
    expect(await found(companyId, "furniture", "cargoDescription")).toEqual(ids(stored));
    expect(await found(companyId, "removed", "cargoDescription")).toEqual([]);
    expect(await found(companyId, "8452", "hsCode")).toEqual(ids(byRows));
    expect(await found(companyId, "9401", "hsCode")).toEqual([]);
    expect(await found(companyId, "pallets", "typeOfPackages")).toEqual(ids(byRows));
    expect(await found(companyId, "crates", "typeOfPackages")).toEqual(ids(byRows));
    expect(await found(companyId, "cartons", "typeOfPackages")).toEqual(ids(stored));
    // Without chosen columns - all fields and the main search - the rows are searched too.
    expect(await found(companyId, "sici")).toEqual(ids(byRows));
    expect((await shipmentRepository.searchMain(companyId, "845210", 10)).rows.map((r) => r.id)).toEqual([byRows.id]);
  });

  it("finds a word however the rows write its letters, and words of several columns together", async () => {
    const companyId = randomUUID();
    const texts = ["ŠICÍ STROJE", "s\u030cici\u0301 stroje", "ŁÓDŹ", "\u212Aabel", "100% [a](b)* c\\d", "ΣΑΣ"];
    const jobsOf = await Promise.all(texts.map(() => newJob(companyId)));
    await db.insert(cargoItemTable).values(texts.map((cargoDescription, at) => ({ ...of(jobsOf[at]!), cargoDescription })));
    const at = (...places: number[]) => ids(...places.map((place) => jobsOf[place]!));
    for (const [word, places] of [["Šicí", [0, 1]], ["lodz", [2]], ["kabel", [3]], ["100%", [4]], ["[a](b)*", [4]], ["c\\d", [4]], ["σας", [5]], ["1_0", []]] as const) {
      expect(await found(companyId, word, "cargoDescription"), word).toEqual(at(...places));
    }
    await db.insert(containerTable).values({ ...of(jobsOf[0]!), type: "20' GP", packages: "45" });
    expect(await found(companyId, "stroje 45 gp waiting", "cargoDescription", "pcs", "containerTypeSummary", "customsStatus")).toEqual(at(0));
  });

  it("finds Colli, the weight in kg and the volume as the grid shows them", async () => {
    const companyId = randomUUID();
    // Two containers win over the cargo row and the dimension row.
    const boxed = await newJob(companyId, { pcs: "77" });
    await db.insert(containerTable).values([{ ...of(boxed), packages: "1 000", type: "40' HC", teu: "2" }, { ...of(boxed), packages: "250", type: "40' HC", teu: "2" }]);
    await db.insert(cargoItemTable).values({ ...of(boxed), pieces: "33" });
    const measured = await newJob(companyId, { totalWeightTons: "9.0000", totalVolumeCbm: "9.0000" });
    await db.insert(cargoDimensionTable).values([
      { ...of(measured), pieces: "10", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "150.5" },
      { ...of(measured), pieces: "2", volumePerPcM3: "0.25" },
    ]);
    const typed = await newJob(companyId, { pcs: "77", totalWeightTons: "1.2345", totalVolumeCbm: "1152.5000" });

    for (const typedWord of ["1250", "1,250"]) expect(await found(companyId, typedWord, "pcs")).toEqual(ids(boxed));
    expect(await found(companyId, "33", "pcs")).toEqual([]);
    expect(await found(companyId, "12", "pcs")).toEqual(ids(boxed, measured));
    expect(await found(companyId, "77", "pcs")).toEqual(ids(typed));
    expect(await found(companyId, "1505", "totalWeightTons")).toEqual(ids(measured));
    expect(await found(companyId, "9000", "totalWeightTons")).toEqual([]);
    expect(await found(companyId, "1234.5", "totalWeightTons")).toEqual(ids(typed));
    // 10 × 0.96 + 2 × 0.25
    expect(await found(companyId, "10.1", "totalVolumeCbm")).toEqual(ids(measured));
    expect(await found(companyId, "1,152.5", "totalVolumeCbm")).toEqual(ids(typed));
    expect(await found(companyId, "2× 40'", "containerTypeSummary")).toEqual(ids(boxed));
    expect(await found(companyId, "4", "totalTeu")).toEqual(ids(boxed));
  });

  it("finds the invoice value as the invoices' total per currency, and the deadline as it is shown", async () => {
    const companyId = randomUUID();
    const invoiced = await newJob(companyId, { customsDeadline: "2026-12-24 10:00" });
    await db.insert(commercialInvoiceTable).values([
      { ...of(invoiced), value: "12 000,50", currency: "usd" },
      { ...of(invoiced), value: "500", currency: "USD" },
      { ...of(invoiced), value: "1,250.00", currency: "EUR" },
      { ...of(invoiced), value: "to follow", currency: "GBP" },
    ]);
    const typed = await newJob(companyId, { commercialInvoiceValue: "777.00" });
    expect(await found(companyId, "12,500.5 USD", "commercialInvoiceValue")).toEqual(ids(invoiced));
    expect(await found(companyId, "1250", "commercialInvoiceValue")).toEqual(ids(invoiced));
    expect(await found(companyId, "gbp", "commercialInvoiceValue")).toEqual([]);
    expect(await found(companyId, "777", "commercialInvoiceValue")).toEqual(ids(typed));
    expect(await found(companyId, "24.12.2026", "customsDeadline")).toEqual(ids(invoiced));
    expect(await found(companyId, "2026-12-24", "customsDeadline")).toEqual(ids(invoiced));
  });
});
