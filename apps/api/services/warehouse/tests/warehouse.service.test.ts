import { beforeEach, describe, expect, it, vi } from "vitest";

const tasks = vi.hoisted(() => ({
  getByIdForCompany: vi.fn(),
  updateForCompany: vi.fn(),
  createForCompany: vi.fn(),
  findForShipment: vi.fn(),
  ensureForShipment: vi.fn(),
  createTruck: vi.fn(),
  softDeleteForShipment: vi.fn(),
}));
const sections = vi.hoisted(() => ({ findManyBySection: vi.fn(), findByShipmentAndSection: vi.fn(), upsert: vi.fn(), upsertIfUnchanged: vi.fn(), softDeleteForShipment: vi.fn(), patchKeys: vi.fn() }));
const shipments = vi.hoisted(() => ({ assertShipmentExists: vi.fn() }));
const notice = vi.hoisted(() => ({ tellOperations: vi.fn() }));
vi.mock("../repositories/warehouseTask.repository", () => ({ warehouseTaskRepository: tasks }));
vi.mock("../repositories/warehouseSection.repository", () => ({ warehouseSectionRepository: sections }));
vi.mock("../../../lib/shipmentRefs", () => shipments);
vi.mock("../../../lib/operationsNotice", () => notice);
// The Encore runtime isn't loaded under vitest; APIError only needs to carry its code and message here.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
// The Warehouse Concept's plates of the jobs whose live pick-up is the Concept's (mock council C2).
const concept = vi.hoisted(() => ({ _internalConceptPickupPlates: vi.fn(), _internalSwitchedJobs: vi.fn(), _internalWarehouseSwitchState: vi.fn() }));
vi.mock("~encore/clients", () => ({ warehouseConcept: concept }));

import { pickupLicensePlates, remeasuredFigures, taskChanges, toSection, warehouseService } from "../services/warehouse.service";

const COMPANY = "c1";
const SHIPMENT = "11111111-1111-1111-1111-111111111111";

beforeEach(() => vi.clearAllMocks());

describe("warehouse sections", () => {
  it("accepts only the known sections, without echoing what was sent", () => {
    expect(toSection("customs")).toBe("customs");
    expect(() => toSection("<script>")).toThrow("Unknown section; use one of: job, customs, pickup, invoicing");
  });

  it("checks the shipment before its first section is saved", async () => {
    sections.findByShipmentAndSection.mockResolvedValue(null);
    shipments.assertShipmentExists.mockRejectedValueOnce(new Error("Shipment not found"));
    await expect(warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, {})).rejects.toThrow("Shipment not found");
    expect(sections.upsert).not.toHaveBeenCalled();
    shipments.assertShipmentExists.mockRejectedValueOnce(new Error("Shipment not found"));
    await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "notes", value: "x", expected: "" }])).rejects.toThrow("Shipment not found");
    expect(sections.patchKeys).not.toHaveBeenCalled();
  });

  it("refuses reading a section by an id that is not a shipment's, before it reaches SQL (SHP-2589)", async () => {
    await expect(warehouseService.getSection("abc", "job", COMPANY)).rejects.toMatchObject({ code: "invalid_argument", message: "Not a shipment id" });
    expect(sections.findByShipmentAndSection).not.toHaveBeenCalled();
  });
});

