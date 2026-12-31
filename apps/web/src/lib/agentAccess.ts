// A handling agent's accounts, as said where the agent is named and in the users list. Pure, so it is tested without React.

import type { services } from "@/lib/api/client";
import { AGENT_ROLE } from "./agentAccount";
import { formatDate, formatDateTime } from "./date";

type Account = Pick<services.AuthUserInfo, "role" | "agentCustomerId" | "access">;

/** The accounts that work for this company of the Customer Database. */
export const accountsOfAgent = <T extends Account>(users: T[], customerId: string | null): T[] =>
  customerId === null ? [] : users.filter((u) => u.role === AGENT_ROLE && u.agentCustomerId === customerId);

export const accountsWords = (n: number): string => `${n} ${n === 1 ? "account" : "accounts"}`;

/** "2 accounts, last signed in on 30.12.2026 · 1 without a password yet"; null when there is none, which is a warning of its own. */
export function agentAccountsLine(accounts: Account[]): string | null {
  if (accounts.length === 0) return null;
  const last = accounts.map((u) => u.access?.lastSignedInAt ?? "").sort().at(-1);
  const waiting = accounts.filter((u) => u.access?.password === "none").length;
  const signedIn = last ? `last signed in on ${formatDate(last)}` : "no sign-in recorded yet";
  return `${accountsWords(accounts.length)}, ${signedIn}${waiting > 0 ? ` · ${waiting} without a password yet` : ""}`;
}

/** How one account stands, under its name in the users list; `warn`: something is left to do. */
export function accessWords(access: services.AgentAccess, now: Date): { text: string; warn: boolean } {
  const linkLive = access.linkExpiresAt !== null && new Date(access.linkExpiresAt) > now;
  if (access.password === "none") {
    return linkLive ? { text: `No password yet: the link is valid until ${formatDateTime(access.linkExpiresAt)}`, warn: false } : { text: "Cannot sign in: no password, and no valid link. Make a new link.", warn: true };
  }
  const signedIn = access.lastSignedInAt ? `Last signed in on ${formatDateTime(access.lastSignedInAt)}` : "No sign-in recorded yet";
  return access.password === "ours" ? { text: `${signedIn} · password typed by us, make a new link`, warn: true } : { text: signedIn, warn: false };
}
