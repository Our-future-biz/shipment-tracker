import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// The secret in a link (the haulier's order link, a portal user's or an agent's password link): 32 random bytes,
// base64url in the URL; only the SHA-256 of the token is stored. Pure helpers.

export const hashToken = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

/** A new token and the hash that is stored. */
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** A token as it can appear in the URL: 43 base64url characters; anything else is no token. */
export const looksLikeToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);

/** Constant-time comparison of a stored hash with the hash of the token given. */
export function tokenMatches(storedHash: string, token: string): boolean {
  const a = Buffer.from(storedHash, "hex");
  const b = Buffer.from(hashToken(token), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
