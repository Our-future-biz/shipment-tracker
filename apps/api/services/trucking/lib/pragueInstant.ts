/** A Prague wall-clock time on a day as an instant. */
export function pragueInstant(date: string, time: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const wall = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Prague",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(guess);
  const offset = new Date(`${wall.replace(" ", "T")}Z`).getTime() - guess.getTime();
  return new Date(guess.getTime() - offset);
}
