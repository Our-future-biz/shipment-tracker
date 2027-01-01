import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { containerService } from "../services/container.service";
import type { ContainerLoadingPlan, ContainerStampKind, ContainerTallyInput, WarehouseContainerItem } from "../interfaces/records.interfaces";
import type { CustomsUnloadHow } from "../services/containerSeam";

// One container, many positions (houses): the stuffing plan of an export container, the
// stripping tally of an import container and the container's own stamps. Every action is logged
// on the container and on each position it touches.

interface ContainerResponse {
  container: WarehouseContainerItem;
}

interface ContainerActionResponse {
  container: WarehouseContainerItem;
  /** done · already_done (this request came before) · done_by_someone_else (another request was first; only with a clientRequestId) */
  outcome: "done" | "already_done" | "done_by_someone_else";
  /** Text for a toast; "" when nothing to say. */
  notice: string;
}

interface ContainerVoidResponse {
  container: WarehouseContainerItem;
  /** Set when shipments were already updated from what was voided (they are not changed back). */
  notice: string;
}

/** Floor mode (offline queue): when it was done on the phone (ISO) and the request's id (UUID). */
interface OfflineFields {
  recordedAt?: string;
  clientRequestId?: string;
}

// One container with its houses, totals against its capacity and its log.
export const warehouseContainerGet = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/containers/:id" },
  async ({ id }: { id: string }): Promise<ContainerResponse> => {
    return { container: await containerService.detail(id, getAuthData()!.companyID) };
  },
);

// The loading plan of the box, from the Co-Loading sailing its houses are booked on (Council Outlay 19, W7): read only, no money.
// Floor mode reads it too (lib/warehouseFloor).
export const warehouseContainerLoadingPlan = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/containers/:id/loading-plan" },
  async ({ id }: { id: string }): Promise<ContainerLoadingPlan> => {
    return containerService.loadingPlan(id, getAuthData()!.companyID);
  },
);

// Adds positions as houses. Export: inbound (příjem) positions in the warehouse, not on hold;
// import: outbound (výdej) positions not received yet. A position is in at most one container.
export const warehouseContainerAddPositions = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/positions" },
  async ({ id, movementIds }: { id: string; movementIds: string[] }): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await containerService.addPositions(id, companyID, userID, movementIds) };
  },
);

// Takes a house out (not once it is stuffed or tallied).
export const warehouseContainerRemovePosition = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/containers/:id/positions/:movementId" },
  async ({ id, movementId }: { id: string; movementId: string }): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await containerService.removePosition(id, companyID, userID, movementId) };
  },
);

// The order of the houses: every house's position, in the new order.
export const warehouseContainerReorder = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/positions-order" },
  async ({ id, movementIds }: { id: string; movementIds: string[] }): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await containerService.reorder(id, companyID, userID, movementIds) };
  },
);

interface ContainerStampRequest extends OfflineFields {
  id: string;
  /** gateIn · strippingStart (import) · close (export, with the seal) · gateOut (with the truck plate, optional) */
  kind: ContainerStampKind;
  seal?: string & MaxLen<50>;
  plate?: string & MaxLen<30>;
  /**
   * An export gate-out with something missing (the VGM not sent, a house with no export MRN or not
   * cleared - Owl Council 2, C5 / C13): a manager's reason lets the box go anyway, kept in its history.
   */
  overrideReason?: string & MaxLen<2000>; // bytes; the service counts the characters
  /**
   * What the page showed the manager when the reason was given: the issues it listed, or the last refusal's sentence.
   * An issue not among them is refused once more with the full list. Left out (an older page): not checked.
   */
  issuesSeen?: string[];
}

// Container stamps, in strict order. The export gate-out releases every stuffed house (storage
// stops; its shipment gets the released date and the plate); the close and the gate-out need a
// connection (never from the offline queue).
export const warehouseContainerStamp = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/stamp" },
  async ({ id, kind, seal, plate, recordedAt, clientRequestId, overrideReason, issuesSeen }: ContainerStampRequest): Promise<ContainerActionResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return containerService.stamp(id, companyID, userID, role, kind, { seal, plate, recordedAt, clientRequestId, overrideReason, issuesSeen, freshShipments: true });
  },
);

interface ContainerCustomsUnloadRequest {
  id: string;
  how: CustomsUnloadHow;
  /** The T1 the box came under; "" or left out when none. */
  t1Mrn?: string & MaxLen<40>;
  /** The seal as it arrived on the door ("none" when it came unsealed). */
  sealArrived: string & MaxLen<50>;
  /** Needed when the seal on the door is not the one on the papers: what customs said. */
  note?: string & MaxLen<2000>; // bytes; the service counts the characters
}