// Owl Council 2, M6 / T2: once the company works in Warehouse Concept, a job that is a position there
// has its warehouse details there - this module's sections of it are read-only.
describe("the switch-over's fence", () => {
  it("refuses saving the sections of a job whose warehouse work is in Warehouse Concept", async () => {
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: [SHIPMENT], today: "2026-12-01" });
    const refused = { code: "failed_precondition", message: expect.stringContaining("warehouse work is in Warehouse Concept") };
    await expect(warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, {})).rejects.toMatchObject(refused);
    await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "notes", value: "x", expected: "" }])).rejects.toMatchObject(refused);
    await expect(warehouseService.informOperations(SHIPMENT, COMPANY, "")).rejects.toMatchObject(refused);
    expect(concept._internalSwitchedJobs).toHaveBeenCalledWith({ shipmentIds: [SHIPMENT] });
    expect(sections.upsert).not.toHaveBeenCalled();
    expect(sections.patchKeys).not.toHaveBeenCalled();
  });

  it("saves as before for any other job, and when Warehouse Concept does not answer", async () => {
    sections.findByShipmentAndSection.mockResolvedValue({ id: "s1" });
    sections.upsert.mockResolvedValue({ id: "s1", shipmentId: SHIPMENT, section: "pickup", data: {}, version: 1, createdAt: new Date(), updatedAt: new Date() });
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: [], today: "2026-12-01" });
    await warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, {});
    concept._internalSwitchedJobs.mockRejectedValue(new Error("down"));
    await warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, {});
    expect(sections.upsert).toHaveBeenCalledTimes(2);
  });

  it("saved with the version the page read, is refused when someone saved meanwhile (SHP-1307)", async () => {
    sections.findByShipmentAndSection.mockResolvedValue({ id: "s1" });
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: [], today: "2026-12-01" });
    sections.upsertIfUnchanged.mockResolvedValueOnce(null);
    await expect(warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, { pin: "1234" }, "2026-12-01T09:00:00.000Z")).rejects.toMatchObject({ code: "aborted" });
    const at = new Date("2026-12-01T10:00:00Z");
    sections.upsertIfUnchanged.mockResolvedValueOnce({ id: "s1", shipmentId: SHIPMENT, section: "pickup", data: { pin: "1234" }, createdAt: at, updatedAt: at });
    await expect(warehouseService.upsertSection(SHIPMENT, "pickup", COMPANY, { pin: "1234" }, "")).resolves.toMatchObject({ updatedAt: at.toISOString() });
    expect(sections.upsertIfUnchanged).toHaveBeenLastCalledWith(SHIPMENT, "pickup", COMPANY, { pin: "1234" }, "");
    expect(sections.upsert).not.toHaveBeenCalled();
  });

  it("answers the company's switch for the screens, and Live when it can't be read", async () => {
    concept._internalWarehouseSwitchState.mockResolvedValue({ mode: "concept", cutoverDay: "2026-12-01", switched: true });
    expect(await warehouseService.mode()).toEqual({ mode: "concept", cutoverDay: "2026-12-01", switched: true });
    concept._internalWarehouseSwitchState.mockRejectedValue(new Error("down"));
    expect(await warehouseService.mode()).toEqual({ mode: "live", cutoverDay: "", switched: false });
  });

  // Test Council S4-11: "live" for a moment sent a switched company's people off their Concept pages.
  it("answers the screens an error, not Live, when the switch can't be read", async () => {
    concept._internalWarehouseSwitchState.mockResolvedValue({ mode: "concept", cutoverDay: "2026-12-01", switched: true });
    expect(await warehouseService.modeForScreens()).toEqual({ mode: "concept", cutoverDay: "2026-12-01", switched: true });
    concept._internalWarehouseSwitchState.mockResolvedValue({ mode: "live", cutoverDay: "", switched: false });
    expect(await warehouseService.modeForScreens()).toEqual({ mode: "live", cutoverDay: "", switched: false });
    concept._internalWarehouseSwitchState.mockRejectedValue(new Error("down"));
    await expect(warehouseService.modeForScreens()).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("Pick-up license plates", () => {
  const rows = (...plates: string[]) => JSON.stringify(plates.map((licensePlate) => ({ haulier: "H", licensePlate, driver: "D" })));

  it("reads the plate of the rows as they are stored", () => {
    expect(pickupLicensePlates({ pin: "1234", rows: rows("1AB 2345") })).toBe("1AB 2345");
  });

  it("lists every plate of several rows once, without blanks", () => {
    expect(pickupLicensePlates({ rows: rows(" 1AB 2345 ", "", "3CD 4567", "1AB 2345") })).toBe("1AB 2345, 3CD 4567");
  });

  it("is empty with no rows or with rows that cannot be read", () => {
    for (const data of [null, undefined, "x", {}, { rows: "" }, { rows: "not json" }, { rows: "{}" }, { rows: "[null, 5]" }, { rows: rows("") }]) {
      expect(pickupLicensePlates(data)).toBe("");
    }
  });

  it("answers only the shipments that have a plate", async () => {
    concept._internalConceptPickupPlates.mockResolvedValue({ jobs: [] });
    sections.findManyBySection.mockResolvedValue([
      { shipmentId: "a", data: { rows: rows("1AB 2345") } },
      { shipmentId: "b", data: { pin: "1234", rows: "[]" } },
    ]);
    await expect(warehouseService.pickupPlates(["a", "b"], COMPANY)).resolves.toEqual([{ shipmentId: "a", licensePlate: "1AB 2345" }]);
    expect(sections.findManyBySection).toHaveBeenCalledWith(["a", "b"], "pickup", COMPANY);
  });

  it("does not query for an empty page", async () => {
    await expect(warehouseService.pickupPlates([], COMPANY)).resolves.toEqual([]);
    expect(sections.findManyBySection).not.toHaveBeenCalled();
    expect(concept._internalConceptPickupPlates).not.toHaveBeenCalled();
  });

  it("takes the Concept's plate for a job whose live pick-up is the Concept's, not this stale pick-up (mock council C2)", async () => {
    sections.findManyBySection.mockResolvedValue([
      { shipmentId: "a", data: { rows: rows("OLD 1111") } },
      { shipmentId: "b", data: { rows: rows("OLD 2222") } },
      { shipmentId: "c", data: { rows: rows("1AB 2345") } },
    ]);
    // a: the Concept has a plate; b: a Concept job with no plate there yet (Shipments then shows its
    // own plate number); c: no Concept position, this pick-up as before; d: a Concept plate only.
    concept._internalConceptPickupPlates.mockResolvedValue({
      jobs: [
        { shipmentId: "a", licensePlate: "9GATE 99" },
        { shipmentId: "b", licensePlate: "" },
        { shipmentId: "d", licensePlate: "4EF 5678" },
      ],
    });
    const plates = await warehouseService.pickupPlates(["a", "b", "c", "d"], COMPANY, true);
    expect(plates).toHaveLength(3);
    expect(plates).toEqual(
      expect.arrayContaining([
        { shipmentId: "a", licensePlate: "9GATE 99" },
        { shipmentId: "c", licensePlate: "1AB 2345" },
        { shipmentId: "d", licensePlate: "4EF 5678" },
      ]),
    );
    expect(concept._internalConceptPickupPlates).toHaveBeenCalledWith({ companyId: COMPANY, shipmentIds: ["a", "b", "c", "d"] });
  });

  it("keeps this pick-up's plates for a user who doesn't see the Concept, even on a job with a Concept position (review of C2, R25)", async () => {
    sections.findManyBySection.mockResolvedValue([
      { shipmentId: "a", data: { rows: rows("OLD 1111") } },
      { shipmentId: "c", data: { rows: rows("1AB 2345") } },
    ]);
    concept._internalConceptPickupPlates.mockResolvedValue({ jobs: [{ shipmentId: "a", licensePlate: "9GATE 99" }, { shipmentId: "d", licensePlate: "4EF 5678" }] });
    const plates = await warehouseService.pickupPlates(["a", "c", "d"], COMPANY);
    expect(plates).toEqual([
      { shipmentId: "a", licensePlate: "OLD 1111" },
      { shipmentId: "c", licensePlate: "1AB 2345" },
    ]);
    expect(concept._internalConceptPickupPlates).not.toHaveBeenCalled();
    await warehouseService.pickupPlates(["a", "c", "d"], COMPANY, false);
    expect(concept._internalConceptPickupPlates).not.toHaveBeenCalled();
  });

  it("keeps this pick-up's plates when the Concept doesn't answer", async () => {
    sections.findManyBySection.mockResolvedValue([{ shipmentId: "a", data: { rows: rows("1AB 2345") } }]);
    concept._internalConceptPickupPlates.mockRejectedValue(new Error("unavailable"));
    await expect(warehouseService.pickupPlates(["a"], COMPANY, true)).resolves.toEqual([{ shipmentId: "a", licensePlate: "1AB 2345" }]);
  });
});

describe("Shipment Details saved field by field", () => {
  const row = (data: Record<string, unknown>) => ({ id: "w1", shipmentId: SHIPMENT, section: "job", data, createdAt: new Date(), updatedAt: new Date() });

  it("refuses a whole save of Shipment Details: one from a page opened before would take back what was saved since", async () => {
    await expect(warehouseService.upsertSection(SHIPMENT, "job", COMPANY, { notes: "x" })).rejects.toThrow(/saved field by field/);
    expect(sections.upsert).not.toHaveBeenCalled();
  });

  it("writes only the fields sent, and refuses one changed meanwhile naming it", async () => {
    sections.findByShipmentAndSection.mockResolvedValue(row({}));
    sections.patchKeys.mockResolvedValueOnce({ row: row({ notes: "fragile" }), conflicts: null });
    const saved = await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "notes", value: "fragile", expected: "" }]);
    expect(sections.patchKeys).toHaveBeenCalledWith(SHIPMENT, "job", COMPANY, [{ key: "notes", value: "fragile", expected: "" }]);
    expect(saved.data).toEqual({ notes: "fragile" });
    sections.patchKeys.mockResolvedValueOnce({ row: null, conflicts: ["remeasure_rows"] });
    await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "remeasure_rows", value: "[]", expected: "" }])).rejects.toThrow(
      expect.objectContaining({ code: "aborted", message: expect.stringMatching(/^Changed meanwhile: remeasured lines/) }),
    );
  });

  it("takes only its fields - when Operations were informed is written by Inform Operations alone - and lines as a list", async () => {
    const bad = [
      [{ key: "inform_operations_sent", value: "2026-11-05T10:00:00Z", expected: "" }],
      [{ key: "remeasure_rows", value: "{}", expected: "" }],
      [{ key: "notes", value: "a" }, { key: "notes", value: "b" }],
      [],
    ];
    for (const changes of bad) await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, changes)).rejects.toThrow(expect.objectContaining({ code: "invalid_argument" }));
    await expect(warehouseService.patchSection(SHIPMENT, "pickup", COMPANY, [{ key: "rows", value: "[]" }])).rejects.toThrow(/saved whole/);
    expect(sections.patchKeys).not.toHaveBeenCalled();
  });

  it("keeps the House B/L's figures as their own field, a JSON object (owner's answer 22 Nov)", async () => {
    sections.findByShipmentAndSection.mockResolvedValue(row({}));
    const value = JSON.stringify({ houseBol: "HBL1", colli: 30, weightKg: 1500, volumeCbm: 3.5, readAt: "2026-11-22T12:00:00Z" });
    sections.patchKeys.mockResolvedValueOnce({ row: row({ house_bl_figures: value }), conflicts: null });
    await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value, expected: "" }]);
    expect(sections.patchKeys).toHaveBeenCalledWith(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value, expected: "" }]);
    for (const bad of ["[]", "30", "not json"]) {
      await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value: bad, expected: "" }])).rejects.toThrow(
        expect.objectContaining({ code: "invalid_argument" }),
      );
    }
    // Cleared: nothing to read.
    sections.patchKeys.mockResolvedValueOnce({ row: row({ house_bl_figures: "" }), conflicts: null });
    await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value: "", expected: value }]);
  });

  // Review of system-23: anyone who may patch Shipment Details could store any object - figures below 0, text for
  // a figure, keys of their own - which Cargo Details and the Warehouse tab then read as the House B/L's.
  it("takes the House B/L's figures only as Document Reading writes them: its House B/L, figures of 0 or more, when read", async () => {
    sections.findByShipmentAndSection.mockResolvedValue(row({}));
    const good = { houseBol: "HBL1", colli: 30, weightKg: 1500, volumeCbm: 3.5, readAt: "2026-11-22T12:00:00.000Z" };
    sections.patchKeys.mockResolvedValue({ row: row({}), conflicts: null });
    await warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value: JSON.stringify({ ...good, volumeCbm: 0 }), expected: "" }]);
    expect(sections.patchKeys).toHaveBeenCalledTimes(1);
    const bad = [
      { ...good, colli: -1 },
      { ...good, weightKg: "1500" },
      { ...good, volumeCbm: null },
      { ...good, houseBol: "  " },
      { ...good, houseBol: 7 },
      { ...good, readAt: "yesterday" },
      { ...good, owner: "me" },
      { colli: 30, weightKg: 1500, volumeCbm: 3.5, readAt: good.readAt },
    ];
    for (const figures of bad) {
      await expect(warehouseService.patchSection(SHIPMENT, "job", COMPANY, [{ key: "house_bl_figures", value: JSON.stringify(figures), expected: "" }])).rejects.toThrow(
        expect.objectContaining({ code: "invalid_argument", message: expect.stringMatching(/^Bill Of Lading details/) }),
      );
    }
    expect(sections.patchKeys).toHaveBeenCalledTimes(1);
  });
});

