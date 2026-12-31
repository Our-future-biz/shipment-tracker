import { secret } from "encore.dev/config";
import { signContentToken, verifyContentToken } from "../../../lib/signedUrl";

// Download links for stored files (a shipment's, a master job's, a change request's new file): the
// raw content endpoints can't receive the auth header (the browser opens them as plain links), so
// each link carries a short-lived token of its own kind.

const jwtSecret = secret("JWT_SECRET");
const KIND = "shipment-attachment";

/** The API path that serves one file, with a token valid for an hour. */
export function attachmentContentUrl(shipmentId: string, id: string, companyId: string): string {
  const token = signContentToken(jwtSecret(), { kind: KIND, id, companyId });
  return `/shipments/${shipmentId}/attachments/${id}/content?t=${encodeURIComponent(token)}`;
}

/** The company a valid token for this file was issued to; null when it is missing, forged or expired. */
export function companyOfContentToken(token: string | null, id: string): string | null {
  const claim = verifyContentToken(jwtSecret(), token, KIND);
  return claim && claim.id === id ? claim.companyId : null;
}

// A master job document's link has a kind of its own, so a shipment file's token never opens one, or the other way round.
const MASTER_JOB_DOCUMENT_KIND = "master-job-document";

/** The API path that serves one master job document, with a token valid for an hour. */
export function masterJobDocumentContentUrl(masterJobId: string, id: string, companyId: string): string {
  const token = signContentToken(jwtSecret(), { kind: MASTER_JOB_DOCUMENT_KIND, id, companyId });
  return `/master-jobs/${masterJobId}/documents/${id}/content?t=${encodeURIComponent(token)}`;
}

/** The company a valid token for this master job document was issued to; null when it is missing, forged or expired. */
export function companyOfMasterJobDocumentToken(token: string | null, id: string): string | null {
  const claim = verifyContentToken(jwtSecret(), token, MASTER_JOB_DOCUMENT_KIND);
  return claim && claim.id === id ? claim.companyId : null;
}

// A handling agent's own file, and a document of ours it was shown: each a kind of its own, so neither token opens anything else.
const AGENT_KINDS = { sent: "co-loading-agent-file", shown: "co-loading-agent-share" } as const;
export type AgentLinkKind = keyof typeof AGENT_KINDS;

/** The API path that serves a file between us and a handling agent, with a token valid for an hour. */
export function agentFileContentUrl(kind: AgentLinkKind, id: string, companyId: string): string {
  const token = signContentToken(jwtSecret(), { kind: AGENT_KINDS[kind], id, companyId });
  return `/co-loading/agent-papers/${kind}/${id}/content?t=${encodeURIComponent(token)}`;
}

/** The company a valid token for this file was issued to; null when it is missing, forged or expired. */
export function companyOfAgentFileToken(token: string | null, kind: AgentLinkKind, id: string): string | null {
  const claim = verifyContentToken(jwtSecret(), token, AGENT_KINDS[kind]);
  return claim && claim.id === id ? claim.companyId : null;
}

const CHANGE_KIND = "document-change-request";

/** The API path that serves the new file of a request to change a document, with a token valid for an hour. */
export function documentChangeContentUrl(id: string, companyId: string): string {
  const token = signContentToken(jwtSecret(), { kind: CHANGE_KIND, id, companyId });
  return `/document-change-requests/${id}/content?t=${encodeURIComponent(token)}`;
}

/** The company a valid token for this request's file was issued to; null when it is missing, forged or expired. */
export function companyOfDocumentChangeToken(token: string | null, id: string): string | null {
  const claim = verifyContentToken(jwtSecret(), token, CHANGE_KIND);
  return claim && claim.id === id ? claim.companyId : null;
}
