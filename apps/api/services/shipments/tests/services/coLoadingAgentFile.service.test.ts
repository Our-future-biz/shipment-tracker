import { beforeEach, describe, expect, it, vi } from "vitest";

// The papers between us and a handling agent (Council Outlay 18, step 10): who sends, who answers, where an accepted one goes, and what the agent sees of ours.
const m = vi.hoisted(() => {
  const bucket = () => ({ upload: vi.fn(), remove: vi.fn(), download: vi.fn(), list: vi.fn() });
  const answered = vi.fn();
  return {
    repo: { get: vi.fn(), settle: vi.fn(), add: vi.fn(), sentSince: vi.fn(), openable: vi.fn(), keptKeys: vi.fn(), list: vi.fn(), acceptedBefore: vi.fn(), acceptedOf: vi.fn(), placeOfShipment: vi.fn(), placeOfMasterJob: vi.fn(), share: vi.fn(), unshare: vi.fn(), shown: vi.fn(), sharedOf: vi.fn() },
    sailings: { get: vi.fn(), shipmentsToLink: vi.fn() },
    masterJobs: { getByIdForCompany: vi.fn() },
    mjDocs: { bySourceRefs: vi.fn(), setAside: vi.fn(), getForMasterJob: vi.fn() },
    docs: { bySourceRefs: vi.fn(), getForShipment: vi.fn() },
    portal: { bookingAgent: vi.fn(), agentOf: vi.fn(), servicesOf: vi.fn(), found: vi.fn() },
    limit: vi.fn(),
    record: { add: vi.fn(), answered, answer: async (settle: (tx: string) => Promise<void>, ...of: unknown[]) => { await settle("tx"); await answered("tx", ...of); } },
    addTogether: vi.fn(),
    setAside: vi.fn(),
    addWith: vi.fn(),
    agentFiles: bucket(),
    attachments: bucket(),
    masterJobFiles: bucket(),
  };
});
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test" }));
vi.mock("~encore/clients", () => ({ customers: { _internalCustomerRefs: async () => ({ customers: [{ id: "agent", companyName: "Shanghai Agent" }] }) } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana" }));
vi.mock("../../repositories/coLoadingAgentFile.repository", () => ({ AGENT_FILES_MAX: 300, coLoadingAgentFileRepository: m.repo }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: m.sailings }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: m.masterJobs }));
vi.mock("../../repositories/masterJobDocument.repository", () => ({ masterJobDocumentRepository: m.mjDocs }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: m.docs }));
vi.mock("../../storage/agentFileBucket", () => ({ agentFileBucket: m.agentFiles }));
vi.mock("../../storage/attachmentBucket", () => ({ attachmentBucket: m.attachments }));
vi.mock("../../storage/masterJobDocumentBucket", () => ({ masterJobDocumentBucket: m.masterJobFiles }));
vi.mock("../../services/attachment.service", () => ({ REPLACED_PREFIX: "REPLACED – ", attachmentService: { addTogether: m.addTogether, setAside: m.setAside } }));
vi.mock("../../services/masterJobDocument.service", () => ({ masterJobDocumentService: { addWith: m.addWith } }));
vi.mock("../../services/documentTurn", () => ({ documentTurn: (_s: string, _c: string, _u: string, work: (tx: object, note: string) => unknown) => work({}, "note") }));
vi.mock("../../services/coLoadingAgent.service", () => ({ coLoadingAgentService: m.portal }));
vi.mock("../../services/coLoadingAgentLimit", () => ({ dayStart: () => new Date(0), requireUnderDaily: m.limit, withDailyLimit: (_of: object, _by: object, run: () => unknown) => run() }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: m.record }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: { get: async () => ({ id: "lane", handlingAgentId: "agent" }) } }));

import { agentFileContentUrl } from "../../lib/contentToken";
import { coLoadingAgentFileService as service } from "../../services/coLoadingAgentFile.service";

const ID = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const JOB = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const DOC = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c03";
const AT = "2027-01-04T10:00:00.000Z";
const clerk = { userID: "u1", companyID: "c1", role: "user" };
const wang = { userID: "a1", companyID: "c1", role: "agent" };
const row = (more: object = {}) => ({ id: ID, companyId: "c1", serviceId: "lane", agentCustomerId: "agent", sailingId: "s1", shipmentId: JOB, kind: "packing", note: "", fileName: "pl.pdf", fileType: "application/pdf", fileSize: 5, storageKey: "agent/k", status: "waiting", createdAt: new Date(AT), updatedAt: new Date(AT), ...more });
const pdf = { kind: "packing", note: "", fileName: "pl.pdf", contentBase64: Buffer.from("%PDF-1.7").toString("base64") };
const ofJob = { shipmentId: JOB, sailingId: null };
const tokenOf = (url: string) => new URL(url, "http://x").searchParams.get("t");

