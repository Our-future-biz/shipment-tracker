import { APIError } from "encore.dev/api";

// When the truck arrived at a stop and left it (Owl Council 3, R8), and the waiting over the free time
// they show. Pure.

const MAX_AHEAD_MS = 15 * 60_000;
const bad = (message: string) => APIError.invalidArgument(message);

function instant(v: unknown, what: string): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") throw bad(`${what}: a date and time`);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${what}: a date and time`);
  return d.toISOString();
}

/** The two times as stored (ISO, or null); the departure not before the arrival, neither in the future. */
export function cleanStopTimes(arrival: unknown, departure: unknown, now: Date): { arrival: string | null; departure: string | null } {
  const a = instant(arrival, "Arrived");
  const d = instant(departure, "Left");
  if (d && !a) throw bad("Give when the truck arrived before when it left");
  for (const [v, what] of [
    [a, "Arrived"],
    [d, "Left"],
  ] as const) {
    if (v && new Date(v).getTime() > now.getTime() + MAX_AHEAD_MS) throw bad(`${what} cannot be in the future`);
  }
  if (a && d && d < a) throw bad("The truck cannot leave before it arrived");
  return { arrival: a, departure: d };
}

/** Minutes the truck stood at a stop beyond the free time (0 when within it); null without both times. */
export function waitingOver(stop: { actualArrival?: string | null; actualDeparture?: string | null }, freeMinutes: number): { minutes: number; over: number } | null {
  if (!stop.actualArrival || !stop.actualDeparture) return null;
  const minutes = Math.max(0, Math.round((new Date(stop.actualDeparture).getTime() - new Date(stop.actualArrival).getTime()) / 60_000));
  return { minutes, over: Math.max(0, minutes - freeMinutes) };
}
