import { and, asc, count, desc, eq, inArray, isNotNull, gte, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/db";
import { PRIVATE_TYPES } from "../lib/coLoadingAgentFile";
import { coLoadingAgentCargoTable as cargo } from "../schemas/coLoadingAgentCargo.schema";
import { coLoadingAgentFileTable as t, type CoLoadingAgentFileRecord } from "../schemas/coLoadingAgentFile.schema";
import { coLoadingAgentShareTable as shares } from "../schemas/coLoadingAgentShare.schema";
import { coLoadingSailingTable as sailings } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services } from "../schemas/coLoadingService.schema";
import { masterJobTable } from "../schemas/masterJob.schema";
import { masterJobDocumentTable } from "../schemas/masterJobDocument.schema";
import { shipmentTable } from "../schemas/shipment.schema";
import { shipmentAttachmentTable } from "../schemas/shipmentAttachment.schema";
import { settleAsked, type Answer, type By } from "./agentAnswer";

/** Where a shipment or a box stands with its agent. */
export interface AgentPlace {
  serviceId: string;
  agentCustomerId: string;
  sailingId: string | null;
}
export type ListedFile = CoLoadingAgentFileRecord & { jobNumber: string; shipper: string; vessel: string; voyage: string; masterJobId: string | null; mczNumber: string };
/** A document of ours an agent sees. */
export interface ShownFile {
  id: string;
  documentId: string;
  serviceId: string;
  sailingId: string | null;
  vessel: string;
  voyage: string;
  shipmentId: string | null;
  masterJobId: string | null;
  jobNumber: string;
  documentType: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  storageKey: string;
  sharedByName: string;
  sharedAt: Date;
}

const live = (companyId: string) => and(eq(t.companyId, companyId), isNull(t.deletedAt));
/**
 * The sailing a file is of: a box's own; for a shipment the one it is in now, not where it was when the file came - and only one of
 * the file's service, as another service may be another agent's.
 */
const linkNow = (companyId: string) => and(eq(links.shipmentId, t.shipmentId), eq(links.companyId, companyId), isNull(links.deletedAt));
const sailingNow = (companyId: string) =>
  and(sql`${sailings.id} = CASE WHEN ${t.shipmentId} IS NULL THEN ${t.sailingId} ELSE ${links.sailingId} END`, eq(sailings.serviceId, t.serviceId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt));

/** The most files a list holds, the newest kept. */
export const AGENT_FILES_MAX = 300;

const cargoServices = alias(services, "cargo_services");
const openFor = (s: typeof services | typeof cargoServices, companyId: string, agent: SQL) => and(eq(s.companyId, companyId), isNull(s.deletedAt), isNull(s.closedAt), eq(s.handlingAgentId, agent));
const AGENT_OF_SHIPMENT = sql`${shipmentTable.agentId}`;
const text = (column: SQL | typeof sailings.vessel) => sql<string>`COALESCE(${column}, '')`;

