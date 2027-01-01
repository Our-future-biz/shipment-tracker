import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { SCREENING_VALID_DAYS } from "../../../lib/screening";
import type { ServiceActor } from "../../../lib/outbox/serviceIdentity";
import { coLoadingSettingRepository } from "../repositories/coLoadingSetting.repository";
import { nameKeyOf, partyIdsOf, typedNameKeysOf, type LastScreening, type ShipmentParties } from "../lib/coLoadingScreening";

/** How many companies' screening the Customer Database is asked for in one call. */
const SCREENING_AT_ONCE = 2000;

/**
 * What the Customer Database says of these shipments' parties: the last screening of each company
 * they name, by id; and its companies that matched whose name, now or before a rename, reads as a name
 * typed by hand on them, by name key - a match of the name too (Review money M2, lib/coLoadingScreening typedNameScreening). Deleted companies are read too.
 */
export interface PartiesScreening {
  byId: Map<string, LastScreening>;
  matchedByName: Map<string, LastScreening[]>;
  /** How many days a clear screening counts for in the company's Co-Loading (Council Outlay 19, C8). */
  validDays: number;
}

/**
 * The Customer Database's screening of these shipments' parties; null when it could not be read
 * (Owl Council 2, C9). One read for a sailing, for the board and for the shipments Link shipments
 * offers alike, and with it how long the company lets a clear one count, so every reader of the parties' screening shares it
 * (Test Council S2-Q2). The names typed by hand go with the ids, in the same call: what is known of
 * them is known all at once, or not at all (S2-15).
 */
export async function lastScreeningsOf(parties: readonly ShipmentParties[], companyId: string, also: readonly string[] = [], as?: ServiceActor): Promise<PartiesScreening | null> {
  // `also`: companies aboard on no one shipment - a service's handling agent (Council Outlay 19, C2). `as`: who asks, where nobody is signed in (an event).
  const read = await screeningsOf([...new Set([...partyIdsOf(parties), ...also.map((id) => id.toLowerCase())])], typedNameKeysOf(parties), companyId, as);
  return read && { ...read, validDays: (await coLoadingSettingRepository.get(companyId))?.screeningValidDays ?? SCREENING_VALID_DAYS };
}

/**
 * The Customer Database's companies that matched whose name reads as one of these typed names, by
 * name key (Review money M2); null when it could not be read. What a clear of a typed name is judged
 * on besides the name's own screenings.
 */
export async function matchedByNameOf(nameKeys: readonly string[], companyId: string): Promise<Map<string, LastScreening[]> | null> {
  return (await screeningsOf([], [...new Set(nameKeys)], companyId))?.matchedByName ?? null;
}

async function screeningsOf(ids: readonly string[], names: readonly string[], companyId: string, as?: ServiceActor): Promise<Omit<PartiesScreening, "validDays"> | null> {
  const out: Omit<PartiesScreening, "validDays"> = { byId: new Map(), matchedByName: new Map() };
  if (ids.length === 0 && names.length === 0) return out;
  try {
    for (let i = 0; i < Math.max(ids.length, names.length); i += SCREENING_AT_ONCE) {
      const nameKeys = names.slice(i, i + SCREENING_AT_ONCE);
      const { parties: found, named } = await customers._internalScreeningOf({ customerIds: ids.slice(i, i + SCREENING_AT_ONCE), ...(nameKeys.length > 0 ? { nameKeys } : {}), withDeleted: true }, ...(as ? [{ authData: as }] : []));
      for (const p of found) out.byId.set(p.id.toLowerCase(), p);
      for (const p of named ?? []) {
        // By the name it has now, or one it had before it was renamed.
        for (const key of p.nameKeys ?? [nameKeyOf(p.companyName)]) out.matchedByName.set(key, [...(out.matchedByName.get(key) ?? []), p]);
      }
    }
    return out;
  } catch (err) {
    log.warn(err, "Co-Loading: the parties' screening could not be read", { companyId, parties: ids.length, typedNames: names.length });
    return null;
  }
}
