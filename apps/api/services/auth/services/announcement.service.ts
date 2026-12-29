import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { countryName } from "../../../lib/geo/format";
import { branchCountryCode } from "../lib/branchCountry";
import { isAdminLevel } from "../../../lib/rbac";
import { isUniqueViolation } from "../../../lib/db/errors";
import { assertMaxChars } from "../../../lib/textLength";
import { isUuid } from "../../../lib/uuid";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import { announcementRepository, BOARD_LIMIT } from "../repositories/announcement.repository";
import { announcementAttachmentRepository } from "../repositories/announcementAttachment.repository";
import { departmentRepository, branchRepository, countryRepository } from "../repositories/orgUnit.repository";
import { userRepository } from "../repositories/user.repository";
import type { AnnouncementRecord } from "../schemas/announcement.schema";
import { isProgramFile, MAX_ATTACHMENT_BYTES, parseAttachmentDataUrl } from "../lib/attachmentDataUrl";
import { type Addressee, type AnnouncementScope, type AudienceLists, audienceCountryCodes, audienceLabel, isAddressedTo } from "../lib/announcementAudience";

export { ANNOUNCEMENT_SCOPES, type AnnouncementScope } from "../lib/announcementAudience";

export const ANNOUNCEMENT_SEVERITIES = ["info", "warning", "critical"] as const;

export interface AnnouncementAttachmentInfo {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
}

export interface AnnouncementAttachmentInput {
  fileName: string;
  fileType?: string;
  fileSize?: number;
  fileData: string; // base64 data URL
}

export interface AnnouncementAttachmentContent {
  fileName: string;
  fileType: string;
  fileData: string; // base64 data URL
}

export interface AnnouncementInfo {
  id: string;
  scope: string;
  // Who the post is addressed to, e.g. "Czechia · Prague Office · Accounting", or "All".
  target: string;
  // The same audience as ids, each empty for "all", so the board can be filtered by it.
  countryCodes: string[];
  branchIds: string[];
  departmentIds: string[];
  severity: string;
  title: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
  // When it was last announced: when posted, or when an edit asked everyone to read it again. The bell
  // announces a post once for each value.
  announcedAt: string;
  // When its text or priority was last changed after posting, and by whom; null when never.
  editedAt: string | null;
  editedByName: string | null;
  canEdit: boolean;
  // Posted by someone else and not opened by the reader yet.
  unread: boolean;
  // When the reader opened it; null when not (yet). The bell keeps a read post for 7 days.
  readAt: string | null;
  attachments: AnnouncementAttachmentInfo[];
}

// A notice as it is now, sent with the refusal of an edit made over an older version (details.current), so the
// editor can keep their own text over it or take it, there in the dialog. Named as on the board.
export interface AnnouncementVersion {
  severity: string;
  title: string;
  body: string;
  updatedAt: string;
  editedAt: string | null;
  editedByName: string | null;
}

// Who a post is addressed to and how far it has got: its audience split by whether they opened it.
export interface AnnouncementReadReceipts {
  read: { name: string; email: string; readAt: string }[];
  unread: { name: string; email: string }[];
}

// Where the reader sits, so the UI can caption each board and preselect targets.
export interface NoticeboardViewer {
  departmentId: string | null;
  departmentName: string | null;
  branchId: string | null;
  branchName: string | null;
  country: string | null;
  countryCode: string | null;
  // The manager the reader reports to, by name; null for none.
  reportsToName: string | null;
  // Whether the reader's role, as it is now, lets them post.
  canPost: boolean;
}

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

interface AnnouncementInput {
  scope: string;
  departmentId?: string;
  branchId?: string;
  country?: string;
  // For "audience" from a page loaded before several could be chosen: its one country (code). It, branchId and
  // departmentId are each taken as a list of one (review of system-23).
  countryCode?: string;
  // For "audience": the company's countries (codes), branches and departments it is for, each left out or
  // empty for all of them. Several of each may be chosen (owner's answer 22 Nov).
  countryCodes?: string[];
  branchIds?: string[];
  departmentIds?: string[];
  severity?: string;
  title: string;
  body?: string;
  postKey?: string;
}

