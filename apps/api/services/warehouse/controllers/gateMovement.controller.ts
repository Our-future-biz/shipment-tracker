import { api, Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { readsJobAsService } from "../../../lib/warehouseFloor";
import { gateMovementService, type StampKind } from "../services/gateMovement.service";
import { gateFileService } from "../services/gateFile.service";
import { gateAdminService } from "../services/gateAdmin.service";
import { gateExceptionService } from "../services/gateException.service";
import { reweighService } from "../services/reweigh.service";
import type { GateCheckChange, GateLegChange } from "../services/gateLegChange";
import type { GateExceptionInput, GateFileItem, GateHandoverInput, GateMovementInput, GateMovementItem, GateReweighInput, GateSurveyInput } from "../interfaces/gate.interfaces";

interface GateMovementResponse {
  movement: GateMovementItem;
}

interface GateMovementListRequest {
  /** true: archived records only (newest archive first). */
  archived?: Query<boolean>;
  /** true: every record ever made. Without it: the records whose cargo has not left, and those changed in the last 30 days (Owl Council 2, T4). */
  all?: Query<boolean>;
}

// The Gate Log (reads only; the shipments' customs status comes in through gateMovementFollow).
export const gateMovementList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/gate" },
  async ({ archived, all }: GateMovementListRequest): Promise<{ movements: GateMovementItem[] }> => {
    return { movements: await gateMovementService.list(getAuthData()!.companyID, { archived: !!archived, all: !!all }) };
  },
);

interface GateMovementGetRequest {
  id: string;
}

// One record, live or archived (reads only).
export const gateMovementGet = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/gate/:id" },
  async ({ id }: GateMovementGetRequest): Promise<GateMovementResponse> => {
    return { movement: await gateMovementService.get(id, getAuthData()!.companyID) };
  },
);

interface GateMovementFollowRequest {
  /** One record ("Refresh" on the job); without it, a limited number of records not read lately. */
  id?: string;
  /** With `id`: read it now, even if it was read in the last half minute. */
  force?: boolean;
}

interface GateMovementFollowResponse {
  changed: number;
  /**
   * With `id` and `force`: whether Shipments answered for the record just now (true too when the record has
   * nothing to read - not linked, or released). The Gate Log's bulk WH release leaves out a record it could
   * not read (Test Council S3-Q6). Not sent otherwise.
   */
  read?: boolean;
}

// Linked records read their shipment's customs status and job number (and move their stock / bonded
// entry with it). Opening a record calls this with its `id` before reading it, without `force` (the
// 30 s max-age limits it), and the job's "Refresh" with `force` (mock test S21-117). The Gate Log list
// does not call it: its records follow on the 5-minute run (crons/customsFollow).
export const gateMovementFollow = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/follow" },
  async ({ id, force }: GateMovementFollowRequest): Promise<GateMovementFollowResponse> => {
    const { companyID, role } = getAuthData()!;
    if (id && force) return gateMovementService.followBeforeRelease(companyID, id);
    // A warehouse account's own read of the job is refused by Shipments (Test Council S4-15 / X-09):
    // its follow reads as the company's service identity, as the cron does.
    return { changed: await gateMovementService.followShipments(companyID, { id, force: !!force, asService: readsJobAsService(role) }) };
  },
);

interface GateFollowAllHeld {
  id: string;
  /** The position's WCZ reference, else the gate ref. */
  ref: string;
  jobNumber: string;
  customer: string;
  /** The lines that hold it, with their notes: "Customs: …", "B/L / release order: …". */
  lines: string[];
}

interface GateFollowAllResponse {
  /** Linked open records read from their shipments now. */
  read: number;
  /** Of those, how many changed. */
  changed: number;
  /** Records whose shipment did not answer: they are read again on the 5-minute run. */
  notRead: number;
  /** More records were due than one catch-up reads: run it again. */
  more: boolean;
  /** Outbound records the Customs or the B/L line still holds (at most 100 named). */
  held: GateFollowAllHeld[];
  /** How many are held in all. */
  heldCount: number;
}

// Manager: every linked open record reads its shipment now, and the records Customs or the B/L line still holds
// are listed (Test Council S3-Q4: the catch-up to run right after a deploy, instead of 25 records every 5 minutes).
export const gateMovementFollowAll = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/follow-all" },
  async (): Promise<GateFollowAllResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return gateMovementService.followAllNow(companyID);
  },
);