describe("Inform Operations", () => {
  const LINES = JSON.stringify([{ pieces: "11", lengthCm: "120", widthCm: "80", heightCm: "150", weightPerPcKg: "250" }]);
  // The repository runs the notice inside its transaction, on the section as saved.
  const savedWith = (data: Record<string, unknown>) =>
    sections.patchKeys.mockImplementationOnce(async (_s, _sec, _c, changes, after) => {
      const row = { id: "w1", shipmentId: SHIPMENT, section: "job", data: { ...data, inform_operations_sent: changes[0].value }, createdAt: new Date(), updatedAt: new Date() };
      await after(undefined, row);
      return { row, conflicts: null };
    });

  it("records the time and tells the shipment's people the saved figures, compared with its dimension lines; answers who was tagged", async () => {
    savedWith({ remeasure_rows: LINES });
    notice.tellOperations.mockResolvedValueOnce(["pic@firma.cz"]);
    const res = await warehouseService.informOperations(SHIPMENT, COMPANY, "");
    expect(sections.patchKeys).toHaveBeenCalledWith(SHIPMENT, "job", COMPANY, [{ key: "inform_operations_sent", value: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), expected: "" }], expect.any(Function));
    expect(notice.tellOperations).toHaveBeenCalledWith(SHIPMENT, { colli: 11, weightKg: 2750, volumeCbm: 15.84 }, "dimensions", "warehouse");
    expect(res.tagged).toEqual(["pic@firma.cz"]);
  });

  it("fails - so nothing is recorded - when no lines are saved or the notice cannot be posted", async () => {
    savedWith({});
    await expect(warehouseService.informOperations(SHIPMENT, COMPANY, "")).rejects.toThrow(expect.objectContaining({ code: "failed_precondition" }));
    savedWith({ remeasure_rows: LINES });
    notice.tellOperations.mockRejectedValueOnce(new Error("chat down"));
    await expect(warehouseService.informOperations(SHIPMENT, COMPANY, "")).rejects.toThrow("chat down");
  });

  it("refuses a second click of a double click: the time it saw changed meanwhile", async () => {
    sections.patchKeys.mockResolvedValueOnce({ row: null, conflicts: ["inform_operations_sent"] });
    await expect(warehouseService.informOperations(SHIPMENT, COMPANY, "")).rejects.toThrow(expect.objectContaining({ code: "aborted", message: expect.stringContaining("operations informed") }));
    expect(notice.tellOperations).not.toHaveBeenCalled();
  });
});