beforeEach(() => {
  vi.resetAllMocks();
  for (const b of [m.agentFiles, m.attachments, m.masterJobFiles]) {
    b.remove.mockResolvedValue(undefined);
    b.download.mockResolvedValue(Buffer.from("%PDF-1.7"));
  }
  m.repo.get.mockResolvedValue(row());
  m.repo.openable.mockResolvedValue(row());
  m.repo.settle.mockResolvedValue(true);
  m.repo.add.mockResolvedValue("new");
  m.repo.acceptedBefore.mockResolvedValue(new Map());
  m.repo.acceptedOf.mockResolvedValue(0);
  m.repo.placeOfShipment.mockResolvedValue({ serviceId: "lane", agentCustomerId: "agent", sailingId: "s1" });
  m.repo.share.mockResolvedValue(true);
  m.repo.unshare.mockResolvedValue(true);
  m.portal.bookingAgent.mockResolvedValue("agent");
  m.portal.found.mockResolvedValue({ row: { id: "s1", vessel: "ANNA", voyage: "1" }, service: { id: "lane" } });
  m.sailings.shipmentsToLink.mockResolvedValue([{ id: JOB, jobNumber: "CZ1", status: "Booked" }]);
  m.sailings.get.mockResolvedValue({ id: "s1", masterJobId: "mj" });
  m.masterJobs.getByIdForCompany.mockResolvedValue({ id: "mj" });
  m.addTogether.mockImplementation(async (...a: unknown[]) => (a[4] as (store: () => Promise<void>) => Promise<void>)(async () => undefined));
  m.addWith.mockImplementation(async (...a: unknown[]) => (a[3] as (tx: object) => Promise<void>)({}));
  m.docs.getForShipment.mockResolvedValue({ id: DOC, documentType: "Invoice", fileName: "ci.pdf" });
});

