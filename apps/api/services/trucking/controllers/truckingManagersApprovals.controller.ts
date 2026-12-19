import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { TruckingApprovalNote, TruckingApprovalNoteView, TruckingManagersApprovals } from "../interfaces/managers.interfaces";
import { requireManager } from "../lib/roles";
import { truckingManagersApprovalsService } from "../services/managersApprovals.service";

// Trucking → Managers, the Approvals tab (Council Outlay 16, step 4): everything in Trucking that waits for a manager,
// and who may answer it. Read only; for superadmins, admins and managers. The bell's figure comes from it too.
export const truckingManagersApprovals = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/managers-approvals" },
  async (): Promise<{ approvals: TruckingManagersApprovals }> => {
    const actor = requireRole();
    requireManager(actor.role, "open Trucking → Managers");
    return { approvals: await truckingManagersApprovalsService.approvals(actor) };
  },
);

interface TruckingApprovalNoteRequest {
  /** "margin" (a consignment) or "cover" (a trip) */
  queue: string;
  id: string;
}

interface TruckingApprovalNoteSaveRequest extends TruckingApprovalNoteRequest {
  /** At most 500 characters; "" takes the note back */
  text: string;
}

// The optional note whoever booked it leaves for the manager (D15), with since when it waits and who may answer it
// (Owl Council 4, step 4). Any user of the company.
export const truckingApprovalNoteGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/approval-notes/:queue/:id" },
  async ({ queue, id }: TruckingApprovalNoteRequest): Promise<TruckingApprovalNoteView> => {
    return truckingManagersApprovalsService.noteView(requireRole(), queue, id);
  },
);

export const truckingApprovalNoteSave = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/approval-notes/:queue/:id" },
  async ({ queue, id, text }: TruckingApprovalNoteSaveRequest): Promise<{ note: TruckingApprovalNote | null }> => {
    return { note: await truckingManagersApprovalsService.saveNote(requireRole(), queue, id, text) };
  },
);