// The customs step before an import box is stripped (Owl Council 2, C7): how customs let us unload,
// the T1 and the seal as it arrived - who and when. The stripping starts only after it.
export const warehouseContainerCustomsUnload = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/customs-unload" },
  async ({ id, how, t1Mrn, sealArrived, note }: ContainerCustomsUnloadRequest): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await containerService.recordCustomsUnload(id, companyID, userID, { how, t1Mrn, sealArrived, note }) };
  },
);

// A manager clears a wrong customs step, with a reason, while the stripping has not started.
export const warehouseContainerCustomsUnloadVoid = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/customs-unload/void" },
  async ({ id, reason }: { id: string; reason: string & MaxLen<2000> }): Promise<ContainerResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return { container: await containerService.voidCustomsUnload(id, companyID, userID, role, reason) };
  },
);

interface ContainerVgmSentRequest {
  id: string;
  /** The box's tare from its door, kg; left out keeps the one recorded. */
  tareKg?: number | null;
  /** Dunnage, lashing and packing in the box, kg; left out keeps the one recorded. */
  dunnageKg?: number | null;
  /** When the VGM the page shows was sent ("" for none): another sent since is not overwritten (aborted). Left out (an older page): not checked. */
  expectedSentAt?: string;
}

// "VGM sent" for an export container (Owl Council 2, C13 / W7): the gross weight is worked out from
// the stuffed houses' re-weighs with the dunnage and the tare - never typed.
export const warehouseContainerVgmSent = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/vgm-sent" },
  async ({ id, tareKg, dunnageKg, expectedSentAt }: ContainerVgmSentRequest): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await containerService.sendVgm(id, companyID, userID, { tareKg, dunnageKg, expectedSentAt }) };
  },
);

// The seal recorded at the close, onto the container's Master Job line again (Owl Council 2, W9) -
// when it could not be sent at the close.
export const warehouseContainerSealBack = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/seal-back" },
  async ({ id }: { id: string }): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: (await containerService.sendSealBack(id, companyID, userID)).container };
  },
);

interface ContainerStuffedRequest extends OfflineFields {
  id: string;
  movementId: string;
  /** true: stuffed; false: back out (only until the close). */
  stuffed: boolean;
}

export const warehouseContainerSetStuffed = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/positions/:movementId/stuffed" },
  async ({ id, movementId, stuffed, recordedAt, clientRequestId }: ContainerStuffedRequest): Promise<ContainerActionResponse> => {
    const { companyID, userID } = getAuthData()!;
    return containerService.setStuffed(id, companyID, userID, movementId, !!stuffed, { recordedAt, clientRequestId });
  },
);

interface ContainerTallyRequest extends OfflineFields {
  id: string;
  movementId: string;
  tally: ContainerTallyInput;
}

interface ContainerTallyResponse extends ContainerActionResponse {
  /** The count differs from the expected pieces: the OS&D exception the client may offer (POST /warehouse-gate/:id/exceptions, source "tally"). */
  suggestException: { type: "Short" | "Over"; pieces: number } | null;
}

// Tallies one house at stripping. "received" ticks it off: the house is received (its free time
// starts) and its shipment gets the received date and the WCZ reference. Short / not arrived need
// a reason.
export const warehouseContainerTally = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/positions/:movementId/tally" },
  async ({ id, movementId, tally, recordedAt, clientRequestId }: ContainerTallyRequest): Promise<ContainerTallyResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return containerService.tally(id, companyID, userID, role, movementId, tally, { recordedAt, clientRequestId });
  },
);

// Manager: voids the tally of a house with a reason. A tick-off is undone (the shipment is not
// changed back; logged).
export const warehouseContainerVoidTally = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/positions/:movementId/void-tally" },
  async ({ id, movementId, reason }: { id: string; movementId: string; reason: string & MaxLen<2000> }): Promise<ContainerVoidResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return containerService.voidTally(id, companyID, userID, role, movementId, reason);
  },
);

// Manager: voids a container stamp with a reason, later steps first. Voiding the export gate-out
// brings the positions that left with it back into the warehouse.
export const warehouseContainerVoidStamp = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/:id/void-stamp" },
  async ({ id, kind, reason }: { id: string; kind: ContainerStampKind; reason: string & MaxLen<2000> }): Promise<ContainerVoidResponse> => {
    const { companyID, userID, role } = requireRole("superadmin", "admin", "manager");
    return containerService.voidStamp(id, companyID, userID, role, kind, reason);
  },
);
