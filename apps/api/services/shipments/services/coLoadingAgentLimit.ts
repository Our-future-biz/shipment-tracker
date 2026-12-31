import { APIError } from "encore.dev/api";
import { businessDay, businessInstant } from "../../../lib/businessDate";
import { AGENT_DAILY_MAX } from "../lib/coLoadingAgentQueue";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentRecordRepository } from "../repositories/coLoadingAgentRecord.repository";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";

// The daily limit of a handling agent's account (Council Outlay 18, S9; owner's answer, 31 Dec 2026): bookings, changes and
// proposed boxes together, and as many files. Reached, the app takes no more until the next day in Prague and tells our managers, once a day.

class LimitReached extends Error {}

export const dayStart = (): Date => businessInstant(businessDay(new Date()), "00:00");

/** For the transaction that writes a request: throws once the account made as many today as it may. */
export function requireUnderDaily(requests: number): void {
  if (requests >= AGENT_DAILY_MAX) throw new LimitReached();
}

/** Runs a request of an agent's account; one over the daily limit is refused in words, and our managers are told. */
export async function withDailyLimit<T>(of: { serviceId: string; agentCustomerId: string }, caller: { userID: string; companyID: string }, request: () => Promise<T>, what: "requests" | "files" = "requests"): Promise<T> {
  try {
    return await request();
  } catch (err) {
    if (!(err instanceof LimitReached)) throw err;
    if (!(await coLoadingAgentRecordRepository.limitToldSince(caller.companyID, caller.userID, dayStart()))) {
      const text = `${await userNameOf(caller.userID)} reached the limit of ${AGENT_DAILY_MAX} ${what} in one day: the app takes no more from this account until tomorrow. If that is not expected, call the agent`;
      await coLoadingAgentRecordService.add("agent", { ...of, did: "limit", text, agentText: "" }, caller);
    }
    throw APIError.resourceExhausted(`You sent ${AGENT_DAILY_MAX} ${what} today, the most this account may send in one day. Nothing was sent: try again tomorrow, or call us.`);
  }
}
