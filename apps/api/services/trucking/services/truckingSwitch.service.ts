import { APIError } from "encore.dev/api";
import { businessDay } from "../../../lib/businessDate";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { truckingSwitchRepository } from "../repositories/truckingSwitch.repository";
import type { TruckingSwitchEvent } from "../schemas/truckingSwitch.schema";
import { EVERYONE_NOT_CHOSEN, MAX_PILOT_PEOPLE, OFF_SWITCH, PILOT_ROLES, everSwitchedOn, onPilot, switchRefusal, switchToSave, truckingCallRefusal, truckingOpen, type TruckingSwitch } from "../lib/switchOver";
import { switchOffRefusal } from "../../../lib/switchOff";
import { userName } from "../lib/users";

/** A pilot person as the switch card shows them. */
export interface PilotPerson {
  id: string;
  name: string;
  /** No longer a user of the company with a role that works in Trucking: kept on the list, without access */
  gone: boolean;
  /** Does the finance work of the pilot: haulier invoices, approvals above 50,000 CZK, Mark paid, the Pohoda export (Test Council X-Q2) */
  finance: boolean;
}

/** A company's switch as the screens read it. */
export interface TruckingSwitchItem {
  mode: string;
  cutoverDay: string;
  /** The company works in Trucking today (On and the cut-over day has come). */
  open: boolean;
  /** The named pilot people; none = all the company's admins, managers and users. */
  pilot: PilotPerson[];
  /** Who does the finance work of the pilot (Test Council X-Q2): each is a pilot person - on the list above when one is named. */
  finance: PilotPerson[];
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
  /**
   * The company was switched On at some time (whatever its cut-over day, also when it is Off again now): what
   * finance reads of Trucking - haulier invoices, haulier costs to expect - follows this, not `open`, so the
   * rehearsal's orders and the unpaid invoices of a paused pilot do not drop out of Accounts Payable (Test Council S13-Q2).
   */
  everOn: boolean;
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
    const value: TruckingSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay, pilotUserIds: row.pilotUserIds, everOn: everSwitchedOn(row) } : OFF_SWITCH;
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
    return { allowed: auth.role === "superadmin" || (open && onPilot(s, auth.userID, auth.role)), open, mode: s.mode, cutoverDay: s.cutoverDay, everOn: open || !!s.everOn };
  }

  async get(companyId: string, now = new Date()): Promise<TruckingSwitchItem> {
    const row = await truckingSwitchRepository.find(companyId);
    const value: TruckingSwitch = row ? { mode: row.mode, cutoverDay: row.cutoverDay, pilotUserIds: row.pilotUserIds } : OFF_SWITCH;
    // The pilot by name; one no longer a user of the company with a working role is marked, not dropped.
    // Finance people are pilot people: on the list when one is named, else named beside "everybody".
    const financeIds = row?.financeUserIds ?? [];
    const listedIds = [...new Set([...value.pilotUserIds, ...financeIds])];
    const users = listedIds.length ? await companyUsersWithRoles().catch(() => null) : [];
    const byId = new Map((users ?? []).map((u) => [u.id.toLowerCase(), u]));
    const person = async (id: string): Promise<PilotPerson> => {
      const u = byId.get(id);
      return { id, name: u ? u.displayName || u.email : await userName(id), gone: users !== null && (!u || !PILOT_ROLES.includes(u.role)), finance: financeIds.includes(id) };
    };
    const pilot = await Promise.all(value.pilotUserIds.map(person));
    const finance = await Promise.all(financeIds.map(person));
    return {
      mode: value.mode,
      cutoverDay: value.cutoverDay,
      open: truckingOpen(value, businessDay(now)),
      pilot,
      finance,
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
    input: { mode: string; cutoverDay?: string; pilotUserIds?: string[]; financeUserIds?: string[]; note?: string; everyone?: boolean },
  ): Promise<TruckingSwitchItem> {
    if (role !== "superadmin") throw APIError.permissionDenied("Only a superadmin switches a company's Trucking");
    const ids = [...new Set((input.pilotUserIds ?? []).map((v) => (v ?? "").trim().toLowerCase()).filter(Boolean))];
    const financeIds = [...new Set((input.financeUserIds ?? []).map((v) => (v ?? "").trim().toLowerCase()).filter(Boolean))];
    if (financeIds.length > MAX_PILOT_PEOPLE) throw APIError.invalidArgument(`At most ${MAX_PILOT_PEOPLE} finance people`);
    if (financeIds.some((id) => !isUuid(id))) throw APIError.invalidArgument("A finance person must be given by their user id");
    // Finance works on Trucking's own pages, which only pilot people open (Test Council X-Q2): named, they are on the list.
    if (ids.length && financeIds.some((id) => !ids.includes(id))) throw APIError.invalidArgument("Each finance person must be on the pilot list: add them to the pilot people first");
    const values = { mode: (input.mode ?? "").trim(), cutoverDay: (input.cutoverDay ?? "").trim(), pilotUserIds: ids };
    const refusal = switchRefusal(values);
    if (refusal) throw APIError.invalidArgument(refusal);
    if (ids.some((id) => !isUuid(id))) throw APIError.invalidArgument("A pilot person must be given by their user id");
    const note = (input.note ?? "").trim();
    if (note.length > 500) throw APIError.invalidArgument("The note is too long (at most 500 characters)");
    const mode = values.mode as "off" | "on";
    // On for the whole company is a choice, never an empty list left by accident (Test Council S13-02).
    if (mode === "on" && !ids.length && input.everyone !== true) throw APIError.invalidArgument(EVERYONE_NOT_CHOSEN);
    // Off is a pause: the desk and the cut-over day are kept for the next On. On "from now" is kept as today, so the
    // jobs opened before it are known; a day once set stays until another is given (switchToSave).
    const stored = await truckingSwitchRepository.find(companyId);
    // Off with the company set to work in Trucking takes a reason (Test Council X-Q1 c): open consignments and
    // trips then belong to nobody but superadmins, while haulier links and the portal keep working.
    const offRefusal = switchOffRefusal(stored?.mode === "on", mode === "off", note, "Trucking is switched off");
    if (offRefusal) throw APIError.invalidArgument(offRefusal);
    const { cutoverDay, pilotUserIds, financeUserIds } = switchToSave(
      stored ? { cutoverDay: stored.cutoverDay, pilotUserIds: stored.pilotUserIds, financeUserIds: stored.financeUserIds ?? [] } : null,
      { mode, cutoverDay: values.cutoverDay, pilotUserIds: ids, financeUserIds: financeIds },
      businessDay(new Date()),
    );
    let names: string[] = [];
    let financeNames: string[] = [];
    // The people kept through an Off are not checked again: they are checked when the company is switched On.
    if (mode === "on" && (pilotUserIds.length || financeUserIds.length)) {
      const users = await companyUsersWithRoles();
      const byId = new Map(users.map((u) => [u.id.toLowerCase(), u]));
      const strangers = [...pilotUserIds, ...financeUserIds].filter((id) => !byId.has(id) || !PILOT_ROLES.includes(byId.get(id)!.role));
      if (strangers.length) throw APIError.invalidArgument("Each pilot person must be an admin, manager or user of this company");
      names = pilotUserIds.map((id) => byId.get(id)!.displayName || byId.get(id)!.email);
      financeNames = financeUserIds.map((id) => byId.get(id)!.displayName || byId.get(id)!.email);
    }
    const by = await userName(userId);
    await truckingSwitchRepository.set(companyId, { mode, cutoverDay, pilotUserIds, financeUserIds }, by, { at: new Date().toISOString(), by, mode, cutoverDay, people: names, finance: financeNames, note });
    cache.delete(companyId);
    return this.get(companyId);
  }

  /** For tests: forget what is kept. */
  forget(): void {
    cache.clear();
  }
}

export const truckingSwitchService = new TruckingSwitchService();