export const gateMovementCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate" },
  async (req: GateMovementInput): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { movement: await gateMovementService.create(companyID, userID, req, role) };
  },
);

interface GateMovementWalkInRequest {
  /** In: the truck brings cargo. Out: it comes to collect cargo. */
  direction: "In" | "Out";
  /** The plate scanned or typed at the gate. */
  plate?: string & MaxLen<64>;
  note?: string & MaxLen<8000>; // bytes; the service counts the characters
}

// A truck at the fence with no pre-advice (walk-in): an unlinked record, gate-in now. The office and
// the warehouse phone both record walk-ins here (owner decision D3); the full create stays closed to
// a warehouse account.
export const gateMovementWalkIn = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/walk-in" },
  async (req: GateMovementWalkInRequest): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { movement: await gateMovementService.createWalkIn(companyID, userID, req, role) };
  },
);

interface GateMovementUpdateRequest extends GateMovementInput {
  id: string;
  /** Required (managers only) to change the link or direction of a position linked to a shipment. */
  linkChangeReason?: string & MaxLen<2000>; // bytes; the service counts the characters
  /** Required (managers only) to move earlier the "Received in warehouse" day a receipt set (R28). */
  receivedDateReason?: string & MaxLen<2000>; // bytes; the service counts the characters
  /** Required (managers only) to change the customs procedure or a recorded MRN of a position linked to a shipment (Owl Council 2, C1). */
  customsChangeReason?: string & MaxLen<2000>; // bytes; the service counts the characters
  /**
   * One transport leg's changed fields only, merged into the legs as stored (the gate job's field
   * saves send this instead of the whole `transportLegs`, so a quick second save never undoes the first).
   */
  legChange?: GateLegChange;
  /** One gate checklist icon only, merged into the stored checklist (instead of the whole `checklist`). */
  checkChange?: GateCheckChange;
}

export const gateMovementUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/gate/:id" },
  async ({ id, linkChangeReason, receivedDateReason, customsChangeReason, legChange, checkChange, ...data }: GateMovementUpdateRequest): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    let movement: GateMovementItem | null = null;
    if (legChange) movement = await gateMovementService.updateLeg(id, companyID, userID, legChange, role);
    if (checkChange) movement = await gateMovementService.setCheck(id, companyID, userID, checkChange);
    if (!movement || Object.keys(data).length) movement = await gateMovementService.update(id, companyID, userID, data, role, linkChangeReason, receivedDateReason, customsChangeReason);
    return { movement };
  },
);

// Any user may delete a record without gate stamps (it is archived, logged). A stamped
// record is archived by a manager with a reason (gateMovementArchive).
export const gateMovementDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/gate/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    const { companyID, userID, role } = getAuthData()!;
    await gateMovementService.remove(id, companyID, userID, role);
    return { ok: true };
  },
);

interface GateStampRequest {
  id: string;
  kind: StampKind;
  /**
   * Floor mode (offline queue): when the stamp was made on the phone (ISO with a time zone).
   * Accepted up to 2 minutes ahead and 12 hours back, never before the step it follows; never
   * for the WH release (it needs a connection). The stamp and its log carry this time.
   */
  recordedAt?: string;
  /** Floor mode: id of this request (UUID). A stamp already there is then an answer, not an error. */
  clientRequestId?: string;
  /**
   * A manager's reason (at least 3 characters) to WH-release a job on prepayment that is not paid: the release is
   * refused without it (services/releasePayment), and recorded with it on the record's history.
   * At most 500 characters (the service says so): MaxLen counts bytes, and a Czech letter takes two.
   */
  paymentOverrideReason?: string & MaxLen<2000>;
  /**
   * A manager's reason (at least 3, at most 500 characters) to WH-release a linked record whose shipment could not be
   * read just before it: refused without it, and recorded with the release on the record's history. Not used when it was read.
   */
  shipmentUnreadReason?: string & MaxLen<2000>;
  /** The WH receipt of inbound cargo (expReceipt): the colli counted, the condition and the location (Owl Council 2, W5). */
  receipt?: { pieces?: number | null; condition?: string; location?: string };
  /** Who takes the cargo at the WH release (Owl Council 2, C12): asked of every WH release. */
  handover?: GateHandoverInput;
}

