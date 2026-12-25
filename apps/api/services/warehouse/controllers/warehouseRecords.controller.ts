import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { warehouseRecordsService as svc } from "../services/warehouseRecords.service";
import type {
  WarehouseClaimInput,
  WarehouseClaimItem,
  WarehouseContainerInput,
  WarehouseContainerItem,
  WarehouseDockSlotInput,
  WarehouseDockSlotItem,
  WarehouseEquipmentInput,
  WarehouseEquipmentItem,
  WarehouseReportSummary,
  WarehouseSavedReportInput,
  WarehouseSavedReportItem,
  WarehouseStaffInput,
  WarehouseStaffItem,
  MasterJobBoxItem,
} from "../interfaces/records.interfaces";

// Records of the warehouse module (Containers, Dock & Yard, Reports tabs): list, create,
// update and delete per record type, always scoped to the caller's company.

const company = () => getAuthData()!.companyID;

// ---- warehouse-containers ----

interface ContainerListResponse {
  containers: WarehouseContainerItem[];
}
interface ContainerResponse {
  container: WarehouseContainerItem;
}
interface ContainerUpdateRequest extends WarehouseContainerInput {
  id: string;
}
interface ContainerUpdateResponse extends ContainerResponse {
  /** Saved, but the new seal did not reach the master job: why, and what to do; "" when nothing to say. */
  notice?: string;
}

export const warehouseContainerList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/containers" },
  async (): Promise<ContainerListResponse> => {
    return { containers: await svc.listContainers(company()) };
  },
);

// A Master Job as the "From a master job" form shows it (Owl Council 2, L7 / W9): its facts and
// container lines, each with whether a live warehouse container of that number exists.
export const warehouseMasterJobBox = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/master-job-box" },
  async ({ mcz }: { mcz: Query<string> & MaxLen<40> }): Promise<{ masterJob: MasterJobBoxItem }> => {
    return { masterJob: await svc.masterJobBox(company(), mcz) };
  },
);

interface FromMasterJobRequest {
  mczNumber: string & MaxLen<40>;
  containerNumber: string & MaxLen<50>;
  /** Unloading (import) | Loading (export): asked only when the master job's Trade Direction is neither Import nor Export. */
  direction?: string;
}

// A warehouse container made from one of a Master Job's container lines: nothing typed again.
export const warehouseContainerFromMasterJob = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers/from-master-job" },
  async ({ mczNumber, containerNumber, direction }: FromMasterJobRequest): Promise<ContainerResponse> => {
    return { container: await svc.createFromMasterJob(company(), getAuthData()!.userID, mczNumber, containerNumber, direction) };
  },
);

// With a position (movementId), it becomes the container's first house.
export const warehouseContainerCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/containers" },
  async (req: WarehouseContainerInput): Promise<ContainerResponse> => {
    const { companyID, userID } = getAuthData()!;
    return { container: await svc.createContainer(companyID, req, userID) };
  },
);

// The typed yard dates follow the container's stamps once stamped; a plate entered after an export
// container went out is sent to the shipments of the positions that left in it.
export const warehouseContainerUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/containers/:id" },
  async ({ id, ...data }: ContainerUpdateRequest): Promise<ContainerUpdateResponse> => {
    const { companyID, userID, role } = getAuthData()!;
    return svc.updateContainer(id, companyID, data, userID, role);
  },
);

export const warehouseContainerDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/containers/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteContainer(id, company());
    return { ok: true };
  },
);

// ---- warehouse-dock-slots ----

interface DockSlotListResponse {
  slots: WarehouseDockSlotItem[];
}
interface DockSlotResponse {
  slot: WarehouseDockSlotItem;
}
interface DockSlotUpdateRequest extends WarehouseDockSlotInput {
  id: string;
}

export const warehouseDockSlotList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/dock-slots" },
  async (): Promise<DockSlotListResponse> => {
    return { slots: await svc.listDockSlots(company()) };
  },
);

export const warehouseDockSlotCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/dock-slots" },
  async (req: WarehouseDockSlotInput): Promise<DockSlotResponse> => {
    return { slot: await svc.createDockSlot(company(), req) };
  },
);

export const warehouseDockSlotUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/dock-slots/:id" },
  async ({ id, ...data }: DockSlotUpdateRequest): Promise<DockSlotResponse> => {
    return { slot: await svc.updateDockSlot(id, company(), data) };
  },
);

export const warehouseDockSlotDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/dock-slots/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteDockSlot(id, company());
    return { ok: true };
  },
);

