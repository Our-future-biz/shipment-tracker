import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { screeningState } from "../../../lib/screening";
import type { ScreeningRead } from "../lib/haulierScreening";

type CallAs = { userID: string; companyID: string; role: string };

/**
 * The sanctions screening of these companies from the Customer Database (Owl Council 3, C7), by id;
 * every one "unread" when it cannot be asked. A company it does not know reads "none".
 */
export async function screeningsOf(ids: readonly string[], as?: CallAs): Promise<Map<string, ScreeningRead>> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return new Map();
  const today = businessDay(new Date());
  try {
    const { parties } = await customers._internalScreeningOf({ customerIds: wanted }, as ? { authData: as } : undefined);
    const byId = new Map(parties.map((p) => [p.id.toLowerCase(), p]));
    return new Map(wanted.map((id) => [id, screeningState(byId.get(id.toLowerCase()) ?? null, today)]));
  } catch (err) {
    log.warn(err, "trucking: sanctions screening not read");
    return new Map(wanted.map((id) => [id, "unread" as const]));
  }
}
