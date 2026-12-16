import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { cleanTolerance, DEFAULT_DOCKS, DEFAULT_SUPPLIER_EMAIL, DEFAULT_TOLERANCE_PCT, readTolerance, settingsChanges } from "../services/settingsRules";
import { settingsService } from "../services/settings.service";
import { reweighVariance, toleranceText } from "../services/reweigh";
import { reweighService } from "../services/reweigh.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "../services/gateMovement.service";
import { emailText } from "../services/emailCompose";
import { shipmentData } from "./shipmentFakes";

// Owl Council 2: the 5 % tolerance was a pricing policy fixed in the code. It is a company setting
// (Warehouse settings), read by the re-weigh, the reports, the supplier e-mails and Inform Operations.

vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn(getShipment) },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();

describe("the tolerance as a number", () => {
  it("is a percentage from 0 to 50, to one decimal", () => {
    expect(cleanTolerance(5)).toBe(5);
    expect(cleanTolerance(0)).toBe(0);
    expect(cleanTolerance(2.54)).toBe(2.5);
    expect(cleanTolerance(50)).toBe(50);
    for (const bad of [-1, 50.1, Number.NaN, "5", null, undefined]) expect(() => cleanTolerance(bad)).toThrow(/percentage from 0 to 50/);
  });

  it("is the 5 % when the stored one cannot be read", () => {
    expect(DEFAULT_TOLERANCE_PCT).toBe(5);
    expect(readTolerance(3)).toBe(3);
    expect(readTolerance("3")).toBe(5);
    expect(readTolerance(99)).toBe(5);
  });

  it("a change is a line of the change log", () => {
    const base = { supplierEmail: DEFAULT_SUPPLIER_EMAIL, docks: DEFAULT_DOCKS };
    expect(settingsChanges({ ...base, tolerancePct: 5 }, { ...base, tolerancePct: 3 })).toContain("Tolerance: 5 % → 3 %");
    expect(settingsChanges({ ...base, tolerancePct: 5 }, { ...base, tolerancePct: 5 })).toEqual([]);
  });

  it("decides what a variance is", () => {
    // 4 % off: within the 5 %, a variance at 3 %.
    expect(reweighVariance(1040, 1000)).toMatchObject({ pct: 0.04, flagged: false });
    expect(reweighVariance(1040, 1000, 0.03)).toMatchObject({ pct: 0.04, flagged: true });
    // Exactly the tolerance is within it; 0 % flags any difference.
    expect(reweighVariance(1030, 1000, 0.03).flagged).toBe(false);
    expect(reweighVariance(1001, 1000, 0).flagged).toBe(true);
    expect(toleranceText(0.05)).toBe("5 %");
    expect(toleranceText(0.075)).toBe("7.5 %");
  });

  it("is named in the supplier's VGM e-mail", () => {
    const position = { wczRef: "WCZ2026000001", jobNumber: "", customer: "", containerNumber: "", sealNumber: "", bookingNumber: "", hblNumber: "", colli: 1, packing: "", weightKg: 1000, measureCbm: 1 } as never;
    const rw = { weighedKg: 1040, weighedAt: new Date("2026-11-26T09:00:00Z").toISOString(), weighedBy: "Eva", declaredKg: 1000, declaredSource: "shipment", variancePct: 0.04, flagged: true, note: "" };
    const text = (tolerance?: number) => emailText({ position, content: { kind: "vgm", reweigh: rw, needsReweigh: true } as never, files: { attached: [], linked: [], listed: [], linkDays: 7, photoCount: 0 } as never, note: "", senderName: "Eva", signature: "", tolerance });
    expect(text(0.03)).toMatch(/more than 3 %, please check the declared weight/);
    expect(text()).toMatch(/more than 5 %/);
  });
});

describe("the tolerance as a setting (database)", () => {
  it("starts at 5 %, is changed by a manager only, and is logged", async () => {
    const c = randomUUID();
    expect((await settingsService.get(c, "user")).tolerancePct).toBe(5);
    expect(await settingsService.tolerance(c)).toBe(0.05);
    await expect(settingsService.update(c, user, "user", 0, { tolerancePct: 3 })).rejects.toThrow(/Only a manager/);
    await expect(settingsService.update(c, user, "manager", 0, { tolerancePct: 80 })).rejects.toThrow(/percentage from 0 to 50/);
    const saved = await settingsService.update(c, user, "manager", 0, { tolerancePct: 3 });
    expect(saved.tolerancePct).toBe(3);
    expect(saved.events[0]!.label).toMatch(/Tolerance: 5 % → 3 %/);
    expect(await settingsService.tolerance(c)).toBe(0.03);
    // A save of something else leaves it.
    const again = await settingsService.update(c, user, "manager", saved.version, { docks: { ...DEFAULT_DOCKS, docks: ["D1"] } });
    expect(again.tolerancePct).toBe(3);
  });

  it("a re-weigh is judged by the company's tolerance", async () => {
    const arrived = async () => {
      const c = randomUUID();
      const shipmentId = randomUUID();
      shipmentData.set(shipmentId, { totalWeightTons: "1" } as never);
      const [r] = await warehouseImportService.importShipments(c, user, [shipmentId]);
      await gateMovementRepository.update(r!.movementId!, c, { visit: "příjem", handling: "Export", operationType: "LCL consolidation", weightKg: 1000 });
      await gateMovementService.stamp(r!.movementId!, c, user, "expDraft");
      return { c, id: r!.movementId! };
    };
    // 4 % heavier: within the 5 % ...
    const plain = await arrived();
    const a = await reweighService.record(plain.id, plain.c, user, { weighedKg: 1040 });
    expect(a.movement.reweigh).toMatchObject({ flagged: false });
    // ... and a variance for a company that set 3 %.
    const strict = await arrived();
    await settingsService.update(strict.c, user, "manager", 0, { tolerancePct: 3 });
    const b = await reweighService.record(strict.id, strict.c, user, { weighedKg: 1040 });
    expect(b.movement.reweigh).toMatchObject({ flagged: true });
    expect(b.notice).toMatch(/More than 3 % off the declared weight/);
  });
});