// ---- warehouse-staff ----

interface StaffListResponse {
  staff: WarehouseStaffItem[];
}
interface StaffResponse {
  member: WarehouseStaffItem;
}
interface StaffUpdateRequest extends WarehouseStaffInput {
  id: string;
}

export const warehouseStaffList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/staff" },
  async (): Promise<StaffListResponse> => {
    return { staff: await svc.listStaff(company()) };
  },
);

export const warehouseStaffCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/staff" },
  async (req: WarehouseStaffInput): Promise<StaffResponse> => {
    return { member: await svc.createStaff(company(), req) };
  },
);

export const warehouseStaffUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/staff/:id" },
  async ({ id, ...data }: StaffUpdateRequest): Promise<StaffResponse> => {
    return { member: await svc.updateStaff(id, company(), data) };
  },
);

export const warehouseStaffDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/staff/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteStaff(id, company());
    return { ok: true };
  },
);

// ---- warehouse-equipment ----

interface EquipmentListResponse {
  equipment: WarehouseEquipmentItem[];
}
interface EquipmentResponse {
  item: WarehouseEquipmentItem;
}
interface EquipmentUpdateRequest extends WarehouseEquipmentInput {
  id: string;
}

export const warehouseEquipmentList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/equipment" },
  async (): Promise<EquipmentListResponse> => {
    return { equipment: await svc.listEquipment(company()) };
  },
);

export const warehouseEquipmentCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/equipment" },
  async (req: WarehouseEquipmentInput): Promise<EquipmentResponse> => {
    return { item: await svc.createEquipment(company(), req) };
  },
);

export const warehouseEquipmentUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/equipment/:id" },
  async ({ id, ...data }: EquipmentUpdateRequest): Promise<EquipmentResponse> => {
    return { item: await svc.updateEquipment(id, company(), data) };
  },
);

export const warehouseEquipmentDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/equipment/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteEquipment(id, company());
    return { ok: true };
  },
);

// ---- warehouse-claims ----

interface ClaimListResponse {
  claims: WarehouseClaimItem[];
}
interface ClaimResponse {
  claim: WarehouseClaimItem;
}
interface WarehouseClaimUpdateRequest extends WarehouseClaimInput {
  id: string;
}

export const warehouseClaimList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/claims" },
  async (): Promise<ClaimListResponse> => {
    return { claims: await svc.listClaims(company()) };
  },
);

export const warehouseClaimCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/claims" },
  async (req: WarehouseClaimInput): Promise<ClaimResponse> => {
    return { claim: await svc.createClaim(company(), req) };
  },
);

export const warehouseClaimUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/claims/:id" },
  async ({ id, ...data }: WarehouseClaimUpdateRequest): Promise<ClaimResponse> => {
    return { claim: await svc.updateClaim(id, company(), data) };
  },
);

export const warehouseClaimDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/claims/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteClaim(id, company());
    return { ok: true };
  },
);

// ---- warehouse-saved-reports ----

interface SavedReportListResponse {
  reports: WarehouseSavedReportItem[];
}
interface SavedReportResponse {
  report: WarehouseSavedReportItem;
}
interface SavedReportUpdateRequest extends WarehouseSavedReportInput {
  id: string;
}

export const warehouseSavedReportList = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/saved-reports" },
  async (): Promise<SavedReportListResponse> => {
    return { reports: await svc.listSavedReports(company()) };
  },
);

export const warehouseSavedReportCreate = api(
  { expose: true, auth: true, method: "POST", path: "/warehouse/saved-reports" },
  async (req: WarehouseSavedReportInput): Promise<SavedReportResponse> => {
    return { report: await svc.createSavedReport(company(), req) };
  },
);

export const warehouseSavedReportUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/warehouse/saved-reports/:id" },
  async ({ id, ...data }: SavedReportUpdateRequest): Promise<SavedReportResponse> => {
    return { report: await svc.updateSavedReport(id, company(), data) };
  },
);

export const warehouseSavedReportDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/warehouse/saved-reports/:id" },
  async ({ id }: { id: string }): Promise<{ ok: boolean }> => {
    await svc.deleteSavedReport(id, company());
    return { ok: true };
  },
);

// Calculated from positions, containers and dock slots.
export const warehouseReportSummary = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse/reports/summary" },
  async (): Promise<{ summary: WarehouseReportSummary }> => {
    return { summary: await svc.reportSummary(company()) };
  },
);
