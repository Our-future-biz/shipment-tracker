import { randomInt } from "node:crypto";
import { hashToken } from "../../../lib/oneTimeToken";
import type { AgentAccess } from "../interfaces/interfaces";

// The rules of a handling agent's own password and of the code at sign-in (Council Outlay 18, S1 and S5). Pure.

export const LINK_HOURS = 72;
export const CODE_MINUTES = 10;
/** Wrong codes one code takes. */
export const CODE_TRIES = 5;

export const LINK_INVALID = "This link is no longer valid: it was used, replaced by a newer one, or is older than 72 hours. Ask your contact for a new one.";
export const CODE_INVALID = "The code is not right, or no longer valid. Check the newest e-mail, or sign in again for a new code.";

/** Where the page of a password link lives in the web app. */
export const passwordLinkUrl = (appUrl: string, token: string): string => `${appUrl}/set-password/${token}`;

/** Six digits, zeros in front included. */
export const newCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");
/** Hashed with the page's token, which is not stored: a million codes are soon tried on a hash of the digits alone. */
export const hashCode = (token: string, code: string): string => hashToken(`${token}:${code}`);

/** "w***@agency.example": enough to know which mailbox to open. */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 1 ? "***" : `${email[0]}***${email.slice(at)}`;
}

/** How an agent's account stands; null for everybody else, whose sign-ins are not kept. */
export function agentAccess(u: { role: string; passwordHash: string; passwordOwnAt: Date | null; lastSignedInAt: Date | null }, linkExpiresAt: Date | null): AgentAccess | null {
  if (u.role !== "agent") return null;
  return {
    password: !u.passwordHash ? "none" : u.passwordOwnAt ? "own" : "ours",
    linkExpiresAt: linkExpiresAt?.toISOString() ?? null,
    lastSignedInAt: u.lastSignedInAt?.toISOString() ?? null,
  };
}

export const passwordLinkMail = (to: string, ourCompany: string, url: string) => ({
  to: [to],
  subject: `Agent portal${ourCompany ? ` of ${ourCompany}` : ""}: set your password`,
  text: [
    "Hello,",
    "",
    `Set your password for the agent portal${ourCompany ? ` of ${ourCompany}` : ""} here:`,
    url,
    "",
    `The link works once, within ${LINK_HOURS} hours. Your sign-in is this e-mail address.`,
    "If you did not expect this e-mail, do not use the link and tell your contact.",
  ].join("\n"),
});

export const codeMail = (to: string, code: string) => ({
  to: [to],
  subject: "Your sign-in code for the agent portal",
  text: [`Your sign-in code: ${code}`, "", `It is valid for ${CODE_MINUTES} minutes. Nobody of us will ever ask you for it.`, "If you did not just sign in, somebody knows your password: tell your contact."].join("\n"),
});