describe("the agent sends a file", () => {
  it("of its own shipment, kept apart from our documents and told to us", async () => {
    expect(await service.send(ofJob, pdf, wang)).toEqual({ id: "new" });
    expect(m.repo.add.mock.calls[0]![0]).toMatchObject({ serviceId: "lane", agentCustomerId: "agent", sailingId: "s1", shipmentId: JOB, fileType: "application/pdf", fileSize: 8 });
    expect(m.agentFiles.upload).toHaveBeenCalledTimes(1);
    expect(m.attachments.upload).not.toHaveBeenCalled();
    expect(m.record.add).toHaveBeenCalledWith("agent", expect.objectContaining({ did: "file", text: "Sent us Packing list pl.pdf for CZ1" }), wang);
  });

  it("not of a shipment that is another's, is in no portal, or is cancelled - and nothing is stored", async () => {
    m.repo.placeOfShipment.mockResolvedValueOnce({ serviceId: "lane", agentCustomerId: "another", sailingId: "s1" });
    await expect(service.send(ofJob, pdf, wang)).rejects.toMatchObject({ code: "not_found" });
    m.repo.placeOfShipment.mockResolvedValueOnce(null);
    await expect(service.send(ofJob, pdf, wang)).rejects.toMatchObject({ code: "not_found" });
    m.sailings.shipmentsToLink.mockResolvedValueOnce([{ id: JOB, jobNumber: "CZ1", status: "Cancelled Shipment" }]);
    await expect(service.send(ofJob, pdf, wang)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.send({ shipmentId: null, sailingId: null }, pdf, wang)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.send({ shipmentId: null, sailingId: "s1" }, pdf, wang)).rejects.toMatchObject({ code: "invalid_argument" });
    for (const bad of [{ contentBase64: "" }, { fileName: "pl.html" }, { note: "x".repeat(301) }, { contentBase64: Buffer.alloc(15 * 1024 * 1024 + 1).toString("base64") }]) await expect(service.send(ofJob, { ...pdf, ...bad }, wang)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(m.agentFiles.upload).not.toHaveBeenCalled();
  });

  it("not over the daily limit: found out before the file is stored, and again as it is kept", async () => {
    m.repo.sentSince.mockResolvedValue(100);
    m.limit.mockImplementationOnce(() => { throw new Error("limit"); });
    await expect(service.send(ofJob, pdf, wang)).rejects.toThrow("limit");
    expect(m.limit).toHaveBeenCalledWith(100);
    expect(m.agentFiles.upload).not.toHaveBeenCalled();
    await service.send(ofJob, pdf, wang);
    expect(m.repo.add.mock.calls[0]!.at(-1)).toBe(m.limit);
  });

  it("leaves no bytes behind when it was not kept, or waits there already", async () => {
    m.repo.add.mockRejectedValueOnce(new Error("limit"));
    await expect(service.send(ofJob, pdf, wang)).rejects.toThrow("limit");
    m.repo.add.mockResolvedValueOnce(null);
    expect(await service.send(ofJob, pdf, wang)).toEqual({ id: null });
    expect(m.agentFiles.remove).toHaveBeenCalledTimes(2);
    expect(m.record.add).not.toHaveBeenCalled();
  });

  it("takes back its own while it waits; the bytes go", async () => {
    await service.withdraw(ID, AT, wang);
    expect(m.agentFiles.remove).toHaveBeenCalledWith("agent/k");
    m.agentFiles.remove.mockClear();
    m.repo.settle.mockResolvedValueOnce(false);
    await expect(service.withdraw(ID, AT, wang)).rejects.toMatchObject({ code: "failed_precondition" });
    m.portal.bookingAgent.mockResolvedValueOnce("another");
    await expect(service.withdraw(ID, AT, wang)).rejects.toMatchObject({ code: "not_found" });
    expect(m.agentFiles.remove).not.toHaveBeenCalled();
  });
});

describe("our answer", () => {
  it("files a shipment's paper among its documents, once, by nobody of ours", async () => {
    await service.accept(ID, AT, {}, clerk);
    expect(m.addTogether.mock.calls[0]!.slice(0, 4)).toEqual([JOB, "c1", expect.objectContaining({ documentType: "Packing list", sourceRef: `agent:${ID}`, fileName: "pl.pdf" }), null]);
    m.repo.settle.mockResolvedValueOnce(false);
    await expect(service.accept(ID, AT, {}, clerk)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.accept(ID, "2027-01-04T09:00:00.000Z", {}, clerk)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.accept(ID, AT, { documentType: "Nonsense" }, clerk)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("files a box's paper on its Master Job, and asks for one first", async () => {
    m.repo.get.mockResolvedValue(row({ shipmentId: null, kind: "stuffing", fileName: "1.jpg" }));
    await service.accept(ID, AT, {}, clerk);
    expect(m.addWith).toHaveBeenCalledWith("mj", "c1", expect.objectContaining({ documentType: "Other", fileName: "Stuffing photo - 1.jpg" }), expect.any(Function));
    m.sailings.get.mockResolvedValueOnce({ id: "s1", masterJobId: null });
    await expect(service.accept(ID, AT, {}, clerk)).rejects.toThrow("no Master Job yet");
    expect(m.addTogether).not.toHaveBeenCalled();
  });

  it("asks whether a newer paper replaces the earlier one, and marks that one", async () => {
    m.repo.acceptedBefore.mockResolvedValue(new Map([[ID, [{ id: "f3" }, { id: "f2" }]]]));
    m.docs.bySourceRefs.mockResolvedValue([{ shipmentId: JOB, sourceRef: "agent:f3", fileName: "REPLACED – c.pdf" }, { shipmentId: JOB, sourceRef: "agent:f2", fileName: "b.pdf" }]);
    await expect(service.accept(ID, AT, {}, clerk)).rejects.toThrow("b.pdf was accepted before");
    expect(m.repo.settle).not.toHaveBeenCalled();
    await service.accept(ID, AT, { how: "add" }, clerk);
    expect(m.setAside).not.toHaveBeenCalled();
    await service.accept(ID, AT, { how: "replace" }, clerk);
    expect(m.setAside).toHaveBeenCalledWith({}, "note", JOB, "c1", "agent:f2", expect.objectContaining({ fileName: "pl.pdf", documentType: "Packing list" }), "user");
  });

  it("leaves one customs approved to a manager", async () => {
    m.repo.acceptedBefore.mockResolvedValue(new Map([[ID, [{ id: "f2" }]]]));
    m.docs.bySourceRefs.mockResolvedValue([{ shipmentId: JOB, sourceRef: "agent:f2", fileName: "b.pdf", customsStatus: "approved" }]);
    m.repo.list.mockResolvedValue([{ ...row(), jobNumber: "CZ1", shipper: "", vessel: "", voyage: "", masterJobId: null, mczNumber: "" }]);
    m.repo.shown.mockResolvedValue([]);
    expect((await service.ofService("lane", "c1")).waiting).toMatchObject([{ earlier: "b.pdf", earlierApproved: true }]);
    // One read for all of the list, however long.
    expect(m.repo.acceptedBefore).toHaveBeenCalledTimes(1);
    await expect(service.accept(ID, AT, { how: "replace" }, clerk)).rejects.toMatchObject({ code: "permission_denied" });
    expect(m.addTogether).not.toHaveBeenCalled();
    await service.accept(ID, AT, { how: "add" }, clerk);
    await service.accept(ID, AT, { how: "replace" }, { ...clerk, role: "manager" });
    expect(m.setAside).toHaveBeenCalledTimes(1);
  });

  it("refuses with a reason the agent reads", async () => {
    await expect(service.refuse(ID, AT, " ", clerk)).rejects.toMatchObject({ code: "invalid_argument" });
    await service.refuse(ID, AT, "Unreadable", clerk);
    expect(m.record.answered).toHaveBeenCalledWith("tx", expect.objectContaining({ agentText: "Your file was refused: Packing list pl.pdf. Unreadable", atOnce: true }), clerk, { id: "u1", name: "Jana" });
    // What we refused is kept.
    expect(m.agentFiles.remove).not.toHaveBeenCalled();
  });
});

describe("our documents shown to the agent", () => {
  it("are switched on for the shipment's own agent, and off again without a word to it", async () => {
    await service.show({ shipmentId: JOB }, DOC, true, clerk);
    expect(m.repo.share).toHaveBeenCalledWith({ agentCustomerId: "agent", shipmentId: JOB, masterJobId: null, documentId: DOC }, "c1", expect.anything());
    await service.show({ shipmentId: JOB }, DOC, false, clerk);
    expect(m.record.add.mock.calls.map(([, a]) => a.agentText)).toEqual(["A file for you: Commercial Invoice ci.pdf", ""]);
  });

  it("are none of what we pay, none of another shipment's, and none where no agent's portal looks", async () => {
    m.docs.getForShipment.mockResolvedValueOnce({ id: DOC, documentType: "Seafreight Charges", fileName: "c.pdf" });
    await expect(service.show({ shipmentId: JOB }, DOC, true, clerk)).rejects.toMatchObject({ code: "failed_precondition" });
    m.docs.getForShipment.mockResolvedValueOnce(null);
    await expect(service.show({ shipmentId: JOB }, DOC, true, clerk)).rejects.toMatchObject({ code: "not_found" });
    m.repo.placeOfShipment.mockResolvedValue(null);
    await expect(service.show({ shipmentId: JOB }, DOC, true, clerk)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(m.repo.share).not.toHaveBeenCalled();
    expect(await service.visibility({ shipmentId: JOB }, "c1")).toEqual({ agent: null, documentIds: [] });
    // Off is possible even then.
    await service.show({ shipmentId: JOB }, DOC, false, clerk);
    expect(m.repo.unshare).toHaveBeenCalledWith(DOC, "c1");
  });
});

describe("the link to a file", () => {
  it("opens that file alone, as its list gave it", async () => {
    const sent = tokenOf(agentFileContentUrl("sent", ID, "c1"));
    expect(await service.content("sent", ID, sent)).toMatchObject({ fileName: "pl.pdf" });
    for (const [kind, id, token] of [["sent", DOC, sent], ["shown", ID, sent], ["sent", ID, null], ["sent", ID, "x.y"], ["sent", "x", sent]] as const) expect(await service.content(kind, id, token)).toBeNull();
    // Withdrawn, or answered and of a service that is another agent's now (the repository says which).
    m.repo.openable.mockResolvedValueOnce(null);
    expect(await service.content("sent", ID, sent)).toBeNull();
  });

  it("stops at once when a document of ours is switched off", async () => {
    const token = tokenOf(agentFileContentUrl("shown", ID, "c1"));
    m.repo.shown.mockResolvedValueOnce([{ shipmentId: JOB, storageKey: "k", fileName: "ci.pdf", fileType: "application/pdf" }]);
    expect(await service.content("shown", ID, token)).toMatchObject({ fileName: "ci.pdf" });
    expect(m.attachments.download).toHaveBeenCalledWith("k");
    m.repo.shown.mockResolvedValueOnce([]);
    expect(await service.content("shown", ID, token)).toBeNull();
  });
});

describe("the job that clears storage", () => {
  it("removes what no record keeps, of the days gone by, and nothing of today or yesterday", async () => {
    const stored: Record<string, string[]> = { "2027-01-08/": ["2027-01-08/agent/kept", "2027-01-08/agent/stray"], "2027-01-03/": ["2027-01-03/agent/old"] };
    m.agentFiles.list.mockImplementation(async function* ({ prefix }: { prefix: string }) {
      for (const name of stored[prefix] ?? []) yield { name };
    });
    m.repo.keptKeys.mockImplementation(async (keys: string[]) => new Set(keys.filter((k) => k.endsWith("kept"))));
    expect(await service.sweep("2027-01-10")).toEqual({ removed: 2 });
    expect(m.agentFiles.remove.mock.calls.map(([k]) => k)).toEqual(["2027-01-08/agent/stray", "2027-01-03/agent/old"]);
    expect(m.agentFiles.list.mock.calls.map(([o]) => o.prefix)).toEqual(["2027-01-08/", "2027-01-07/", "2027-01-06/", "2027-01-05/", "2027-01-04/", "2027-01-03/"]);
  });
});
