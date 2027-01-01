/** "read 08:14", in the company's own time (Prague); "" for no read yet. */
export function readAtWords(at: number): string {
  if (!at || Number.isNaN(at)) return "";
  return `read ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Prague" }).format(new Date(at))}`;
}
