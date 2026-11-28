import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { screeningChangedSince, screeningState } from "../../../lib/screening";
import type { ScreeningRead } from "../lib/haulierScreening";

type CallAs = { userID: string; companyID: string; role: string };

/**
 * The sanctions screening of these companies from the Customer Database (Owl Council 3, C7), by id;
 * every one "unread" when it cannot be asked. A company it does not know reads "none"; one due again
 * because it changed since its clear screening reads "changed" (Review money minor 14).
 */
export async function screeningsOf(ids: readonly string[], as?: CallAs): Promise<Map<string, ScreeningRead>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const today = businessDay(new Date());
  try {
    const { parties } = await customers._internalScreeningOf({ customerIds: wanted }, as ? { authData: as } : undefined);
    const byId = new Map(parties.map((p) => [p.id.toLowerCase(), p]));
    const stateOf = (last: (typeof parties)[number] | null): ScreeningRead => (screeningChangedSince(last) ? "changed" : screeningState(last, today));
    return new Map(wanted.map((id) => [id, stateOf(byId.get(id.toLowerCase()) ?? null)]));
  } catch (err) {
    log.warn(err, "trucking: sanctions screening not read");
    return new Map(wanted.map((id) => [id, "unread" as const]));
  }
}