interface AnnouncementPatch {
  severity?: string;
  title?: string;
  body?: string;
  seenUpdatedAt?: string;
  readAgain?: boolean;
}

/**
 * How old a notice is before someone who only now comes to see it - by joining the company, or by moving to
 * another department or branch - is not asked to confirm it any more.
 */
const EARLIER_DAYS = 14;

// Lengths are bounded by the request validators; a title of only spaces still counts as none.
function checkTitle(value: string | undefined): string {
  const title = value?.trim();
  if (!title) throw APIError.invalidArgument("title is required");
  return title;
}

function checkSeverity(severity: string): string {
  if (!(ANNOUNCEMENT_SEVERITIES as readonly string[]).includes(severity)) {
    throw APIError.invalidArgument("severity must be info, warning or critical");
  }
  return severity;
}

const postNotFound = () => APIError.notFound("The notice was deleted, or is no longer addressed to you");
const changedMeanwhile = (current: AnnouncementVersion) =>
  APIError.failedPrecondition("The notice was changed after you opened it here: its current text is shown, keep yours or take theirs and save again").withDetails({ current });
// The same audience reads the same on every notice, in whatever order its parts were picked.
const inOrder = (names: string[]) => names.sort((a, b) => a.localeCompare(b, "cs"));
const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))];
/** Where someone of this department and branch sits; the branch gives the country. */
const seatOf = (departmentId: string | null, branch: { id: string; country: string | null; countryCode: string | null } | null | undefined): Addressee => ({
  departmentId,
  branchId: branch?.id ?? null,
  country: branch?.country ?? null,
  countryCode: branch ? branchCountryCode(branch) : null,
});
const attachmentNotFound = () => APIError.notFound("Attachment not found");