interface GateStampResponse {
  movement: GateMovementItem;
  /**
   * stamped · already_stamped (this request came before) · stamped_by_someone_else (the step was
   * stamped by another request first; only with a clientRequestId — without one that is a 400).
   */
  outcome: "stamped" | "already_stamped" | "stamped_by_someone_else";
  /** Text for a toast, e.g. "Gate-in was already stamped 10:05 by Jana"; "" when nothing to say. */
  notice: string;
}

export const gateMovementStamp = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/stamp" },
  async ({ id, kind, recordedAt, clientRequestId, paymentOverrideReason, shipmentUnreadReason, receipt, handover }: GateStampRequest): Promise<GateStampResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    // Every WH release reads its shipment first (customs, the B/L, a cancelled job), and says who took the cargo (C12): the driver, the plate, the ID's last digits, the signature.
    return gateMovementService.stampWithOutcome(id, companyID, userID, kind, role, { recordedAt, clientRequestId, paymentOverrideReason, shipmentUnreadReason, receipt, handover, requireHandover: kind === "impRelease", freshShipment: kind === "impRelease" });
  },
);

// Manager: archives a record (stamped or not) with a reason; it can be restored.
export const gateMovementArchive = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/archive" },
  async ({ id, reason }: { id: string; reason: string }): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return { movement: await gateAdminService.archive(id, companyID, userID, role, reason) };
  },
);

// Manager: brings an archived record back (and its position, when it was removed with it).
export const gateMovementRestore = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/restore" },
  async ({ id, reason }: { id: string; reason: string }): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return { movement: await gateAdminService.restore(id, companyID, userID, role, reason) };
  },
);

// Manager: sets the time the truck really left on a WH release stamped later (Owl Council 2, W11) -
// earlier than the stamp, at most 24 hours, with a reason; logged with what it was.
export const gateMovementReleaseTime = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/release-time" },
  async ({ id, releasedAt, reason }: { id: string; releasedAt: string; reason: string & MaxLen<2000> }): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return { movement: await gateAdminService.setReleaseTime(id, companyID, userID, role, releasedAt, reason) };
  },
);

interface GateVoidStampResponse {
  movement: GateMovementItem;
  /**
   * What the void does to the day the stamp wrote to the shipment: taken back by the gate (a company that works in
   * Warehouse, Test Council S3-04), or not changed back - to correct in Shipments; "" when it wrote none.
   */
  notice: string;
}

// Manager: voids a wrong stamp with a reason (logged). The day the stamp wrote to the shipment is taken
// back by the gate.
export const gateMovementVoidStamp = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/void-stamp" },
  async ({ id, kind, reason }: { id: string; kind: StampKind; reason: string }): Promise<GateVoidStampResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return gateAdminService.voidStamp(id, companyID, userID, role, kind, reason);
  },
);

// "Retry now" for a shipment update the record still owes; any user, logged.
export const gateMovementShipmentUpdateRetry = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/shipment-update/retry" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateAdminService.retryShipmentUpdate(id, companyID, userID) };
  },
);

// "Shipment may need correcting" once it was corrected in Shipments by hand; any user, logged.
export const gateMovementCorrectionDismiss = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/correction/dismiss" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateAdminService.dismissCorrection(id, companyID, userID) };
  },
);

interface FloorWriteLostRequest {
  id: string;
  /** What the phone discarded, in words ("Gate-in", "Survey (receipt)"). */
  label: string;
  /** When it was recorded on the phone (ISO). */
  recordedAt: string;
  /** Why it was not sent (too old, the last error). */
  reason?: string;
}

// Floor mode tells the server it discarded a queued write instead of sending it; logged on the record.
export const gateMovementFloorWriteLost = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/floor-lost" },
  async ({ id, label, recordedAt, reason }: FloorWriteLostRequest): Promise<void> => {
    const { companyID, userID } = getAuthData()!;
    await gateAdminService.reportFloorWriteLost(id, companyID, userID, { label, recordedAt, reason });
  },
);

// A failed shipment update that was set in Shipments by hand is dismissed; any user, logged.
export const gateMovementShipmentUpdateDismiss = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/shipment-update/dismiss" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateAdminService.dismissShipmentUpdate(id, companyID, userID) };
  },
);