describe("remeasuredFigures", () => {
  it("adds up the saved lines as Shipments → Warehouse shows them; nothing readable is nothing", () => {
    const lines = JSON.stringify([
      { pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250.5" },
      { pieces: "3", lengthCm: "", widthCm: "50", heightCm: "50", weightPerPcKg: "10" },
    ]);
    expect(remeasuredFigures(lines)).toEqual({ colli: 5, weightKg: 531, volumeCbm: 1.92 });
    expect(remeasuredFigures("not json")).toEqual({ colli: 0, weightKg: 0, volumeCbm: 0 });
    expect(remeasuredFigures(undefined)).toEqual({ colli: 0, weightKg: 0, volumeCbm: 0 });
  });
});

describe("taskChanges", () => {
  it("turns a blank due date into none and refuses one that isn't a date", () => {
    expect(taskChanges({ dueDate: "" })).toEqual({ dueDate: null });
    expect(taskChanges({ dueDate: "2026-11-20", notes: undefined })).toEqual({ dueDate: "2026-11-20" });
    expect(() => taskChanges({ dueDate: "next week" })).toThrow("dueDate must be a date");
  });
});

// Test Council S4-14: the live Warehouse was not fully read-only for a job whose warehouse work is in
// Warehouse Concept - "Receive into Stock" gave it a new WHCZ reference before the date write was
// refused, and its live task could be created and edited.
describe("the fence on the live Warehouse's references and tasks", () => {
  const refused = { code: "failed_precondition", message: "This job's warehouse work is in Warehouse Concept — its warehouse dates and details are set there" };

  it("gives a switched job no new reference, and the others theirs", async () => {
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: ["b"], today: "2026-12-01" });
    tasks.findForShipment.mockResolvedValue(null);
    tasks.ensureForShipment.mockResolvedValue({ taskId: "WHCZ2026002" });
    const refs = await warehouseService.ensureForShipments(COMPANY, ["a", "b"], new Date("2026-12-01"));
    expect(refs).toEqual([{ shipmentId: "a", reference: "WHCZ2026002" }]);
    expect(tasks.ensureForShipment).toHaveBeenCalledTimes(1);
    expect(tasks.ensureForShipment).toHaveBeenCalledWith(COMPANY, "a", "WHCZ2026");
    expect(concept._internalSwitchedJobs).toHaveBeenCalledWith({ shipmentIds: ["a", "b"] });
  });

  it("answers the reference a switched job already has, and numbers as before when Warehouse Concept does not answer", async () => {
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: ["a"], today: "2026-12-01" });
    tasks.findForShipment.mockResolvedValue({ taskId: "WHCZ2026001" });
    expect(await warehouseService.ensureForShipments(COMPANY, ["a"], new Date("2026-12-01"))).toEqual([{ shipmentId: "a", reference: "WHCZ2026001" }]);
    concept._internalSwitchedJobs.mockRejectedValue(new Error("down"));
    tasks.findForShipment.mockResolvedValue(null);
    tasks.ensureForShipment.mockResolvedValue({ taskId: "WHCZ2026002" });
    expect(await warehouseService.ensureForShipments(COMPANY, ["a"], new Date("2026-12-01"))).toEqual([{ shipmentId: "a", reference: "WHCZ2026002" }]);
  });

  it("refuses a new live task, and a change of the live task, of a switched job", async () => {
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: [SHIPMENT], today: "2026-12-01" });
    await expect(warehouseService.create(COMPANY, "WHCZ2026009", SHIPMENT)).rejects.toMatchObject(refused);
    expect(tasks.createForCompany).not.toHaveBeenCalled();
    tasks.getByIdForCompany.mockResolvedValue({ id: "t1", shipmentId: SHIPMENT });
    await expect(warehouseService.update("t1", COMPANY, { notes: "x" })).rejects.toMatchObject(refused);
    expect(tasks.updateForCompany).not.toHaveBeenCalled();
  });

  it("leaves every other task as it was: a job that is not switched, a truck, and when Warehouse Concept does not answer", async () => {
    const task = { id: "t1", taskId: "WHCZ2026001", shipmentId: SHIPMENT, status: "open", notes: "x", dueDate: null, createdAt: new Date(), updatedAt: new Date() };
    tasks.updateForCompany.mockResolvedValue(task);
    concept._internalSwitchedJobs.mockResolvedValue({ shipmentIds: [], today: "2026-12-01" });
    tasks.getByIdForCompany.mockResolvedValue({ id: "t1", shipmentId: SHIPMENT });
    await warehouseService.update("t1", COMPANY, { notes: "x" });
    // A truck (no shipment) is not asked about at all.
    concept._internalSwitchedJobs.mockClear();
    tasks.getByIdForCompany.mockResolvedValue({ id: "t2", shipmentId: null });
    await warehouseService.update("t2", COMPANY, { notes: "x" });
    expect(concept._internalSwitchedJobs).not.toHaveBeenCalled();
    concept._internalSwitchedJobs.mockRejectedValue(new Error("down"));
    tasks.getByIdForCompany.mockResolvedValue({ id: "t1", shipmentId: SHIPMENT });
    await warehouseService.update("t1", COMPANY, { notes: "x" });
    expect(tasks.updateForCompany).toHaveBeenCalledTimes(3);
  });
});