// The files between us and the handling agents, always read within one company.
export const coLoadingAgentFileRepository = {
  /** How many files this account sent since `since`, withdrawn ones too. */
  async sentSince(userId: string, companyId: string, since: Date, on: Pick<Tx, "select"> = db): Promise<number> {
    const [row] = await on.select({ n: count() }).from(t).where(and(eq(t.companyId, companyId), eq(t.askedById, userId), gte(t.createdAt, since)));
    return row?.n ?? 0;
  },

  /** Keeps a file that waits for us. `judge` gets the account's files since `since` and throws to refuse. Null when the same file waits there already. */
  async add(values: Pick<CoLoadingAgentFileRecord, "serviceId" | "agentCustomerId" | "sailingId" | "shipmentId" | "kind" | "note" | "fileName" | "fileType" | "fileSize" | "sha256" | "storageKey">, companyId: string, by: By, since: Date, judge: (sent: number) => void): Promise<string | null> {
    return db.transaction(async (tx) => {
      // This account's files take turns from here, so that the daily limit holds.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-files:${companyId}:${by.id}`}))`);
      judge(await this.sentSince(by.id, companyId, since, tx));
      const [row] = await tx.insert(t).values({ companyId, ...values, askedById: by.id, askedByName: by.name }).onConflictDoNothing().returning({ id: t.id });
      return row?.id ?? null;
    });
  },

  /** The file, on the sailing it is of now (sailingNow). */
  async get(id: string, companyId: string): Promise<CoLoadingAgentFileRecord | null> {
    const [row] = await db
      .select({ file: t, onSailing: sailings.id })
      .from(t)
      .leftJoin(links, linkNow(companyId))
      .leftJoin(sailings, sailingNow(companyId))
      .where(and(live(companyId), eq(t.id, id)))
      .limit(1);
    return row ? { ...row.file, sailingId: row.onSailing } : null;
  },

  /** With `serviceId`, what waits for our answer on it, the oldest first; with `agentCustomerId`, all of the agent's but the withdrawn, what waits first. Each on the sailing it is of now (sailingNow). */
  async list(companyId: string, of: { serviceId: string } | { agentCustomerId: string }): Promise<ListedFile[]> {
    const ours = "serviceId" in of;
    const rows = await db
      .select({ file: t, onSailing: sailings.id, jobNumber: text(sql`${shipmentTable.jobNumber}`), shipper: text(sql`${shipmentTable.shipper}`), vessel: text(sailings.vessel), voyage: text(sql`${sailings.voyage}`), masterJobId: masterJobTable.id, mczNumber: text(sql`${masterJobTable.mczNumber}`) })
      .from(t)
      .leftJoin(shipmentTable, and(eq(shipmentTable.id, t.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt)))
      .leftJoin(links, linkNow(companyId))
      .leftJoin(sailings, sailingNow(companyId))
      .leftJoin(masterJobTable, and(eq(masterJobTable.id, sailings.masterJobId), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
      .where(and(live(companyId), ours ? and(eq(t.serviceId, of.serviceId), eq(t.status, "waiting")) : and(eq(t.agentCustomerId, of.agentCustomerId), sql`${t.status} <> 'withdrawn'`)))
      .orderBy(...(ours ? [asc(t.createdAt), asc(t.id)] : [sql`CASE WHEN ${t.status} = 'waiting' THEN 0 ELSE 1 END`, desc(t.createdAt), desc(t.id)]))
      .limit(AGENT_FILES_MAX);
    return rows.map(({ file, onSailing, ...rest }) => ({ ...file, ...rest, sailingId: onSailing }));
  },

  /** Of each of these files, by its id, those of the same kind and place we accepted before, the last first: what a new one may replace. One read for all of them. */
  async acceptedBefore(files: readonly CoLoadingAgentFileRecord[], companyId: string): Promise<Map<string, { id: string; fileName: string }[]>> {
    if (files.length === 0) return new Map();
    const shipments = [...new Set(files.flatMap((f) => f.shipmentId ?? []))];
    const boxes = [...new Set(files.flatMap((f) => (f.shipmentId ? [] : (f.sailingId ?? []))))];
    const place = or(shipments.length > 0 ? inArray(t.shipmentId, shipments) : undefined, boxes.length > 0 ? and(isNull(t.shipmentId), inArray(t.sailingId, boxes)) : undefined);
    if (!place) return new Map();
    const rows = await db
      .select({ id: t.id, fileName: t.fileName, kind: t.kind, agentCustomerId: t.agentCustomerId, shipmentId: t.shipmentId, sailingId: t.sailingId })
      .from(t)
      .where(and(live(companyId), place, inArray(t.kind, [...new Set(files.map((f) => f.kind))]), eq(t.status, "accepted")))
      .orderBy(desc(t.decidedAt), desc(t.id));
    const samePlace = (f: CoLoadingAgentFileRecord, r: (typeof rows)[number]) => (f.shipmentId ? r.shipmentId === f.shipmentId : r.shipmentId === null && r.sailingId === f.sailingId);
    return new Map(files.map((f) => [f.id, rows.filter((r) => r.agentCustomerId === f.agentCustomerId && r.kind === f.kind && samePlace(f, r)).map((r) => ({ id: r.id, fileName: r.fileName }))]));
  },

  /** How many files of this one's kind and place we accepted. In a transaction those who accept one there take turns from here to its end, so that two of us never each miss the other's. */
  async acceptedOf(file: CoLoadingAgentFileRecord, companyId: string, tx?: Tx): Promise<number> {
    const place = file.shipmentId ? eq(t.shipmentId, file.shipmentId) : and(isNull(t.shipmentId), file.sailingId ? eq(t.sailingId, file.sailingId) : isNull(t.sailingId));
    await tx?.execute(sql`select pg_advisory_xact_lock(hashtext(${`co-loading-agent-file:${file.shipmentId ?? file.sailingId}:${file.kind}`}))`);
    const [row] = await (tx ?? db).select({ n: count() }).from(t).where(and(live(companyId), place, eq(t.kind, file.kind), eq(t.agentCustomerId, file.agentCustomerId), eq(t.status, "accepted")));
    return row?.n ?? 0;
  },

  /** A file its link still opens: not withdrawn, and - once answered - of a service this agent still has. One that waits is ours to look at whoever has the service. */
  async openable(id: string, companyId: string): Promise<CoLoadingAgentFileRecord | null> {
    const [row] = await db
      .select({ file: t })
      .from(t)
      .leftJoin(services, and(eq(services.id, t.serviceId), eq(services.companyId, companyId), isNull(services.deletedAt), eq(services.handlingAgentId, t.agentCustomerId)))
      .where(and(live(companyId), eq(t.id, id), or(eq(t.status, "waiting"), and(sql`${t.status} <> 'withdrawn'`, isNotNull(services.id)))))
      .limit(1);
    return row?.file ?? null;
  },

  /** Of these storage keys, those of files still kept, of any company: for the job that clears the rest, which names none. */
  async keptKeys(keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await db.select({ key: t.storageKey }).from(t).where(and(inArray(t.storageKey, keys), sql`${t.status} <> 'withdrawn'`));
    return new Set(rows.map((r) => r.key));
  },

  /** Settles a file that waits and is as the page showed it (`expected`, its updatedAt), in the caller's transaction when given; false when it is not. */
  settle(id: string, companyId: string, expected: string, answer: Answer, by: By, on?: Pick<Tx, "update">): Promise<boolean> {
    return settleAsked(t, id, companyId, expected, answer, by, on);
  },

  // ─── Whose papers are the agent's ───

  /** The open service a shipment is on with the agent it names - in one of that agent's boxes, or confirmed to it; null when it is not in the agent's portal. */
  async placeOfShipment(shipmentId: string, companyId: string): Promise<AgentPlace | null> {
    const [row] = await db
      .select({ agent: shipmentTable.agentId, boxService: services.id, sailingId: sailings.id, cargoService: cargoServices.id })
      .from(shipmentTable)
      .leftJoin(links, and(eq(links.shipmentId, shipmentTable.id), eq(links.companyId, companyId), isNull(links.deletedAt)))
      .leftJoin(sailings, and(eq(sailings.id, links.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .leftJoin(services, and(eq(services.id, sailings.serviceId), openFor(services, companyId, AGENT_OF_SHIPMENT)))
      .leftJoin(cargo, and(eq(cargo.shipmentId, shipmentTable.id), eq(cargo.companyId, companyId), isNull(cargo.deletedAt), eq(cargo.status, "confirmed"), eq(cargo.agentCustomerId, AGENT_OF_SHIPMENT)))
      .leftJoin(cargoServices, and(eq(cargoServices.id, cargo.serviceId), openFor(cargoServices, companyId, AGENT_OF_SHIPMENT)))
      .where(and(eq(shipmentTable.companyId, companyId), eq(shipmentTable.id, shipmentId), isNull(shipmentTable.deletedAt)))
      .orderBy(sql`${services.id} IS NULL`, sql`${cargoServices.id} IS NULL`)
      .limit(1);
    if (!row?.agent) return null;
    if (row.boxService) return { agentCustomerId: row.agent, serviceId: row.boxService, sailingId: row.sailingId };
    return row.cargoService ? { agentCustomerId: row.agent, serviceId: row.cargoService, sailingId: null } : null;
  },

  /** The open service whose agent handles the box of a Master Job; null when it is no such box. */
  async placeOfMasterJob(masterJobId: string, companyId: string): Promise<AgentPlace | null> {
    const [row] = await db
      .select({ serviceId: services.id, agent: services.handlingAgentId, sailingId: sailings.id })
      .from(sailings)
      .innerJoin(services, and(eq(services.id, sailings.serviceId), eq(services.companyId, companyId), isNull(services.deletedAt), isNull(services.closedAt)))
      .where(and(eq(sailings.companyId, companyId), eq(sailings.masterJobId, masterJobId), isNull(sailings.deletedAt)))
      .limit(1);
    return row?.agent ? { serviceId: row.serviceId, agentCustomerId: row.agent, sailingId: row.sailingId } : null;
  },

  // ─── Our documents an agent sees ───

  /** Switches a document on for the agent; false when it is on already. */
  async share(values: { agentCustomerId: string; shipmentId: string | null; masterJobId: string | null; documentId: string }, companyId: string, by: By): Promise<boolean> {
    const rows = await db.insert(shares).values({ companyId, ...values, sharedById: by.id, sharedByName: by.name }).onConflictDoNothing().returning({ id: shares.id });
    return rows.length > 0;
  },

  /** Switches a document off, for whichever agent; false when it was not on. */
  async unshare(documentId: string, companyId: string): Promise<boolean> {
    const at = new Date();
    const rows = await db.update(shares).set({ deletedAt: at, updatedAt: at }).where(and(eq(shares.companyId, companyId), eq(shares.documentId, documentId), isNull(shares.deletedAt))).returning({ id: shares.id });
    return rows.length > 0;
  },

  /** What an agent sees of our documents, the last switched on first; with `shareId`, that one alone. Judged as they are now: the document is there and is none of what we pay, and its shipment or box is the agent's. */
  async shown(companyId: string, of: { agentCustomerId: string } | { shareId: string }): Promise<ShownFile[]> {
    const which = and(eq(shares.companyId, companyId), isNull(shares.deletedAt), "shareId" in of ? eq(shares.id, of.shareId) : eq(shares.agentCustomerId, of.agentCustomerId));
    const agent = sql`${shares.agentCustomerId}`;
    const common = { id: shares.id, documentId: shares.documentId, shipmentId: shares.shipmentId, masterJobId: shares.masterJobId, sharedByName: shares.sharedByName, sharedAt: shares.createdAt, sailingId: sailings.id, vessel: text(sailings.vessel), voyage: text(sql`${sailings.voyage}`) };
    const [a, m] = [shipmentAttachmentTable, masterJobDocumentTable];
    const ofShipments = await db
      .select({ ...common, boxService: services.id, cargoService: cargoServices.id, jobNumber: shipmentTable.jobNumber, documentType: a.documentType, fileName: a.fileName, fileType: a.fileType, fileSize: a.fileSize, storageKey: a.storageKey })
      .from(shares)
      .innerJoin(a, and(eq(a.id, shares.documentId), eq(a.shipmentId, shares.shipmentId), eq(a.companyId, companyId), isNull(a.deletedAt), sql`${a.documentType} <> ''`, notInArray(a.documentType, [...PRIVATE_TYPES])))
      .innerJoin(shipmentTable, and(eq(shipmentTable.id, shares.shipmentId), eq(shipmentTable.companyId, companyId), isNull(shipmentTable.deletedAt), eq(shipmentTable.agentId, shares.agentCustomerId)))
      .leftJoin(links, and(eq(links.shipmentId, shipmentTable.id), eq(links.companyId, companyId), isNull(links.deletedAt)))
      .leftJoin(sailings, and(eq(sailings.id, links.sailingId), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .leftJoin(services, and(eq(services.id, sailings.serviceId), openFor(services, companyId, agent)))
      .leftJoin(cargo, and(eq(cargo.shipmentId, shipmentTable.id), eq(cargo.companyId, companyId), isNull(cargo.deletedAt), eq(cargo.status, "confirmed"), eq(cargo.agentCustomerId, shares.agentCustomerId)))
      .leftJoin(cargoServices, and(eq(cargoServices.id, cargo.serviceId), openFor(cargoServices, companyId, agent)))
      .where(and(which, or(sql`${services.id} IS NOT NULL`, sql`${cargoServices.id} IS NOT NULL`)))
      .orderBy(desc(shares.createdAt))
      .limit(AGENT_FILES_MAX);
    const ofBoxes = await db
      .select({ ...common, serviceId: services.id, jobNumber: masterJobTable.mczNumber, documentType: m.documentType, fileName: m.fileName, fileType: m.fileType, fileSize: m.fileSize, storageKey: m.storageKey })
      .from(shares)
      .innerJoin(m, and(eq(m.id, shares.documentId), eq(m.masterJobId, shares.masterJobId), eq(m.companyId, companyId), isNull(m.deletedAt), sql`${m.documentType} <> ''`, notInArray(m.documentType, [...PRIVATE_TYPES])))
      .innerJoin(masterJobTable, and(eq(masterJobTable.id, shares.masterJobId), eq(masterJobTable.companyId, companyId), isNull(masterJobTable.deletedAt)))
      .innerJoin(sailings, and(eq(sailings.masterJobId, masterJobTable.id), eq(sailings.companyId, companyId), isNull(sailings.deletedAt)))
      .innerJoin(services, and(eq(services.id, sailings.serviceId), openFor(services, companyId, agent)))
      .where(which)
      .orderBy(desc(shares.createdAt))
      .limit(AGENT_FILES_MAX);
    const shipments = ofShipments.map(({ boxService, cargoService, ...r }): ShownFile => ({ ...r, serviceId: (boxService ?? cargoService)!, ...(boxService ? {} : { sailingId: null, vessel: "", voyage: "" }) }));
    const byId = new Map([...shipments, ...ofBoxes].map((r) => [r.id, r]));
    return [...byId.values()].sort((x, y) => y.sharedAt.getTime() - x.sharedAt.getTime()).slice(0, AGENT_FILES_MAX);
  },

  /** Which of a shipment's or a Master Job's documents are switched on for this agent. */
  async sharedOf(of: { shipmentId: string } | { masterJobId: string }, agentCustomerId: string, companyId: string): Promise<string[]> {
    const place = "shipmentId" in of ? eq(shares.shipmentId, of.shipmentId) : eq(shares.masterJobId, of.masterJobId);
    return (await db.select({ id: shares.documentId }).from(shares).where(and(eq(shares.companyId, companyId), isNull(shares.deletedAt), eq(shares.agentCustomerId, agentCustomerId), place))).map((r) => r.id);
  },
};

/** The files that wait for us, for those who count them: the bell, and closing a service. */
export const waitingFiles = (companyId: string) => and(live(companyId), eq(t.status, "waiting"));