export const gateMovementRefuse = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/refuse" },
  async ({ id, reason }: { id: string; reason: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateMovementService.refuse(id, companyID, userID, reason) };
  },
);

// Asks ops to clear the release gates; logged on the movement, changes no gate itself.
export const gateMovementRequestRelease = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/request-release" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateMovementService.requestRelease(id, companyID, userID) };
  },
);

// Asks customs / ops for the MRN; logged on the movement.
export const gateMovementRequestMrn = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/request-mrn" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateMovementService.requestMrn(id, companyID, userID) };
  },
);

interface GateReleaseGateRequest {
  id: string;
  gate: string;
  ok: boolean;
  /**
   * How "Storage settled" or "Charges" is settled when it is ticked OK (Owl Council 2, F6): invoiced
   * (anybody, with the invoice or selling line), or waived (a manager, with a reason and the amount).
   * Test Council S4-06 / S4-Q2: "Storage settled" also takes how "nothing_due" while no chargeable day
   * shows, and "invoiced" may name a selling line of the job by its id (`sellingId`) instead of a text.
   */
  settle?: { how?: "invoiced" | "waived" | "nothing_due"; reference?: string & MaxLen<400>; reason?: string & MaxLen<2000>; amountCzk?: number; sellingId?: string & MaxLen<64> };
}

// Ticks one release-gate line OK (or back to Pending); any user, logged on the movement.
export const gateMovementReleaseGate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/release-gate" },
  async ({ id, gate, ok, settle }: GateReleaseGateRequest): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { movement: await gateMovementService.setReleaseGate(id, companyID, userID, gate, ok, settle, role) };
  },
);

// Overriding the release box is a supervisor permission, not a button everyone has.
export const gateMovementOverride = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/override" },
  async ({ id, reason }: { id: string; reason: string }): Promise<GateMovementResponse> => {
    const { companyID, userID } = requireRole("superadmin", "admin", "manager");
    return { movement: await gateMovementService.override(id, companyID, userID, reason) };
  },
);

// Takes back an override still waiting for its second person (Owl Council 2, C12): who asked, or a manager.
export const gateMovementOverrideWithdraw = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/override/withdraw" },
  async ({ id }: { id: string }): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { movement: await gateMovementService.withdrawOverride(id, companyID, userID, role) };
  },
);

// Logs a label print (or reprint) with the number of labels on the movement.
export const gateMovementLabelPrinted = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/label-printed" },
  async ({ id, copies }: { id: string; copies: number }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateMovementService.labelPrinted(id, companyID, userID, copies) };
  },
);

interface GatePinVerifyResponse {
  result: "match" | "no_match" | "locked" | "no_pin";
  tries: number;
}

export const gateMovementVerifyPin = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/verify-pin" },
  async ({ id, pin }: { id: string; pin: string }): Promise<GatePinVerifyResponse> => {
    const { companyID, userID } = getAuthData()!;
    return gateMovementService.verifyPin(id, companyID, userID, pin);
  },
);

interface GateSurveySaveRequest {
  id: string;
  survey: GateSurveyInput;
  /** Floor mode (offline queue): when it was saved on the phone (ISO); within the last 12 hours. */
  recordedAt?: string;
  /** Floor mode: id of this request (UUID); the same id sent again changes nothing. */
  clientRequestId?: string;
  /** A manager's reason to save over a pass of cargo that has left (Owl Council 2, C6). */
  evidenceReason?: string & MaxLen<2000>; // bytes; the service counts the characters
}

interface GateSurveySaveResponse {
  movement: GateMovementItem;
  /** saved · already_saved (this request came before) · newer_exists (a later survey of that container and pass is kept) */
  outcome: "saved" | "already_saved" | "newer_exists";
  notice: string;
}

export const gateMovementSaveSurvey = api(
  { expose: true, auth: true, method: "PUT", path: "/warehouse/gate/:id/survey" },
  async ({ id, survey, recordedAt, clientRequestId, evidenceReason }: GateSurveySaveRequest): Promise<GateSurveySaveResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return gateMovementService.saveSurveyWithOutcome(id, companyID, userID, survey, { recordedAt, clientRequestId, role, evidenceReason });
  },
);

