import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import { announcementService } from "../services/announcement.service";
import type {
  AnnouncementInfo,
  AnnouncementAttachmentInfo,
  AnnouncementAttachmentContent,
  AnnouncementReadReceipts,
  NoticeboardViewer,
} from "../services/announcement.service";

// The dashboard noticeboard. Everyone reads the boards they belong to; admins and
// managers post. All identity and tenancy comes from the token.

interface AnnouncementListResponse {
  viewer: NoticeboardViewer;
  announcements: AnnouncementInfo[];
  // How many there are for the reader in all; the list holds only the newest 400.
  total: number;
}

export const announcementList = api(
  { expose: true, auth: true, method: "GET", path: "/auth/announcements" },
  async (): Promise<AnnouncementListResponse> => {
    return announcementService.list(requireRole());
  },
);

interface AnnouncementMarkReadRequest {
  id: string;
  // The announcedAt of the text the reader had open: refused when everyone was asked to read it again since.
  announcedAt?: string;
}

interface AnnouncementReadReceiptsRequest {
  id: string;
}

// The reader confirms this post; it stops counting as unread for them.
export const announcementMarkRead = api(
  { expose: true, auth: true, method: "POST", path: "/auth/announcements/:id/read" },
  async (req: AnnouncementMarkReadRequest): Promise<OkResponse> => {
    await announcementService.markRead(requireRole(), req.id, req.announcedAt);
    return { ok: true };
  },
);

// Who of the post's audience has opened it — for its author and for admins.
export const announcementReadReceipts = api(
  { expose: true, auth: true, method: "GET", path: "/auth/announcements/:id/read-receipts" },
  async (req: AnnouncementReadReceiptsRequest): Promise<AnnouncementReadReceipts> => {
    return announcementService.readReceipts(requireRole("superadmin", "admin", "manager"), req.id);
  },
);

interface AnnouncementCreateRequest {
  scope: string; // company | audience | department | branch | country
  // The addressee matching the scope; ignored for "company". "department", "branch" and "country" name one
  // in departmentId, branchId and country.
  departmentId?: string;
  branchId?: string;
  country?: string & MaxLen<100>;
  // "audience" from a page loaded before several could be chosen: its one country (code), branch and department
  // in countryCode, branchId and departmentId, each taken as a list of one (review of system-23).
  countryCode?: string & MaxLen<2>;
  // "audience": the countries (codes), branches and departments it is for; each left out or empty means all
  // of them, but not all three: a notice to all is "company" (review of system-23). Several of each may be
  // chosen (owner's answer 22 Nov).
  countryCodes?: (string & MaxLen<2>)[] & MaxLen<300>;
  branchIds?: string[] & MaxLen<500>;
  departmentIds?: string[] & MaxLen<500>;
  severity?: string; // info | warning | critical
  // The same limits the post dialog enforces; the whole list is polled, so text stays bounded.
  title: string & MinLen<1> & MaxLen<800>; // bytes; the service counts the characters
  body?: string & MaxLen<80000>; // bytes; the service counts the characters
  // A uuid the page makes for the notice being written: sent again with the same one (the first answer was
  // lost on the way), the notice already stored is given back instead of a second one posted.
  postKey?: string & MaxLen<36>;
}

interface AnnouncementCreateResponse {
  id: string;
  // Whom the post went to, worded as on the board ("Czechia · Prague Office", "All").
  target: string;
  // The version it was posted as: what a save of the same dialog after it sends as seenUpdatedAt.
  updatedAt: string;
}

export const announcementCreate = api(
  { expose: true, auth: true, method: "POST", path: "/auth/announcements" },
  async (req: AnnouncementCreateRequest): Promise<AnnouncementCreateResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return announcementService.create(actor, req);
  },
);

interface AnnouncementUpdateRequest {
  id: string;
  severity?: string;
  title?: string & MinLen<1> & MaxLen<800>; // bytes; the service counts the characters
  body?: string & MaxLen<80000>; // bytes; the service counts the characters
  // The updatedAt of the notice as the editor has it open: refused when a colleague changed it since. Left out
  // (a page loaded before this was sent), nothing is compared.
  seenUpdatedAt?: string & MaxLen<40>;
  // The notice becomes unread for everyone again and the bell announces it anew.
  readAgain?: boolean;
}

interface OkResponse {
  ok: boolean;
}

interface AnnouncementUpdateResponse {
  ok: boolean;
  // The version this edit made: what a further save of the same dialog sends as seenUpdatedAt.
  updatedAt: string;
}

export const announcementUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/auth/announcements/:id" },
  async (req: AnnouncementUpdateRequest): Promise<AnnouncementUpdateResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    const { id, ...patch } = req;
    return { ok: true, ...(await announcementService.update(actor, id, patch)) };
  },
);

interface AnnouncementDeleteRequest {
  id: string;
}

export const announcementDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/auth/announcements/:id" },
  async (req: AnnouncementDeleteRequest): Promise<OkResponse> => {
    await announcementService.delete(requireRole("superadmin", "admin", "manager"), req.id);
    return { ok: true };
  },
);

interface AnnouncementAttachmentCreateRequest {
  id: string;
  fileName: string & MinLen<1> & MaxLen<1020>; // bytes; the service counts the characters
  fileType?: string;
  fileSize?: number;
  fileData: string & MinLen<1>; // base64 data URL
}

interface AnnouncementAttachmentResponse {
  attachment: AnnouncementAttachmentInfo;
}

// One document per call, so a post with several files never exceeds the body limit.
export const announcementAttachmentCreate = api(
  { expose: true, auth: true, method: "POST", path: "/auth/announcements/:id/attachments", bodyLimit: 20 * 1024 * 1024 },
  async (req: AnnouncementAttachmentCreateRequest): Promise<AnnouncementAttachmentResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    const { id, ...input } = req;
    return { attachment: await announcementService.addAttachment(actor, id, input) };
  },
);

interface AnnouncementAttachmentRequest {
  id: string;
}

export const announcementAttachmentContent = api(
  { expose: true, auth: true, method: "GET", path: "/auth/announcement-attachments/:id/content" },
  async (req: AnnouncementAttachmentRequest): Promise<AnnouncementAttachmentContent> => {
    return announcementService.attachmentContent(requireRole(), req.id);
  },
);

export const announcementAttachmentDelete = api(
  { expose: true, auth: true, method: "DELETE", path: "/auth/announcement-attachments/:id" },
  async (req: AnnouncementAttachmentRequest): Promise<OkResponse> => {
    await announcementService.removeAttachment(requireRole("superadmin", "admin", "manager"), req.id);
    return { ok: true };
  },
);
