import { secret } from "encore.dev/config";
import { signContentToken, verifyContentToken } from "../../../lib/signedUrl";

// Download links for files sent in a quote's chat: the browser opens them as plain links without
// the auth header, so each link carries a short-lived token naming the file and the company.

const jwtSecret = secret("JWT_SECRET");
const KIND = "quote-chat-file";

/**
 * How long a link to a chat file works. Whoever has it opens the file, signed in or not, so it is short
 * (owner's decision, 22 Dec 2026: 5 minutes). The open chat reads its messages every 10 seconds and
 * gets fresh links with them, and a click on one that ended meanwhile renews it (useFilePreview).
 */
const LINK_SECONDS = 5 * 60;

/** The API path that serves one chat file, with a token valid for 5 minutes. */
export function chatFileUrl(id: string, companyId: string): string {
  const token = signContentToken(jwtSecret(), { kind: KIND, id, companyId }, LINK_SECONDS);
  return `/sales-quote-chat-files/${id}/content?t=${encodeURIComponent(token)}`;
}

/** The company a valid token for this file was issued to; null when missing, forged or expired. */
export function companyOfChatFileToken(token: string | null, id: string): string | null {
  const claim = verifyContentToken(jwtSecret(), token, KIND);
  return claim && claim.id === id ? claim.companyId : null;
}