class AnnouncementService {
  async list(actor: Actor): Promise<{ viewer: NoticeboardViewer; announcements: AnnouncementInfo[]; total: number }> {
    const { viewer, member } = await this.#viewer(actor);
    const admin = isAdminLevel(actor.role);
    const { canPost } = viewer;
    const audience = {
      all: admin,
      userId: actor.userID,
      departmentId: viewer.departmentId,
      branchId: viewer.branchId,
      country: viewer.country,
      countryCode: viewer.countryCode,
    };
    const rows = await announcementRepository.listForAudience(actor.companyID, audience);
    // Counted only when the list is full: until then it holds them all.
    const total = rows.length < BOARD_LIMIT ? rows.length : await announcementRepository.countForAudience(actor.companyID, audience);
    const attachments = await announcementAttachmentRepository.listMeta(
      actor.companyID,
      rows.map((r) => r.id),
    );
    const names = await this.#audienceNames(actor.companyID, rows);
    const attachmentsByPost = new Map<string, AnnouncementAttachmentInfo[]>();
    for (const { announcementId, ...file } of attachments) {
      attachmentsByPost.set(announcementId, [...(attachmentsByPost.get(announcementId) ?? []), file]);
    }
    const announcements = rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      target: r.scope === "audience" ? names.label(r) : audienceLabel([r.country, r.branchName, r.departmentName]),
      countryCodes: audienceCountryCodes({ ...r, branchCountryCode: branchCountryCode({ country: r.branchCountry, countryCode: r.branchCountryCode }) }, names.branchCountries),
      branchIds: r.scope === "audience" ? r.branchIds : r.branchId ? [r.branchId] : [],
      departmentIds: r.scope === "audience" ? r.departmentIds : r.departmentId ? [r.departmentId] : [],
      severity: r.severity,
      title: r.title,
      body: r.body,
      authorId: r.authorId,
      authorName: r.authorName || r.authorEmail,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      announcedAt: r.announcedAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
      editedByName: r.editedAt ? r.editorName || r.editorEmail : null,
      canEdit: admin || (canPost && r.authorId === actor.userID),
      // Admins see every board, but a post counts as unread only for the people it is addressed
      // to — the same audience its read receipts count. So a superadmin working as another company
      // has none to confirm there: they are not one of its people.
      unread: member && r.authorId !== actor.userID && !r.readAt && isAddressedTo(r, viewer),
      readAt: r.readAt && !r.waived ? new Date(r.readAt).toISOString() : null,
      attachments: attachmentsByPost.get(r.id) ?? [],
    }));
    return { viewer, announcements, total };
  }

  // Returns the new post's id, whom it went to, worded as on the board, and the version it was posted as. For one
  // stored before (the same press sent again) that is the version of then, not of now: an edit made over it is
  // refused when a colleague changed the notice since.
  async create(actor: Actor, input: AnnouncementInput): Promise<{ id: string; target: string; updatedAt: string }> {
    assertMaxChars(input.title, 200, "The title");
    assertMaxChars(input.body, 20000, "The text");
    const title = checkTitle(input.title);
    const postKey = input.postKey || null;
    if (postKey && !isUuid(postKey)) throw APIError.invalidArgument("postKey must be a uuid");
    const alreadyPosted = () => (postKey ? announcementRepository.findByPostKey(actor.companyID, actor.userID, postKey) : null);
    // Before the audience is checked: a branch it was posted to may have been removed since.
    const before = await alreadyPosted();
    if (before) return { id: before.id, target: (await this.#audienceNames(actor.companyID, [before])).label(before), updatedAt: before.createdAt.toISOString() };
    const { label, ...columns } = await this.#resolveTarget(actor.companyID, input);
    try {
      const row = await announcementRepository.createForCompany(actor.companyID, {
        ...columns,
        severity: checkSeverity(input.severity ?? "info"),
        title,
        body: input.body?.trim() ?? "",
        authorId: actor.userID,
        postKey,
      });
      return { id: row.id, target: label, updatedAt: row.createdAt.toISOString() };
    } catch (err) {
      // The same press sent twice at once: the other one stored it.
      const twin = isUniqueViolation(err) ? await alreadyPosted() : null;
      if (twin) return { id: twin.id, target: label, updatedAt: twin.createdAt.toISOString() };
      throw err;
    }
  }

  // Returns the version the edit made. An edit that changes nothing leaves the notice as it was.
  async update(actor: Actor, id: string, patch: AnnouncementPatch): Promise<{ updatedAt: string }> {
    assertMaxChars(patch.title, 200, "The title");
    assertMaxChars(patch.body, 20000, "The text");
    const existing = await this.#editable(actor, id);
    const seenUpdatedAt = patch.seenUpdatedAt ? new Date(patch.seenUpdatedAt) : undefined;
    if (seenUpdatedAt && Number.isNaN(seenUpdatedAt.getTime())) throw APIError.invalidArgument("seenUpdatedAt must be a time");
    const changes: Pick<AnnouncementPatch, "title" | "body" | "severity"> = {};
    if (patch.title !== undefined) changes.title = checkTitle(patch.title);
    if (patch.body !== undefined) changes.body = patch.body.trim();
    if (patch.severity !== undefined) changes.severity = checkSeverity(patch.severity);
    const changed = (Object.keys(changes) as (keyof typeof changes)[]).some((key) => changes[key] !== existing[key]);
    const readAgain = !!patch.readAgain;
    if (seenUpdatedAt && seenUpdatedAt.getTime() !== existing.updatedAt.getTime()) {
      // The same save sent again, as the answer to the first one was lost: all it asks for is stored already.
      const stored = !changed && (!readAgain || existing.announcedAt > seenUpdatedAt);
      if (!stored) throw await this.#staleEdit(actor, id);
      return { updatedAt: existing.updatedAt.toISOString() };
    }
    if (!changed && !readAgain) return { updatedAt: existing.updatedAt.toISOString() };
    const edited = changed ? { ...changes, editedAt: new Date(), editedById: actor.userID } : {};
    const row = await announcementRepository.saveEdit(id, actor.companyID, edited, { seenUpdatedAt, readAgain });
    // Changed or deleted between the check above and the write.
    if (!row) throw await this.#staleEdit(actor, id);
    return { updatedAt: row.updatedAt.toISOString() };
  }

  // The refusal of an edit made over an older version, with the notice as it is now: read again here, so a
  // colleague's change made since the check is in it too. One deleted meanwhile is not found.
  async #staleEdit(actor: Actor, id: string): Promise<APIError> {
    const now = await announcementRepository.getVersion(id, actor.companyID);
    if (!now) return postNotFound();
    return changedMeanwhile({
      severity: now.severity,
      title: now.title,
      body: now.body,
      updatedAt: now.updatedAt.toISOString(),
      editedAt: now.editedAt?.toISOString() ?? null,
      editedByName: now.editedAt ? now.editorName || now.editorEmail : null,
    });
  }

  async addAttachment(actor: Actor, id: string, input: AnnouncementAttachmentInput): Promise<AnnouncementAttachmentInfo> {
    await this.#editable(actor, id);
    const fileName = input.fileName.trim();
    if (!fileName) throw APIError.invalidArgument("fileName is required");
    assertMaxChars(fileName, 255, "The file's name");
    if (isProgramFile(fileName)) throw APIError.invalidArgument("Programs and scripts can't be sent with a notice");
    // The type and size come from the content itself, not from what the client claims.
    const content = parseAttachmentDataUrl(input.fileData);
    if (!content) throw APIError.invalidArgument("fileData must be a base64 data URL");
    if (content.fileSize === 0) throw APIError.invalidArgument("The document is empty");
    if (content.fileSize > MAX_ATTACHMENT_BYTES) throw APIError.invalidArgument("The document is larger than 10 MB");
    const row = await announcementAttachmentRepository.createForCompany(actor.companyID, {
      announcementId: id,
      fileName,
      fileType: content.fileType,
      fileSize: content.fileSize,
      fileData: input.fileData,
    });
    return { id: row.id, fileName: row.fileName, fileType: row.fileType, fileSize: row.fileSize };
  }

  async removeAttachment(actor: Actor, attachmentId: string): Promise<void> {
    const attachment = await announcementAttachmentRepository.getByIdForCompany(attachmentId, actor.companyID);
    if (!attachment) throw attachmentNotFound();
    await this.#editable(actor, attachment.announcementId);
    if (!(await announcementAttachmentRepository.softDeleteForCompany(attachmentId, actor.companyID))) throw attachmentNotFound();
  }

  // Only readers of the post get its documents, so a raw attachment id from another
  // company, another board or a deleted post can't be read.
  async attachmentContent(actor: Actor, attachmentId: string): Promise<AnnouncementAttachmentContent> {
    const attachment = await announcementAttachmentRepository.getByIdForCompany(attachmentId, actor.companyID);
    if (!attachment || !(await this.#visible(actor, attachment.announcementId))) throw attachmentNotFound();
    return { fileName: attachment.fileName, fileType: attachment.fileType, fileData: attachment.fileData };
  }

  // The reader confirms the post, as announced at `seenAnnouncedAt`: one they were asked to read again meanwhile
  // is not confirmed by a Read pressed under the text before it.
  async markRead(actor: Actor, id: string, seenAnnouncedAt?: string): Promise<void> {
    const post = await this.#visible(actor, id);
    if (!post) throw postNotFound();
    if (seenAnnouncedAt && new Date(seenAnnouncedAt).getTime() !== post.announcedAt.getTime()) {
      throw APIError.failedPrecondition("The notice was changed meanwhile and is to be read again");
    }
    await announcementRepository.markRead(id, actor.userID);
  }

  // For whoever manages the post: which of the people it is addressed to have opened it.
  // The audience is the board's members (everyone for the company board), without the
  // author; admins who merely moderate another department's board are not counted. Neither is a
  // warehouse account, which has no noticeboard (lib/warehouseRole) and would stay "Not yet" for
  // good - unless it read the post before it was made one.
  async readReceipts(actor: Actor, id: string): Promise<AnnouncementReadReceipts> {
    const post = await this.#editable(actor, id);
    const [users, branches, reads] = await Promise.all([
      userRepository.listByCompany(actor.companyID),
      branchRepository.listForCompany(actor.companyID),
      announcementRepository.listReads(id),
    ]);
    // Each user sits where their department and branch put them; the branch gives the country.
    const branchById = new Map(branches.map((b) => [b.id, b]));
    const addressed = (u: (typeof users)[number]) => {
      const branch = u.branchId ? branchById.get(u.branchId) : undefined;
      return isAddressedTo(post, seatOf(u.departmentId, branch));
    };
    const readAt = new Map(reads.filter((r) => !r.waived).map((r) => [r.userId, r.readAt]));
    const waived = new Set(reads.filter((r) => r.waived).map((r) => r.userId));
    const audience = users
      .filter((u) => u.id !== post.authorId && u.role !== AGENT_ROLE && !waived.has(u.id) && (u.role !== WAREHOUSE_ROLE || readAt.has(u.id)) && addressed(u))
      .map((u) => ({ name: u.displayName || u.email, email: u.email, readAt: readAt.get(u.id) }))
      .sort((a, b) => a.name.localeCompare(b.name, "cs"));
    return {
      read: audience.filter((u) => u.readAt).map((u) => ({ name: u.name, email: u.email, readAt: u.readAt!.toISOString() })),
      unread: audience.filter((u) => !u.readAt).map((u) => ({ name: u.name, email: u.email })),
    };
  }

  async delete(actor: Actor, id: string): Promise<void> {
    await this.#editable(actor, id);
    if (!(await announcementRepository.softDeleteForCompany(id, actor.companyID))) throw postNotFound();
  }

  /**
   * Someone joined the company or its noticeboard, or moved to another department or branch (`before`: where they
   * sat). The older notices they only now come to see are not put on them to confirm one by one; the last two
   * weeks' are. Never holds up the change of the user it goes with.
   */
  async waiveEarlier(companyId: string, userId: string, before: { departmentId: string | null; branchId: string | null } | null): Promise<void> {
    await this.#waiveEarlier(companyId, async () => {
      const branch = before?.branchId ? await branchRepository.getByIdForCompany(before.branchId, companyId) : null;
      return [{ userId, sat: before && seatOf(before.departmentId, branch) }];
    });
  }

  /** The same for everyone at a branch that moved to another country (`before`: the branch as it was). */
  async waiveEarlierAtBranch(companyId: string, before: { id: string; country: string | null; countryCode: string | null }): Promise<void> {
    await this.#waiveEarlier(companyId, async () => {
      const users = await userRepository.listByCompany(companyId);
      return users.filter((u) => u.branchId === before.id).map((u) => ({ userId: u.id, sat: seatOf(u.departmentId, before) }));
    });
  }

  async #waiveEarlier(companyId: string, readers: () => Promise<{ userId: string; sat: Addressee | null }[]>): Promise<void> {
    try {
      const posts = await announcementRepository.listAnnouncedBefore(companyId, new Date(Date.now() - EARLIER_DAYS * 24 * 60 * 60 * 1000));
      if (!posts.length) return;
      for (const { userId, sat } of await readers()) {
        const isNew = posts.filter((p) => !sat || !isAddressedTo(p, sat));
        await announcementRepository.waive(companyId, userId, isNew.map((p) => p.id));
      }
    } catch (err) {
      log.warn(err, "noticeboard: the earlier notices were not waived", { companyId });
    }
  }

  // The post, when it is live and on a board the reader sees — the same rule as list().
  async #visible(actor: Actor, id: string): Promise<AnnouncementRecord | null> {
    const post = await announcementRepository.getByIdForCompany(id, actor.companyID);
    if (!post) return null;
    if (isAdminLevel(actor.role) || post.scope === "company" || post.authorId === actor.userID) return post;
    return isAddressedTo(post, (await this.#viewer(actor)).viewer) ? post : null;
  }

  // Authors manage their own posts; company admins manage every post. Returns the post.
  async #editable(actor: Actor, id: string): Promise<AnnouncementRecord> {
    const existing = await announcementRepository.getByIdForCompany(id, actor.companyID);
    if (!existing) throw postNotFound();
    if (!isAdminLevel(actor.role) && existing.authorId !== actor.userID) {
      throw APIError.permissionDenied("You can only change your own notices");
    }
    return existing;
  }

  // Validates the board + addressee and returns exactly the columns that board uses, with the
  // addressee worded as the board shows it.
  async #resolveTarget(companyId: string, input: AnnouncementInput) {
    const empty = { departmentId: null, branchId: null, country: null, countryCode: null, countryCodes: [], branchIds: [], departmentIds: [] };
    switch (input.scope as AnnouncementScope) {
      case "company":
        return { ...empty, scope: "company", label: audienceLabel([]) };
      case "audience": {
        // Each country, branch and department is one of the company's own; a list left empty is all of them. A
        // page loaded before several could be chosen sends its one country, branch and department in countryCode,
        // branchId and departmentId: each is taken as a list of one, merged with the lists, not dropped - dropped,
        // "Brno, all countries, all departments" was posted to everyone (review of system-23).
        const codes = unique([...(input.countryCodes ?? []), input.countryCode ?? ""].map((c) => c.trim().toUpperCase()));
        const branchIds = unique([...(input.branchIds ?? []), input.branchId ?? ""]);
        const departmentIds = unique([...(input.departmentIds ?? []), input.departmentId ?? ""]);
        // Nothing chosen is no audience: a notice to everyone is a company notice, which the page asks
        // "Send to all?" for before it sends one.
        if (!codes.length && !branchIds.length && !departmentIds.length) {
          throw APIError.invalidArgument("Choose a country, branch or department; a notice to all is a company notice");
        }
        const [countries, branches, departments] = await Promise.all([
          countryRepository.listByName(companyId),
          branchRepository.listByName(companyId),
          departmentRepository.listByName(companyId),
        ]);
        const chosenCountries = codes.map((code) => countries.find((c) => c.code === code));
        if (chosenCountries.some((c) => !c)) throw APIError.invalidArgument("Choose the organization's own countries");
        const chosenBranches = branchIds.map((id) => branches.find((b) => b.id === id));
        if (chosenBranches.some((b) => !b)) throw APIError.invalidArgument("Choose the organization's own branches");
        const outside = chosenBranches.find((b) => codes.length > 0 && !codes.includes(branchCountryCode(b!) ?? ""));
        if (outside) throw APIError.invalidArgument(`${outside.name} is not in the countries chosen`);
        const chosenDepartments = departmentIds.map((id) => departments.find((d) => d.id === id));
        if (chosenDepartments.some((d) => !d)) throw APIError.invalidArgument("Choose the organization's own departments");
        return {
          ...empty,
          scope: "audience",
          countryCodes: chosenCountries.map((c) => c!.code),
          branchIds: chosenBranches.map((b) => b!.id),
          departmentIds: chosenDepartments.map((d) => d!.id),
          label: audienceLabel([chosenCountries, chosenBranches, chosenDepartments].map((units) => inOrder(units.map((u) => u!.name)))),
        };
      }
      case "department": {
        const department = input.departmentId && (await departmentRepository.getByIdForCompany(input.departmentId, companyId));
        if (!department) throw APIError.invalidArgument("Choose a department");
        return { ...empty, scope: "department", departmentId: department.id, label: audienceLabel([department.name]) };
      }
      case "branch": {
        const branch = input.branchId && (await branchRepository.getByIdForCompany(input.branchId, companyId));
        if (!branch) throw APIError.invalidArgument("Choose a branch");
        return { ...empty, scope: "branch", branchId: branch.id, label: audienceLabel([branch.name]) };
      }
      case "country": {
        const wanted = input.country?.trim().toLowerCase();
        if (!wanted) throw APIError.invalidArgument("Choose a country");
        // One of the company's own, stored by its name there: any other text would be seen by nobody.
        const country = (await countryRepository.listByName(companyId)).find((c) => c.name.toLowerCase() === wanted);
        if (!country) throw APIError.invalidArgument("Choose the organization's own countries");
        return { ...empty, scope: "country", country: country.name, label: audienceLabel([country.name]) };
      }
      default:
        throw APIError.invalidArgument("scope must be company, audience, department, branch or country");
    }
  }

  // The names of the countries, branches and departments the audience posts are for, looked up once per list -
  // the ones removed from the organization since too, so a post still says whom it was for by name (review of
  // system-23: the pickers' live lists left a removed branch as its raw id).
  async #audienceNames(companyId: string, rows: (AudienceLists & { scope: string })[]) {
    const audience = rows.filter((r) => r.scope === "audience");
    const keys = (list: (r: AudienceLists) => readonly string[]) => unique(audience.flatMap(list));
    const lists = audience.length
      ? await Promise.all([
          countryRepository.namesByCodes(companyId, keys((r) => r.countryCodes)),
          branchRepository.namesByIds(companyId, keys((r) => r.branchIds)),
          departmentRepository.namesByIds(companyId, keys((r) => r.departmentIds)),
        ])
      : [[], [], []];
    // The first row of a key names it (a country's live row comes before its removed ones).
    const byKey = <T,>(items: T[], key: (t: T) => string, name: (t: T) => string) => {
      const map = new Map<string, string>();
      for (const item of items) if (!map.has(key(item))) map.set(key(item), name(item));
      return map;
    };
    const [countries, branches, departments] = [
      byKey(lists[0], (c) => c.code, (c) => c.name),
      byKey(lists[1], (b) => b.id, (b) => b.name),
      byKey(lists[2], (d) => d.id, (d) => d.name),
    ];
    // One whose row is not there at all keeps its id or code, so the post still says whom it was for. A
    // country edited into another one leaves no row under its old code: the app's own list names it.
    const named = (map: Map<string, string>) => (keys: readonly string[]) => inOrder(keys.map((k) => map.get(k) ?? k));
    const namedCountries = (codes: readonly string[]) => inOrder(codes.map((code) => countries.get(code) ?? countryName(code) ?? code));
    const branchCountries = new Map(lists[1].map((b) => [b.id, branchCountryCode(b)]));
    const label = (r: AudienceLists) => audienceLabel([namedCountries(r.countryCodes), named(branches)(r.branchIds), named(departments)(r.departmentIds)]);
    return { label, branchCountries };
  }

  // Where the reader sits, and whether they are one of the company's people (`member`): a superadmin working
  // as another company is not.
  async #viewer(actor: Actor): Promise<{ viewer: NoticeboardViewer; member: boolean }> {
    const user = await userRepository.getByIdInCompany(actor.userID, actor.companyID);
    const [department, branch, manager] = await Promise.all([
      user?.departmentId ? departmentRepository.getByIdForCompany(user.departmentId, actor.companyID) : null,
      user?.branchId ? branchRepository.getByIdForCompany(user.branchId, actor.companyID) : null,
      user?.reportsToUserId ? userRepository.getByIdInCompany(user.reportsToUserId, actor.companyID) : null,
    ]);
    const viewer = {
      departmentId: department?.id ?? null,
      departmentName: department?.name ?? null,
      branchId: branch?.id ?? null,
      branchName: branch?.name ?? null,
      country: branch?.country ?? null,
      countryCode: branch ? branchCountryCode(branch) : null,
      reportsToName: manager ? manager.displayName || manager.email : null,
      // Mirrors the role gate on the write endpoints, so the buttons only show where they work.
      canPost: isAdminLevel(actor.role) || actor.role === "manager",
    };
    return { viewer, member: !!user };
  }
}

export const announcementService = new AnnouncementService();
