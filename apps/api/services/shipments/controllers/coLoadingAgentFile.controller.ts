import { api, type Query } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { writeFileResponse, writeNotFound } from "../../../lib/fileContent";
import type { AgentFiles, AgentVisibility, ServiceAgentFiles } from "../interfaces/interfaces";
import { coLoadingAgentFileService as service } from "../services/coLoadingAgentFile.service";

// The papers between us and a handling agent (lib/coLoadingAgentFile). The endpoints under /co-loading/agent/ are the agent's
// (lib/agentRole AGENT_ROLE_OPEN), its company read from the account; the others are our people's.

/** What the agent sent us and what it sees of our documents. `agent`: for our own people, whose to show. */
export const coLoadingAgentFiles = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/agent/files" },
  async ({ agent }: { agent?: Query<string & MaxLen<36>> }): Promise<AgentFiles> => service.files(getAuthData()!, agent),
);

export interface AgentFileSendRequest {
  /** One of the agent's shipments; left out, the file is of a box. */
  shipmentId?: string & MaxLen<36>;
  /** The box, with no shipment only. */
  sailingId?: string & MaxLen<36>;
  /** What it is (lib/coLoadingAgentFile AGENT_FILE_KINDS). */
  kind: string & MaxLen<30>;
  note?: string & MaxLen<1200>;
  fileName: string & MinLen<1> & MaxLen<1000>;
  /** At most 15 MB of file. */
  contentBase64: string;
}

/** The agent sends a file: it waits until one of us accepts or refuses it. `id` is null when the same file waits there already. */
export const coLoadingAgentFileSend = api(
  // 21 MiB: base64 makes 15 MB a third longer.
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/files", bodyLimit: 21 * 1024 * 1024 },
  async ({ shipmentId, sailingId, note, ...file }: AgentFileSendRequest): Promise<{ id: string | null }> =>
    service.send({ shipmentId: shipmentId?.toLowerCase() || null, sailingId: sailingId?.toLowerCase() || null }, { ...file, note: note ?? "" }, getAuthData()!),
);

/** `expected`: the file's updatedAt as the page shows it. */
export const coLoadingAgentFileWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent/files/:id/withdraw" },
  async ({ id, expected }: { id: string; expected: string & MaxLen<40> }): Promise<void> => service.withdraw(id, expected, getAuthData()!),
);

/** What a service's agent sent and waits to be checked, and what it sees of our documents. */
export const coLoadingServiceAgentFiles = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/agent-files" },
  async ({ id }: { id: string }): Promise<ServiceAgentFiles> => service.ofService(id, getAuthData()!.companyID),
);

/** `how`, asked when an earlier file of the kind was accepted: "add" beside it, or "replace" it. */
export const coLoadingAgentFileAccept = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-files/:id/accept" },
  async ({ id, expected, ...said }: { id: string; expected: string & MaxLen<40>; documentType?: string & MaxLen<100>; how?: string & MaxLen<10> }): Promise<void> => service.accept(id, expected, said, getAuthData()!),
);

export const coLoadingAgentFileRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/agent-files/:id/refuse" },
  async ({ id, expected, reason }: { id: string; expected: string & MaxLen<40>; reason: string & MaxLen<1200> }): Promise<void> => service.refuse(id, expected, reason, getAuthData()!),
);

/** Which of a shipment's documents its handling agent sees. */
export const shipmentAgentVisibility = api(
  { expose: true, auth: true, method: "GET", path: "/shipments/:shipmentId/agent-visibility" },
  async ({ shipmentId }: { shipmentId: string }): Promise<AgentVisibility> => service.visibility({ shipmentId: shipmentId.toLowerCase() }, getAuthData()!.companyID),
);

export const shipmentAgentVisibilitySet = api(
  { expose: true, auth: true, method: "PUT", path: "/shipments/:shipmentId/agent-visibility/:documentId" },
  async ({ shipmentId, documentId, on }: { shipmentId: string; documentId: string; on: boolean }): Promise<void> => service.show({ shipmentId: shipmentId.toLowerCase() }, documentId.toLowerCase(), on, getAuthData()!),
);

/** Which of a Master Job's documents the handling agent of its box sees. */
export const masterJobAgentVisibility = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/agent-visibility" },
  async ({ masterJobId }: { masterJobId: string }): Promise<AgentVisibility> => service.visibility({ masterJobId: masterJobId.toLowerCase() }, getAuthData()!.companyID),
);

export const masterJobAgentVisibilitySet = api(
  { expose: true, auth: true, method: "PUT", path: "/master-jobs/:masterJobId/agent-visibility/:documentId" },
  async ({ masterJobId, documentId, on }: { masterJobId: string; documentId: string; on: boolean }): Promise<void> => service.show({ masterJobId: masterJobId.toLowerCase() }, documentId.toLowerCase(), on, getAuthData()!),
);

// Streams the raw bytes. Inline only for allow-listed safe types; otherwise a download.
// Path: /co-loading/agent-papers/:kind/:id/content?t=<token>[&download=1], kind "sent" or "shown"
export const coLoadingAgentPaperContent = api.raw(
  // Public by necessity: the browser opens this as a plain link, without the auth header. The link carries a short-lived signed
  // token naming the file and the company, given only in the lists above; without a valid one nothing is served.
  { expose: true, auth: false, method: "GET", path: "/co-loading/agent-papers/:kind/:id/content" },
  async (req, resp) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const [, , kind, id] = url.pathname.split("/").filter(Boolean); // [co-loading, agent-papers, kind, id, content]
    const file = kind === "sent" || kind === "shown" ? await service.content(kind, id ?? "", url.searchParams.get("t")) : null;
    if (!file) return writeNotFound(resp);
    // The address holds the token: kept in no cache, and told to no page the file leads to.
    resp.setHeader("Cache-Control", "private, no-store");
    resp.setHeader("Referrer-Policy", "no-referrer");
    writeFileResponse(resp, file, url.searchParams.get("download") === "1");
  },
);
