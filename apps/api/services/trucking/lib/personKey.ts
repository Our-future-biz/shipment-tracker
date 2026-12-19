import { createHash } from "node:crypto";

// How the page address names the person the Cockpit is narrowed to (Owl Council 4, K37 (a)): by the user's id, never the
// e-mail, which would stay in browser histories, server logs and every link pasted into a chat. A Handled By who is no
// user any more has no id: a short code made of the e-mail names them, which cannot be read back.

/** The jobs nobody handles. */
export const NOBODY = "nobody";

const codeOf = (email: string) => `x-${createHash("sha256").update(email).digest("hex").slice(0, 16)}`;

/** `email`: in lower case, "" for nobody. `idOf`: the company's users by e-mail; null when they could not be read. */
export const personKey = (email: string, idOf: ReadonlyMap<string, string> | null): string => (email ? (idOf?.get(email) ?? codeOf(email)) : NOBODY);

/**
 * The e-mail a key names: "" for nobody, null for nobody we know. `handlers`: who the jobs name, which is where a code can
 * come from - of a user's, too: one made while the users could not be read still opens.
 */
export function personOfKey(key: string, idOf: ReadonlyMap<string, string>, handlers: Iterable<string>): string | null {
  if (key === NOBODY) return "";
  for (const [email, id] of idOf) if (id === key) return email;
  for (const email of handlers) if (email && codeOf(email) === key) return email;
  return null;
}