describe("ensureForShipments", () => {
  it("only checks shipments that don't have a reference yet", async () => {
    tasks.findForShipment.mockImplementation(async (_c: string, id: string) => (id === "a" ? { taskId: "WHCZ2026001" } : null));
    tasks.ensureForShipment.mockResolvedValue({ taskId: "WHCZ2026002" });
    const refs = await warehouseService.ensureForShipments(COMPANY, ["a", "b", "a"], new Date("2026-05-01"));
    expect(refs).toEqual([
      { shipmentId: "a", reference: "WHCZ2026001" },
      { shipmentId: "b", reference: "WHCZ2026002" },
    ]);
    expect(shipments.assertShipmentExists).toHaveBeenCalledTimes(1);
    expect(shipments.assertShipmentExists).toHaveBeenCalledWith("b");
  });

  // The year came from the server's clock (getFullYear): on a UTC server the new year's first
  // references still carried the old year for an hour.
  it("numbers WHCZ and TCZ references by the Prague year", async () => {
    tasks.findForShipment.mockResolvedValue(null);
    tasks.ensureForShipment.mockResolvedValue({ taskId: "WHCZ2027001" });
    tasks.createTruck.mockResolvedValue({ taskId: "TCZ2027001" });
    // 23:30 UTC on 31 December is 00:30 on 1 January in Prague.
    const newYear = new Date("2026-12-31T23:30:00Z");
    await warehouseService.ensureForShipments(COMPANY, ["a"], newYear);
    expect(tasks.ensureForShipment).toHaveBeenCalledWith(COMPANY, "a", "WHCZ2027");
    await warehouseService.createTruck(COMPANY, newYear);
    expect(tasks.createTruck).toHaveBeenCalledWith(COMPANY, "TCZ2027");
    await warehouseService.createTruck(COMPANY, new Date("2026-12-31T22:30:00Z"));
    expect(tasks.createTruck).toHaveBeenLastCalledWith(COMPANY, "TCZ2026");
  });
});

describe("retireShipment", () => {
  it("soft-deletes the shipment's task and sections", async () => {
    await warehouseService.retireShipment(SHIPMENT, COMPANY);
    expect(tasks.softDeleteForShipment).toHaveBeenCalledWith(SHIPMENT, COMPANY);
    expect(sections.softDeleteForShipment).toHaveBeenCalledWith(SHIPMENT, COMPANY);
  });
});