export const gateFileList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/gate/:id/files" },
  async ({ id }: { id: string }): Promise<{ files: GateFileItem[] }> => {
    return { files: await gateFileService.list(id, getAuthData()!.companyID) };
  },
);

interface GateFileUploadRequest {
  id: string;
  fileName: string;
  fileType: string;
  contentBase64: string;
  container?: string;
  tag?: string;
  /** Floor mode: id of this upload (UUID); the same id sent again returns the file already stored. */
  clientRequestId?: string;
}

export const gateFileUpload = api(
  // base64 inflates bytes ~33%, so this fits a 25 MB file.
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/files", bodyLimit: 36 * 1024 * 1024 },
  async ({ id, ...input }: GateFileUploadRequest): Promise<{ file: GateFileItem }> => {
    const { companyID, userID } = getAuthData()!;
    return { file: await gateFileService.upload(id, companyID, userID, input) };
  },
);

interface GateFileContentResponse {
  fileName: string;
  fileType: string;
  contentBase64: string;
}

export const gateFileContent = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/gate/:id/files/:fileId/content" },
  async ({ id, fileId }: { id: string; fileId: string }): Promise<GateFileContentResponse> => {
    return gateFileService.content(id, fileId, getAuthData()!.companyID);
  },
);

export const gateFileDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/gate/:id/files/:fileId" },
  async ({ id, fileId, reason }: { id: string; fileId: string; /** A manager's reason, needed once the cargo has left (Owl Council 2, C6). */ reason?: Query<string> }): Promise<{ ok: boolean }> => {
    const { companyID, userID, role } = getAuthData()!;
    await gateFileService.remove(id, fileId, companyID, userID, role, (reason ?? "").slice(0, 500));
    return { ok: true };
  },
);

// "Use remeasured figures for the warehouse": the gate figures (pieces, kg, cbm) become the
// totals of the position's remeasured lines. Only the warehouse's figures — the shipment's cargo
// is never changed. Refused when the lines changed since `sectionVersion`, or after the release.
export const gateMovementUseRemeasured = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/use-remeasured" },
  async ({ id, sectionVersion }: { id: string; sectionVersion: number }): Promise<GateMovementResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { movement: await gateMovementService.useRemeasured(id, companyID, userID, sectionVersion) };
  },
);

// Records a damage / short / over exception on the movement (from a survey or by hand). While it
// is open the cargo is ON HOLD: the "No open exceptions" release-gate line is Blocked.
interface GateExceptionCreateResponse {
  movement: GateMovementItem;
  /** recorded · already_recorded (the same clientRequestId came before; nothing was added) */
  outcome: "recorded" | "already_recorded";
  notice: string;
}

export const gateExceptionCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/exceptions" },
  async ({ id, exception }: { id: string; exception: GateExceptionInput }): Promise<GateExceptionCreateResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return gateExceptionService.createWithOutcome(id, companyID, userID, exception, role);
  },
);

// Resolves an open exception with a note (the record's Shipment Owner or a manager, logged). The last one resolved clears the hold.
export const gateExceptionResolve = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/exceptions/:exceptionId/resolve" },
  async ({ id, exceptionId, note }: { id: string; exceptionId: string; note: string }): Promise<GateMovementResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { movement: await gateExceptionService.resolve(id, exceptionId, companyID, userID, note, role) };
  },
);

interface GateReweighResponse {
  movement: GateMovementItem;
  /** recorded · already_recorded (the same clientRequestId came before; nothing was added) */
  outcome: "recorded" | "already_recorded";
  /** Text for a toast (recorded offline, a newer weighing counts, a variance); "" when nothing to say. */
  notice: string;
}

// Re-weighs the cargo (LCL cargo is re-weighed before its receipt / tally tick; any user, logged).
// A correction is a new weighing: the history stays and the latest counts. Compared with the
// declared gross weight (more than 5 % off is a variance); turns the checklist's VGM icon green.
export const gateMovementReweigh = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/gate/:id/reweigh" },
  async ({ id, reweigh }: { id: string; reweigh: GateReweighInput }): Promise<GateReweighResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return reweighService.record(id, companyID, userID, reweigh, { asService: readsJobAsService(role) });
  },
);
