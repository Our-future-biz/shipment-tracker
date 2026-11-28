import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";

// A write of detail rows only asks nobody else; the change events are stand-ins all the same.
vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {} }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { CONTAINERS_CHANGED } from "../../lib/cargoLinesGuard";
import { rollWrite } from "../../lib/coLoadingRoll";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { shipmentRepository } from "../../repositories/shipment.repository";
import { shipmentService, type ShipmentUpdateData } from "../../services/shipment.service";
import { cargoDimensionTable } from "../../schemas/cargoDimension.schema";
import { cargoItemTable } from "../../schemas/cargoItem.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { containerTable } from "../../schemas/container.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import type { CargoDimensionLine, CargoItemLine, ContainerLine } from "../../interfaces/interfaces";

// Fix round 1 of the Test Council's Co-Loading findings, Part A, where only the shipments database
// shows it: a house taken off the box's Master Job keeps its cargo lines (Review R1-M3), its write is
// refused rather than written over a colleague's container change (second review, Minor 7), and a
// mark is judged on the sailing as it is under its lock (Review R1-m11). Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.

const USER = randomUUID();
const EVA = { id: randomUUID(), name: "Eva Malá" };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const newShipment = async () => {
  const companyId = randomUUID();
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: "CZLCL00000310", tradeDirection: "Import" }).returning();
  return { id: row!.id, companyId };
};
const container = (over: Partial<ContainerLine> = {}): ContainerLine => ({ containerNumber: "", sealNumber: "", type: "40' HC", teu: "", packages: "", packageType: "", grossWeight: "", volume: "", ...over });
const dim = (over: Partial<CargoDimensionLine> = {}): CargoDimensionLine => ({ pieces: "4", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "250", packageType: "", stackable: "", ...over });
const item = (over: Partial<CargoItemLine> = {}): CargoItemLine => ({ cargoDescription: "Shoes", hsCode: "640399", pieces: "4", packageType: "", grossWeight: "1000", commercialInvoiceValue: "", currency: "EUR", ...over });
const storedContainers = (s: { id: string; companyId: string }) =>
  db.select().from(containerTable).where(and(eq(containerTable.companyId, s.companyId), eq(containerTable.shipmentId, s.id))).orderBy(asc(containerTable.position));
const storedItems = (s: { id: string; companyId: string }) => db.select().from(cargoItemTable).where(and(eq(cargoItemTable.companyId, s.companyId), eq(cargoItemTable.shipmentId, s.id)));
const storedDimensions = (s: { id: string; companyId: string }) => db.select().from(cargoDimensionTable).where(and(eq(cargoDimensionTable.companyId, s.companyId), eq(cargoDimensionTable.shipmentId, s.id)));

/** A house split over both containers of a two-container box, its cargo lines on the first, where the app put them when that was its only one. */
const onTwoBoxes = async () => {
  const s = await newShipment();
  const [first, second] = [randomUUID(), randomUUID()];
  await shipmentService.update(s.id, s.companyId, { containers: [container({ id: first, containerNumber: "MSKU1234567" })], cargoItems: [item({ containerId: first })], cargoDimensions: [dim({ containerId: first })] }, USER);
  await shipmentService.update(s.id, s.companyId, { containers: [container({ id: first, containerNumber: "MSKU1234567" }), container({ id: second, containerNumber: "TGHU7654321" })] }, USER);
  return s;
};

/** The house's container rows as the roll reads them, the list its write is made from. */
const linesOf = async (s: { id: string; companyId: string }): Promise<ContainerLine[]> =>
  (await storedContainers(s)).map((c) => ({ id: c.id, containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type, teu: c.teu, packages: c.packages, packageType: c.packageType, grossWeight: c.grossWeight, volume: c.volume }));

/** What a roll writes onto the house once it is off the old box's Master Job, which held both containers: as the roll's own write builds it (lib/coLoadingRoll rollWrite). */
const rollsWrite = async (s: { id: string; companyId: string }) => {
  const record = (await shipmentRepository.getByIdForCompany(s.id, s.companyId))!;
  const lines = await linesOf(s);
  const masterJob = {
    containers: [
      { containerNumber: "MSKU1234567", sealNumber: "", type: "40' HC", shipmentIds: [s.id] },
      { containerNumber: "TGHU7654321", sealNumber: "", type: "40' HC", shipmentIds: [s.id] },
    ],
  };
  return rollWrite({ ...record, containers: lines }, { sailing: { vessel: "WEEK 51", voyage: "", departureDate: null, cutoffDate: null, etaPort: null }, masterJob }, null, "Cancelled Shipment");
};

