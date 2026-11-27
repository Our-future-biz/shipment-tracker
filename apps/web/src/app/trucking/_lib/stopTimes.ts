// When the truck arrived at a stop and left it, and the waiting over the free time it shows (Owl Council 3, R8).

/** Minutes the truck stood at a stop and how many over the free time; null without both times. */
export function waitingOver(stop: { actualArrival?: string | null; actualDeparture?: string | null }, freeMinutes: number): { minutes: number; over: number } | null {
  if (!stop.actualArrival || !stop.actualDeparture) return null;
  const minutes = Math.max(0, Math.round((new Date(stop.actualDeparture).getTime() - new Date(stop.actualArrival).getTime()) / 60_000));
  return { minutes, over: Math.max(0, minutes - freeMinutes) };
}

const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);

/** "Stood 2 h 15 min — 15 min over the free 2 h" / "Stood 1 h — within the free 2 h"; "" without both times. */
export function waitingText(stop: { actualArrival?: string | null; actualDeparture?: string | null }, freeMinutes: number): string {
  const w = waitingOver(stop, freeMinutes);
  if (!w) return "";
  return `Stood ${hm(w.minutes)} — ${w.over ? `${hm(w.over)} over` : "within"} the free ${hm(freeMinutes)}`;
}

/** What stops saving the times, or null: the departure not before the arrival, nothing in the future. */
export function stopTimesProblem(arrival: string | null, departure: string | null, now: Date = new Date()): string | null {
  if (departure && !arrival) return "Give when the truck arrived before when it left";
  const ahead = now.getTime() + 15 * 60_000;
  if ((arrival && new Date(arrival).getTime() > ahead) || (departure && new Date(departure).getTime() > ahead)) return "A time cannot be in the future";
  if (arrival && departure && departure < arrival) return "The truck cannot leave before it arrived";
  return null;
}
