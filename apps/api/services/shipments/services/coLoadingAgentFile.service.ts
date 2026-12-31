import { createHash, randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { addDays, businessDay } from "../../../lib/businessDate";
import type { FileContent } from "../../../lib/fileContent";
import { isUuid } from "../../../lib/uuid";
import type { Tx } from "../db/db";
import type { AgentFile, AgentFiles, AgentFileToCheck, AgentShownFile, AgentVisibility, ServiceAgentFiles } from "../interfaces/interfaces";
import { AGENT_FILE_KINDS, AGENT_FILE_MAX_BYTES, AGENT_FILE_NOTE_MAX, agentFileKey, agentFileRef, agentFileType, cleanFileName, filedName, isAgentFileKind, isReplaceable, kindProblem, shareProblem } from "../lib/coLoadingAgentFile";
import { refuseReasonProblem } from "../lib/coLoadingAgentQueue";
import { sentences } from "../lib/coLoadingAgentRecord";
import { agentFileContentUrl, companyOfAgentFileToken, type AgentLinkKind } from "../lib/contentToken";
import { canManageDocuments, replaceApprovedRefusal } from "../lib/documentRules";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { documentTypeLabel, documentTypeRefusal } from "../lib/requiredDocuments";
import { userNameOf } from "../lib/userName";
import { AGENT_FILES_MAX, coLoadingAgentFileRepository as repo, type AgentPlace, type ListedFile, type ShownFile } from "../repositories/coLoadingAgentFile.repository";
import { coLoadingSailingRepository as sailings } from "../repositories/coLoadingSailing.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobDocumentRepository } from "../repositories/masterJobDocument.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { CoLoadingAgentFileRecord } from "../schemas/coLoadingAgentFile.schema";
import { agentFileBucket } from "../storage/agentFileBucket";
import { attachmentBucket } from "../storage/attachmentBucket";
import { masterJobDocumentBucket } from "../storage/masterJobDocumentBucket";
import { attachmentService, REPLACED_PREFIX } from "./attachment.service";
import { coLoadingAgentService as portal } from "./coLoadingAgent.service";
import { dayStart, requireUnderDaily, withDailyLimit } from "./coLoadingAgentLimit";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { documentTurn } from "./documentTurn";
import { masterJobDocumentService } from "./masterJobDocument.service";

interface Caller {
  userID: string;
  companyID: string;
  role: string;
}

/** A paper accepted before, still among our documents, that a new one may replace. */
interface Earlier {
  sourceRef: string;
  fileName: string;
  approved: boolean;
}

const NOT_WAITING = "This file no longer waits: it was accepted, refused or withdrawn meanwhile.";
const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");
const kindLabel = (kind: string) => (isAgentFileKind(kind) ? AGENT_FILE_KINDS[kind].label : "Other");
/** "Packing list pl.pdf": what the record calls a file. */
const words = (f: { kind: string; fileName: string }) => (kindLabel(f.kind) === "Other" ? f.fileName : `${kindLabel(f.kind)} ${f.fileName}`);

const item = (r: ListedFile): AgentFile => ({
  id: r.id,
  serviceId: r.serviceId,
  sailing: r.sailingId && nameOf(r) ? { id: r.sailingId, name: nameOf(r) } : null,
  shipmentId: r.shipmentId,
  jobNumber: r.jobNumber,
  kind: isAgentFileKind(r.kind) ? r.kind : "other",
  kindLabel: kindLabel(r.kind),
  note: r.note,
  fileName: r.fileName,
  fileType: r.fileType,
  fileSize: r.fileSize,
  contentUrl: agentFileContentUrl("sent", r.id, r.companyId),
  status: r.status === "accepted" || r.status === "refused" ? r.status : "waiting",
  reason: r.status === "refused" ? r.refusedReason : "",
  sentAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

const shownItem = (r: ShownFile, companyId: string): AgentShownFile => ({
  id: r.id,
  serviceId: r.serviceId,
  sailing: r.sailingId ? { id: r.sailingId, name: nameOf(r) } : null,
  shipmentId: r.shipmentId,
  jobNumber: r.jobNumber,
  documentType: documentTypeLabel(r.documentType),
  fileName: r.fileName,
  fileType: r.fileType,
  fileSize: r.fileSize,
  contentUrl: agentFileContentUrl("shown", r.id, companyId),
  since: r.sharedAt.toISOString(),
});

export interface SentFile {
  kind: string;
  note: string;
  fileName: string;
  contentBase64: string;
}
/** A document of ours: of a shipment, or of a Master Job. */
export type DocumentOf = { shipmentId: string } | { masterJobId: string };

// The papers between us and a handling agent (Council Outlay 18, step 10; rules in lib/coLoadingAgentFile): what the agent sends,
// which waits until one of us accepts it into our documents, and those of our documents one of us switched on for it.
class CoLoadingAgentFileService {
  // ─── The agent's side ───

  /** What the agent sent us, and what it sees of ours. Our own people read it as an agent (`asked`). */
  async files(caller: Caller, asked?: string): Promise<AgentFiles> {
    const { companyID: companyId } = caller;
    const agent = await portal.agentOf(caller, asked);
    const services = new Set((await portal.servicesOf(agent, companyId)).map((s) => s.id));
    const [sent, shown] = await Promise.all([repo.list(companyId, { agentCustomerId: agent }), repo.shown(companyId, { agentCustomerId: agent })]);
    return {
      sent: sent.filter((f) => services.has(f.serviceId)).map(item),
      shown: shown.filter((f) => services.has(f.serviceId)).map((f) => shownItem(f, companyId)),
      more: sent.length >= AGENT_FILES_MAX || shown.length >= AGENT_FILES_MAX,
    };
  }

  /** The agent sends a file of one of its shipments (`shipmentId`), or of a box it handles (`sailingId`). It waits for us. */
  async send(of: { shipmentId: string | null; sailingId: string | null }, sent: SentFile, caller: Caller): Promise<{ id: string | null }> {
    const { companyID: companyId } = caller;
    const agent = await portal.bookingAgent(caller);
    const { place, called } = await this.placeFor(of, agent, companyId);
    const problem = kindProblem(sent.kind, of.shipmentId ? "shipment" : "box");
    if (problem) throw APIError.invalidArgument(problem);
    const limited = { serviceId: place.serviceId, agentCustomerId: agent };
    // Before the file is looked at and stored; it is counted again, by turns, as it is kept.
    await withDailyLimit(limited, caller, async () => requireUnderDaily(await repo.sentSince(caller.userID, companyId, dayStart())), "files");
    const note = sent.note.trim();
    if (note.length > AGENT_FILE_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${AGENT_FILE_NOTE_MAX} characters.`);
    const bytes = Buffer.from(sent.contentBase64, "base64");
    if (bytes.length === 0) throw APIError.invalidArgument("The file is empty.");
    if (bytes.length > AGENT_FILE_MAX_BYTES) throw APIError.invalidArgument(`The file is larger than ${AGENT_FILE_MAX_BYTES / 1024 / 1024} MB: make it smaller or split it.`);
    const fileName = cleanFileName(sent.fileName);
    const type = agentFileType(fileName, bytes);
    if ("error" in type) throw APIError.invalidArgument(type.error);

    const by = await this.by(caller);
    const storageKey = agentFileKey(businessDay(new Date()), agent, randomUUID());
    await agentFileBucket.upload(storageKey, bytes, { contentType: type.type });
    const values = { serviceId: place.serviceId, agentCustomerId: agent, sailingId: place.sailingId, shipmentId: of.shipmentId, kind: sent.kind, note, fileName, fileType: type.type, fileSize: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), storageKey };
    let id: string | null;
    try {
      id = await withDailyLimit(limited, caller, () => repo.add(values, companyId, by, dayStart(), requireUnderDaily), "files");
    } catch (err) {
      await this.drop(storageKey);
      throw err;
    }
    // The same file waits there already: a second send after a lost answer.
    if (!id) await this.drop(storageKey);
    else await record.add("agent", { ...this.of(values), did: "file", text: sentences(`Sent us ${words(values)} for ${called}`, note) }, caller);
    return { id };
  }

  /** The shipment or box a file is for, as far as it is the agent's. */
  private async placeFor(of: { shipmentId: string | null; sailingId: string | null }, agent: string, companyId: string): Promise<{ place: AgentPlace; called: string }> {
    if (of.shipmentId) {
      const place = isUuid(of.shipmentId) ? await repo.placeOfShipment(of.shipmentId, companyId) : null;
      const [shipment] = place?.agentCustomerId === agent ? await sailings.shipmentsToLink([of.shipmentId], companyId) : [];
      if (!place || !shipment) throw APIError.notFound("The shipment is not among yours.");
      if (shipment.status === CANCELLED_STATUS) throw APIError.failedPrecondition(`${shipment.jobNumber} is cancelled: it takes no more files.`);
      return { place, called: shipment.jobNumber || "a shipment with no number yet" };
    }
    if (!of.sailingId) throw APIError.invalidArgument("Pick what the file is for.");
    const { row, service } = await portal.found(of.sailingId, agent, companyId);
    return { place: { serviceId: service.id, agentCustomerId: agent, sailingId: row.id }, called: `the box of ${nameOf(row)}` };
  }

  async withdraw(id: string, expected: string, caller: Caller): Promise<void> {
    const agent = await portal.bookingAgent(caller);
    const row = await this.found(id, caller.companyID);
    if (row.agentCustomerId !== agent) throw APIError.notFound("File not found");
    if (!(await repo.settle(row.id, caller.companyID, expected, { status: "withdrawn" }, await this.by(caller)))) throw APIError.failedPrecondition(NOT_WAITING);
    await this.drop(row.storageKey);
    await record.add("agent", { ...this.of(row), did: "file", text: `Withdrew ${words(row)}` }, caller);
  }

  // ─── Our people's side ───

  /** What waits to be checked on a service, and what its agent sees of our documents on it. */
  async ofService(serviceId: string, companyId: string): Promise<ServiceAgentFiles> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const [waiting, shown] = await Promise.all([repo.list(companyId, { serviceId: service.id }), service.handlingAgentId ? repo.shown(companyId, { agentCustomerId: service.handlingAgentId }) : []]);
    const earlier = await this.earlierOf(waiting, companyId);
    return {
      waiting: waiting.map(
        (r): AgentFileToCheck => ({
          ...item(r),
          shipper: r.shipper,
          askedByName: r.askedByName,
          documentType: isAgentFileKind(r.kind) ? AGENT_FILE_KINDS[r.kind].documentType : "Other",
          masterJob: r.masterJobId ? { id: r.masterJobId, mczNumber: r.mczNumber } : null,
          earlier: earlier.get(r.id)?.fileName ?? null,
          earlierApproved: earlier.get(r.id)?.approved ?? false,
        }),
      ),
      shown: shown.filter((f) => f.serviceId === service.id).map((f) => ({ ...shownItem(f, companyId), documentId: f.documentId, masterJobId: f.masterJobId, sharedByName: f.sharedByName })),
    };
  }

  /** Of each of these files, by its id, the last paper of the same kind we accepted for the same place that is still among our documents and replaced by none. */
  private async earlierOf(rows: readonly (CoLoadingAgentFileRecord & { masterJobId: string | null })[], companyId: string): Promise<Map<string, Earlier>> {
    const accepted = await repo.acceptedBefore(rows.filter((r) => isReplaceable(r.kind)), companyId);
    const some = rows.filter((r) => (accepted.get(r.id) ?? []).length > 0);
    const refsOf = (of: typeof some) => [...new Set(of.flatMap((r) => accepted.get(r.id)!.map((f) => agentFileRef(f.id))))];
    const ofShipments = some.filter((r) => r.shipmentId !== null);
    const ofJobs = some.filter((r) => r.shipmentId === null && r.masterJobId !== null);
    const [papers, jobPapers] = await Promise.all([
      shipmentAttachmentRepository.bySourceRefs([...new Set(ofShipments.map((r) => r.shipmentId!))], companyId, refsOf(ofShipments)),
      masterJobDocumentRepository.bySourceRefs([...new Set(ofJobs.map((r) => r.masterJobId!))], companyId, refsOf(ofJobs)),
    ]);
    const out = new Map<string, Earlier>();
    for (const r of some) {
      const kept: { sourceRef: string; fileName: string; customsStatus?: string | null }[] = r.shipmentId ? papers.filter((d) => d.shipmentId === r.shipmentId) : jobPapers.filter((d) => d.masterJobId === r.masterJobId);
      const last = accepted.get(r.id)!.map((f) => kept.find((d) => d.sourceRef === agentFileRef(f.id) && !d.fileName.startsWith(REPLACED_PREFIX))).find((d) => d !== undefined);
      if (last) out.set(r.id, { sourceRef: last.sourceRef, fileName: last.fileName, approved: last.customsStatus === "approved" });
    }
    return out;
  }

  /**
   * One of us accepts the file: a copy becomes a document of the shipment, or of the box's Master Job, under `documentType`.
   * `how`, asked when an earlier one stands there: beside it ("add"), or the earlier one is set aside, marked as replaced ("replace"): a manager's to do when customs approved it.
   */
  async accept(id: string, expected: string, said: { documentType?: string; how?: string }, actor: Caller): Promise<void> {
    const { companyID: companyId, userID: userId } = actor;
    const row = await this.found(id, companyId);
    if (row.status !== "waiting" || row.updatedAt.toISOString() !== expected) throw APIError.failedPrecondition(NOT_WAITING);
    const documentType = said.documentType?.trim() || (isAgentFileKind(row.kind) ? AGENT_FILE_KINDS[row.kind].documentType : "Other");
    const unknown = documentTypeRefusal(documentType);
    if (unknown) throw APIError.invalidArgument(unknown);
    const masterJobId = row.shipmentId ? null : await this.masterJobOf(row, companyId);
    // Read before what stands there: one accepted after this is seen in the transaction below.
    const before = isReplaceable(row.kind) ? await repo.acceptedOf(row, companyId) : 0;
    const earlier = (await this.earlierOf([{ ...row, masterJobId }], companyId)).get(row.id) ?? null;
    if (earlier && said.how !== "add" && said.how !== "replace") throw APIError.failedPrecondition(`${earlier.fileName} was accepted before: say whether this file replaces it or is kept beside it.`);
    const replaces = said.how === "replace" ? earlier : null;
    if (replaces?.approved && !canManageDocuments(actor.role)) throw APIError.permissionDenied(replaceApprovedRefusal(replaces.fileName));
    const by = await this.by(actor);
    const settle = async (tx: Tx) => {
      if (isReplaceable(row.kind) && (await repo.acceptedOf(row, companyId, tx)) !== before) throw APIError.failedPrecondition("A colleague accepted another file of this kind just now: look at it, and accept this one again.");
      if (!(await repo.settle(row.id, companyId, expected, { status: "accepted" }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
      await record.answered(tx, { ...this.of(row), text: `Accepted the agent's file: ${words(row)}${replaces ? `, in place of ${replaces.fileName}` : ""}`, agentText: `Your file is accepted: ${words(row)}` }, actor, by);
    };
    const bytes = await this.bytesOf(row);
    const file = { fileName: filedName(row.kind, row.fileName), fileType: row.fileType, documentType, sourceRef: agentFileRef(row.id) };
    const { shipmentId } = row;
    if (shipmentId) {
      await attachmentService.addTogether(shipmentId, companyId, { ...file, contentBase64: bytes.toString("base64") }, null, (storeRecord) =>
        documentTurn(shipmentId, companyId, userId, async (tx, note) => {
          await settle(tx);
          await storeRecord(tx);
          if (replaces) await attachmentService.setAside(tx, note, shipmentId, companyId, replaces.sourceRef, { ...file, from: "sent by the handling agent" }, actor.role);
        }),
      );
    } else {
      await masterJobDocumentService.addWith(masterJobId!, companyId, { ...file, bytes }, async (tx) => {
        await settle(tx);
        if (replaces) await masterJobDocumentRepository.setAside(tx, masterJobId!, companyId, replaces.sourceRef, REPLACED_PREFIX);
      });
    }
  }

  /** The Master Job a box's file is filed on. */
  private async masterJobOf(row: CoLoadingAgentFileRecord, companyId: string): Promise<string> {
    const sailing = row.sailingId ? await sailings.get(row.sailingId, companyId) : null;
    if (!sailing) throw APIError.failedPrecondition("The sailing was deleted: the file can only be refused.");
    const masterJob = sailing.masterJobId ? await masterJobRepository.getByIdForCompany(sailing.masterJobId, companyId) : null;
    if (!masterJob) throw APIError.failedPrecondition("The sailing has no Master Job yet, and that is where the box's papers are kept: make or link one first.");
    return masterJob.id;
  }

  async refuse(id: string, expected: string, reason: string, actor: Caller): Promise<void> {
    const problem = refuseReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await this.found(id, actor.companyID);
    const by = await this.by(actor);
    const settle = async (tx: Tx) => {
      if (!(await repo.settle(row.id, actor.companyID, expected, { status: "refused", refusedReason: reason.trim() }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
    };
    await record.answer(settle, { ...this.of(row), text: sentences(`Refused the agent's file: ${words(row)}`, reason), agentText: sentences(`Your file was refused: ${words(row)}`, reason), atOnce: true }, actor, by);
  }

  /** Whether a handling agent's portal shows this shipment or Master Job, whose, and which of its documents that agent sees. */
  async visibility(of: DocumentOf, companyId: string): Promise<AgentVisibility> {
    const place = await this.placeOf(of, companyId);
    if (!place) return { agent: null, documentIds: [] };
    const [documentIds, name] = await Promise.all([repo.sharedOf(of, place.agentCustomerId, companyId), this.companyName(place.agentCustomerId)]);
    return { agent: { name }, documentIds };
  }

  /** Switches one of our documents on for the handling agent, or off again. */
  async show(of: DocumentOf, documentId: string, on: boolean, actor: Caller): Promise<void> {
    const { companyID: companyId } = actor;
    const ofShipment = "shipmentId" in of;
    if (!isUuid(documentId) || !isUuid(ofShipment ? of.shipmentId : of.masterJobId)) throw APIError.notFound("Document not found");
    const document = ofShipment ? await shipmentAttachmentRepository.getForShipment(documentId, of.shipmentId, companyId) : await masterJobDocumentRepository.getForMasterJob(documentId, of.masterJobId, companyId);
    if (!document) throw APIError.notFound("Document not found");
    const place = await this.placeOf(of, companyId);
    const type = documentTypeLabel(document.documentType);
    const called = `${type === "Other" ? "" : `${type || "Document"} `}${document.fileName}`;
    const act = place && { serviceId: place.serviceId, agentCustomerId: place.agentCustomerId, sailingId: place.sailingId, did: "shown" as const, shipmentIds: ofShipment ? [of.shipmentId] : [] };
    if (!on) {
      // Off is always possible, also once the shipment is no longer the agent's.
      if ((await repo.unshare(document.id, companyId)) && act) await record.add("ours", { ...act, text: `Hid from the agent: ${called}`, agentText: "" }, actor);
      return;
    }
    if (!place || !act) throw APIError.failedPrecondition(ofShipment ? "No handling agent's portal shows this shipment: it is in none of the agent's boxes, nor confirmed to it." : "No handling agent's portal shows this Master Job.");
    const problem = shareProblem(document.documentType);
    if (problem) throw APIError.failedPrecondition(problem);
    const added = await repo.share({ agentCustomerId: place.agentCustomerId, shipmentId: ofShipment ? of.shipmentId : null, masterJobId: ofShipment ? null : of.masterJobId, documentId: document.id }, companyId, await this.by(actor));
    if (added) await record.add("ours", { ...act, text: `Showed the agent: ${called}`, agentText: `A file for you: ${called}` }, actor);
  }

  private placeOf(of: DocumentOf, companyId: string): Promise<AgentPlace | null> {
    const id = "shipmentId" in of ? of.shipmentId : of.masterJobId;
    if (!isUuid(id)) return Promise.resolve(null);
    return "shipmentId" in of ? repo.placeOfShipment(id, companyId) : repo.placeOfMasterJob(id, companyId);
  }

  // ─── The files themselves ───

  /** The bytes of a file for the public content endpoint: only with a valid token for it, and as it stands now - not one withdrawn or switched off since. */
  async content(kind: AgentLinkKind, id: string, token: string | null): Promise<FileContent | null> {
    const companyId = isUuid(id) ? companyOfAgentFileToken(token, kind, id) : null;
    if (!companyId) return null;
    try {
      if (kind === "sent") {
        const row = await repo.openable(id, companyId);
        return row ? { fileName: row.fileName, fileType: row.fileType, buffer: await agentFileBucket.download(row.storageKey) } : null;
      }
      const [shown] = await repo.shown(companyId, { shareId: id });
      if (!shown?.storageKey) return null;
      const buffer = shown.shipmentId ? await attachmentBucket.download(shown.storageKey) : await masterJobDocumentBucket.download(shown.storageKey);
      return { fileName: shown.fileName, fileType: shown.fileType, buffer };
    } catch (err) {
      log.warn(err, "Co-Loading: a file between us and an agent is missing from storage", { kind, id });
      return null;
    }
  }

  /**
   * Clears storage of files no record keeps: a send or a withdrawal that broke off between the two. Of the days from a week to
   * two days ago only, so that nothing just being sent is touched. What we refused stays, on our own decision (31 Dec 2026).
   */
  async sweep(today = businessDay(new Date())): Promise<{ removed: number }> {
    let removed = 0;
    for (let back = 2; back <= 7; back++) {
      const names: string[] = [];
      for await (const entry of agentFileBucket.list({ prefix: `${addDays(today, -back)}/` })) names.push(entry.name);
      for (let i = 0; i < names.length; i += 500) {
        const some = names.slice(i, i + 500);
        const kept = await repo.keptKeys(some);
        for (const name of some.filter((n) => !kept.has(n))) {
          await agentFileBucket.remove(name);
          removed++;
        }
      }
    }
    if (removed > 0) log.info("Co-Loading: files of agents that no record keeps were removed from storage", { removed });
    return { removed };
  }

  private async bytesOf(row: CoLoadingAgentFileRecord): Promise<Buffer> {
    try {
      return await agentFileBucket.download(row.storageKey);
    } catch (err) {
      log.warn(err, "Co-Loading: an agent's file could not be read", { fileId: row.id });
      throw APIError.unavailable("The file could not be read just now: try again in a moment.");
    }
  }

  private drop(storageKey: string): Promise<void> {
    return agentFileBucket.remove(storageKey).catch((err: unknown) => log.warn(err, "Co-Loading: an agent's file was left in storage", { storageKey }));
  }

  private of = (row: { serviceId: string; agentCustomerId: string; sailingId: string | null; shipmentId: string | null }) => ({ serviceId: row.serviceId, agentCustomerId: row.agentCustomerId, sailingId: row.sailingId, shipmentIds: row.shipmentId ? [row.shipmentId] : [] });

  private async companyName(agentCustomerId: string): Promise<string> {
    try {
      const { customers: found } = await customers._internalCustomerRefs({ customerIds: [agentCustomerId] });
      return found[0]?.companyName || "the handling agent";
    } catch (err) {
      log.warn(err, "Co-Loading: the handling agent's company could not be read");
      return "the handling agent";
    }
  }

  private async found(id: string, companyId: string): Promise<CoLoadingAgentFileRecord> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("File not found");
    return row;
  }

  private async by({ userID }: Caller) {
    return { id: userID, name: await userNameOf(userID) };
  }
}

export const coLoadingAgentFileService = new CoLoadingAgentFileService();