describe("a house taken off the box's Master Job by a roll (Review R1-M3)", () => {
  it("loses the box's two containers and keeps its cargo lines, with no container", async () => {
    const s = await onTwoBoxes();
    const write = await rollsWrite(s);
    expect(write.data.containers).toEqual([]);
    // As the roll's write sends it: the containers it takes away give their cargo lines to the shipment.
    const after = await shipmentService.update(s.id, s.companyId, write.data as ShipmentUpdateData, USER, undefined, undefined, undefined, { keepCargoOfRemovedContainers: true });
    expect(after.containers).toEqual([]);
    expect(await storedContainers(s)).toEqual([]);
    expect((await storedItems(s)).map((i) => [i.containerId, i.hsCode, i.grossWeight])).toEqual([[null, "640399", "1000"]]);
    expect((await storedDimensions(s)).map((d) => [d.containerId, d.pieces])).toEqual([[null, "4"]]);
  });

  it("would lose them with the containers on a write that does not keep them: what the take-off no longer does", async () => {
    const s = await onTwoBoxes();
    await shipmentService.update(s.id, s.companyId, (await rollsWrite(s)).data as ShipmentUpdateData, USER);
    expect(await storedItems(s)).toEqual([]);
    expect(await storedDimensions(s)).toEqual([]);
  });

  it("is refused, with nothing deleted, when a colleague changed its containers after the roll read them (second review, Minor 7)", async () => {
    const s = await onTwoBoxes();
    const madeFrom = await linesOf(s);
    const write = await rollsWrite(s);
    // A colleague adds a container of the house's own on Container Details before the roll's write lands.
    await shipmentService.update(s.id, s.companyId, { containers: [...madeFrom, container({ id: randomUUID(), containerNumber: "OWNU7654320" })] }, USER);
    // As the roll's write sends it: with the containers it was made from.
    await expect(shipmentService.update(s.id, s.companyId, write.data as ShipmentUpdateData, USER, undefined, undefined, undefined, { keepCargoOfRemovedContainers: true, expectedContainers: madeFrom })).rejects.toThrow(CONTAINERS_CHANGED);
    expect((await storedContainers(s)).map((c) => c.containerNumber)).toEqual(["MSKU1234567", "TGHU7654321", "OWNU7654320"]);
    expect(await storedItems(s)).toHaveLength(1);
    expect(await storedDimensions(s)).toHaveLength(1);
  });
});

describe("a mark judged under the sailing's lock (Review R1-m11)", () => {
  it("sees the stage a Departed set while it waited, and marks nothing when it refuses", async () => {
    const companyId = randomUUID();
    const [s] = await db.insert(sailings).values({ companyId, serviceId: randomUUID(), vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", stage: "closed" }).returning();
    const shipment = randomUUID();
    await db.insert(links).values({ companyId, sailingId: s!.id, shipmentId: shipment, createdByName: "Jana Nová", loadState: "loaded", loadStateByName: "Jana Nová" });
    let seen: string | null = null;
    let marking: Promise<boolean> | null = null;
    // Departed holds the sailing's row while it sets the stage; the mark waits for it, then judges what it set.
    await db.transaction(async (tx) => {
      await tx.select({ id: sailings.id }).from(sailings).where(eq(sailings.id, s!.id)).for("update");
      marking = repo.setLoadStates(s!.id, [shipment], companyId, "booked", EVA, (now) => {
        seen = now.stage;
        if (now.stage === "departed") throw new Error("only a manager sets it back to Booked");
      });
      await pause(300);
      expect(seen).toBeNull();
      await tx.update(sailings).set({ stage: "departed" }).where(eq(sailings.id, s!.id));
    });
    await expect(marking).rejects.toThrow("only a manager sets it back to Booked");
    expect(seen).toBe("departed");
    const [link] = await db.select().from(links).where(eq(links.companyId, companyId));
    expect(link).toMatchObject({ loadState: "loaded", loadStateByName: "Jana Nová" });
  });
});
