import { formatDate } from "@/lib/date";
import type { FxOverview } from "./fxShared";

type Sync = FxOverview["sync"];
type NextPull = Pick<Sync, "nextPullDate" | "nextPullTime">;

/** When the tool asks ČNB next by itself: "today at 15:30", "on 28.12.2026 at 15:00" (no pull on weekends and holidays). */
export function nextPullText(sync: NextPull, today: string): string {
  return `${sync.nextPullDate === today ? "today" : `on ${formatDate(sync.nextPullDate)}`} at ${sync.nextPullTime}`;
}

/** Anything other than "up to date", in words someone can act on; null when the rates are up to date. */
export function syncWarningText(sync: Sync, today: string): string | null {
  if (sync.state === "ok") return null;
  const next = `The tool tries again ${nextPullText(sync, today)}`;
  if (!sync.latestFixing) {
    if (sync.state !== "failed" && !sync.lastError) return "No ČNB rates are stored yet. Use Sync now to import them.";
    return `No ČNB rates are stored yet. The last import failed (${sync.lastError || "no details"}). ${next}.`;
  }
  if (sync.state === "failed") {
    return `The last import failed (${sync.lastError || "no details"}). Rates shown are from the ${formatDate(sync.latestFixing)} fixing. ${next}.`;
  }
  return `The ČNB fixing of ${formatDate(sync.expectedFixing)} is not in yet. ${next}; until then the ${formatDate(sync.latestFixing)} fixing applies.`;
}

/** What a Sync now that brought nothing says: up to date only when the fixing due by now is stored. */
export function nothingNewText(newest: string | null, expected: string): string {
  if (newest && newest >= expected) return "No new fixing — rates are already current";
  return `ČNB has not published a newer fixing yet${newest ? ` — the newest is ${formatDate(newest)}` : ""}`;
}
