import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { warehouseSwitchRepository } from "../repositories/warehouseSwitch.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import type { SwitchEvent } from "../schemas/warehouseSwitch.schema";
import { LIVE_SWITCH, switchPositions, switchRefusal, warehouseSwitched, type SwitchPositions, type WarehouseSwitch } from "./switchOver";
import { userName } from "./users";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { switchOffRefusal } from "../../../lib/switchOff";

/** A company's switch as the screens read it. */
export interface WarehouseSwitchItem extends WarehouseSwitch {
  /** The company works in Warehouse Concept today (the mode is Concept and the cut-over day has come). */
  switched: boolean;
  updatedBy: string;
  updatedAt: string | null;
  /** Its changes, newest first. */
  events: SwitchEvent[];
  /** The company's positions that still hold or expect cargo: shown before the switch is changed. */
  positions: SwitchPositions;
}

// The switch is asked on every call to the module (its guard), so it is kept for a short while per
// company; a change clears it here at once (another instance of the app follows within CACHE_MS).
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: WarehouseSwitch }>();

class WarehouseSwitchService {
  /** The company's switch; "live" when none was ever set. */
  async of(companyId: string): Promise<WarehouseSwitch> {
    const hit = cache.get(companyId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const row = await warehouseSwitchRepository.find(companyId);
    const value: WarehouseSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay } : LIVE_SWITCH;
    cache.set(companyId, { at: Date.now(), value });
    return value;
  }

  /** Whether the company works in Warehouse Concept today. */
  async switched(companyId: string, now = new Date()): Promise<boolean> {
    return warehouseSwitched(await this.of(companyId), businessDay(now));
  }

  async get(companyId: string, now = new Date()): Promise<WarehouseSwitchItem> {
    const row = await warehouseSwitchRepository.find(companyId);
    const value: WarehouseSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay } : LIVE_SWITCH;
    return {
      ...value,
      switched: warehouseSwitched(value, businessDay(now)),
      updatedBy: row?.updatedBy ?? "",
      updatedAt: row ? row.updatedAt.toISOString() : null,
      events: [...(row?.events ?? [])].reverse(),
      positions: switchPositions(await gateMovementRepository.openCountsByStatus(companyId)),
    };
  }

  /** Superadmins only: sets the company's switch, with a note of why, kept in its history. */
  async set(companyId: string, userId: string, role: string, input: { mode: string; cutoverDay?: string; note?: string }): Promise<WarehouseSwitchItem> {
    if (role !== "superadmin") throw APIError.permissionDenied("Only a superadmin switches a company's warehouse");
    const values = { mode: (input.mode ?? "").trim(), cutoverDay: (input.cutoverDay ?? "").trim() };
    const refusal = switchRefusal(values);
    if (refusal) throw APIError.invalidArgument(refusal);
    const note = (input.note ?? "").trim();
    if (note.length > 500) throw APIError.invalidArgument("The note is too long (at most 500 characters)");
    // Back to Live with the company set to the Concept: it takes a reason (Test Council X-Q1 c / S4-13) -
    // positions holding stock close to its people, and what phones still hold can no longer be sent.
    const stored = await warehouseSwitchRepository.find(companyId);
    const offRefusal = switchOffRefusal(stored?.mode === "concept", values.mode === "live", note, "the company goes back to the live Warehouse");
    if (offRefusal) throw APIError.invalidArgument(offRefusal);
    // A cut-over day moved from a day that has come to one still to come closes the module and lifts the
    // fence exactly as "back to Live" does, until that day (review of fix step 4): it takes a reason too.
    const today = businessDay(new Date());
    const laterRefusal = switchOffRefusal(
      !!stored && warehouseSwitched({ mode: stored.mode, cutoverDay: stored.cutoverDay }, today),
      values.mode === "concept" && !warehouseSwitched({ mode: "concept", cutoverDay: values.cutoverDay }, today),
      note,
      "the cut-over day moves to a day still to come (until then the company is back in the live Warehouse)",
    );
    if (laterRefusal) throw APIError.invalidArgument(laterRefusal);
    const by = await userName(userId);
    const mode = values.mode as "live" | "concept";
    // Back to Live has no day to wait for.
    const cutoverDay = mode === "concept" ? values.cutoverDay : "";
    await warehouseSwitchRepository.set(companyId, { mode, cutoverDay }, by, { at: new Date().toISOString(), by, mode, cutoverDay, note });
    cache.delete(companyId);
    return this.get(companyId);
  }

  /**
   * The shipments among `shipmentIds` whose warehouse work is in Warehouse Concept today: the
   * company is switched and the shipment is a live position here. Their warehouse dates and their
   * live Warehouse sections are read-only for people (the fence).
   */
  async switchedJobs(companyId: string, shipmentIds: string[]): Promise<string[]> {
    if (!shipmentIds.length || !(await this.switched(companyId))) return [];
    return warehouseTaskRepository.liveShipmentIdsAmong(companyId, shipmentIds);
  }

  /** For tests: forget what is kept. */
  forget(): void {
    cache.clear();
  }
}

export const warehouseSwitchService = new WarehouseSwitchService();
