import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { truckingSwitchRepository } from "../repositories/truckingSwitch.repository";
import type { TruckingSwitchEvent } from "../schemas/truckingSwitch.schema";
import { OFF_SWITCH, PILOT_ROLES, onPilot, switchRefusal, truckingCallRefusal, truckingOpen, type TruckingSwitch } from "../lib/switchOver";
import { userName } from "../lib/users";

/** A pilot person as the switch card shows them. */
export interface PilotPerson {
  id: string;
  name: string;
  /** No longer a user of the company with a role that works in Trucking: kept on the list, without access */
  gone: boolean;
}

/** A company's switch as the screens read it. */
export interface TruckingSwitchItem {
  mode: string;
  cutoverDay: string;
  /** The company works in Trucking today (On and the cut-over day has come). */
  open: boolean;
  /** The named pilot people; none = all the company's admins, managers and users. */
  pilot: PilotPerson[];
  updatedBy: string;
  updatedAt: string | null;
  /** Its changes, newest first. */
  events: TruckingSwitchEvent[];
}

/** What the signed-in person may do with Trucking, for the menu and the pages. */
export interface TruckingAccess {
  /** They work in Trucking: a superadmin, or a pilot person of a company switched on whose cut-over day has come. */
  allowed: boolean;
  /** Their company works in Trucking today (some screens elsewhere follow the company, not the person). */
  open: boolean;
  mode: string;
  cutoverDay: string;
}

// The switch is asked on every call to the module (its guard), so it is kept for a short while per company;
// a change clears it here at once (another instance of the app follows within CACHE_MS).
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: TruckingSwitch }>();

class TruckingSwitchService {
  /** The company's switch; Off when none was ever set. */
  async of(companyId: string): Promise<TruckingSwitch> {
    const hit = cache.get(companyId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const row = await truckingSwitchRepository.find(companyId);
    const value: TruckingSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay, pilotUserIds: row.pilotUserIds } : OFF_SWITCH;
    cache.set(companyId, { at: Date.now(), value });
    return value;
  }

  /** Why this caller may not call Trucking's own endpoints, or null (the guard). */
  async callRefusal(auth: { userID: string; companyID: string; role: string } | null | undefined, now = new Date()): Promise<string | null> {
    if (!auth) return truckingCallRefusal(null, "", OFF_SWITCH, businessDay(now));
    // A superadmin is not asked the switch (no read).
    if (auth.role === "superadmin") return null;
    return truckingCallRefusal(auth.role, auth.userID, await this.of(auth.companyID), businessDay(now));
  }

  async access(auth: { userID: string; companyID: string; role: string }, now = new Date()): Promise<TruckingAccess> {
    const s = await this.of(auth.companyID);
    const open = truckingOpen(s, businessDay(now));
    return { allowed: auth.role === "superadmin" || (open && onPilot(s, auth.userID, auth.role)), open, mode: s.mode, cutoverDay: s.cutoverDay };
  }

  async get(companyId: string, now = new Date()): Promise<TruckingSwitchItem> {
    const row = await truckingSwitchRepository.find(companyId);
    const value: TruckingSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay, pilotUserIds: row.pilotUserIds } : OFF_SWITCH;
    // The pilot by name; one no longer a user of the company with a working role is marked, not dropped.
    const users = value.pilotUserIds.length ? await companyUsersWithRoles().catch(() => null) : [];
    const byId = new Map((users ?? []).map((u) => [u.id.toLowerCase(), u]));
    const pilot = await Promise.all(
      value.pilotUserIds.map(async (id): Promise<PilotPerson> => {
        const u = byId.get(id);
        return { id, name: u ? u.displayName || u.email : await userName(id), gone: users !== null && (!u || !PILOT_ROLES.includes(u.role)) };
      }),
    );
    return {
      mode: value.mode,
      cutoverDay: value.cutoverDay,
      open: truckingOpen(value, businessDay(now)),
      pilot,
      updatedBy: row?.updatedBy ?? "",
      updatedAt: row ? row.updatedAt.toISOString() : null,
      events: [...(row?.events ?? [])].reverse(),
    };
  }

  /**
   * Superadmins only: sets the company's switch - Off, or On from a cut-over day for its pilot people (each a user
   * of the company with a role that works in Trucking) - with a note of why, kept in its history.
   */
  async set(
    companyId: string,
    userId: string,
    role: string,
    input: { mode: string; cutoverDay?: string; pilotUserIds?: string[]; note?: string },
  ): Promise<TruckingSwitchItem> {
    if (role !== "superadmin") throw APIError.permissionDenied("Only a superadmin switches a company's Trucking");
    const ids = [...new Set((input.pilotUserIds ?? []).map((v) => (v ?? "").trim().toLowerCase()).filter(Boolean))];
    const values = { mode: (input.mode ?? "").trim(), cutoverDay: (input.cutoverDay ?? "").trim(), pilotUserIds: ids };
    const refusal = switchRefusal(values);
    if (refusal) throw APIError.invalidArgument(refusal);
    if (ids.some((id) => !isUuid(id))) throw APIError.invalidArgument("A pilot person must be given by their user id");
    const note = (input.note ?? "").trim();
    if (note.length > 500) throw APIError.invalidArgument("The note is too long (at most 500 characters)");
    const mode = values.mode as "off" | "on";
    // Off has no day to wait for and no desk; On "from now" is kept as today, so the jobs opened before it are known.
    const cutoverDay = mode === "on" ? values.cutoverDay || businessDay(new Date()) : "";
    const pilotUserIds = mode === "on" ? ids : [];
    let names: string[] = [];
    if (pilotUserIds.length) {
      const users = await companyUsersWithRoles();
      const byId = new Map(users.map((u) => [u.id.toLowerCase(), u]));
      const strangers = pilotUserIds.filter((id) => !byId.has(id) || !PILOT_ROLES.includes(byId.get(id)!.role));
      if (strangers.length) throw APIError.invalidArgument("Each pilot person must be an admin, manager or user of this company");
      names = pilotUserIds.map((id) => byId.get(id)!.displayName || byId.get(id)!.email);
    }
    const by = await userName(userId);
    await truckingSwitchRepository.set(companyId, { mode, cutoverDay, pilotUserIds }, by, { at: new Date().toISOString(), by, mode, cutoverDay, people: names, note });
    cache.delete(companyId);
    return this.get(companyId);
  }

  /** For tests: forget what is kept. */
  forget(): void {
    cache.clear();
  }
}

export const truckingSwitchService = new TruckingSwitchService();
