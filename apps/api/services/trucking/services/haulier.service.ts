import { randomUUID } from "node:crypto";
import { APIError } from "encore.dev/api";
import { customers } from "~encore/clients";
import { checkUpload } from "../lib/truckingFiles";
import { servedFileType } from "../../../lib/fileType";
import { haulierRepository, type StoredProfile } from "../repositories/haulier.repository";
import type { HaulierOpenWorkCounts } from "../repositories/haulierOpenWork.repository";
import type { TruckingOpenWork } from "../interfaces/managers.interfaces";
import { openWorkShown } from "../lib/managersHauliers";
import { portalRepository } from "../repositories/portal.repository";
import type {
  FileDownload,
  HaulierCertificateKind,
  HaulierDetail,
  HaulierIssue,
  HaulierListItem,
  HaulierProfile,
  HaulierProfileInput,
  HaulierStatus,
  HaulierTerms,
  BlockKind,
} from "../interfaces/interfaces";
import type { TruckingEventKind } from "../schemas/truckingEvent.schema";
import type { TruckingHaulierProfileRecord } from "../schemas/truckingHaulier.schema";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import {
  approvalIssues,
  approvalRefusal,
  haulierPreparers,
  renewalRefusal,
  selfApprovalRefusal,
  bankConfirmationNote,
  CERTIFICATE_LABELS,
  LEGACY_APPROVER,
  pendingChanges,
  VAT_IDENTITY_CHANGED,
  VAT_IDENTITY_NOT_KEPT,
  vettedOf,
  vettedProfile,
  bankHoldUntil,
  cleanProfileInput,
  BLOCK_KINDS,
  confirmStops,
  unblockRefusal,
  defaultProfile,
  haulierIssues,
  haulierStatus,
  managerOnlyChanges,
  NO_PROFILE_ISSUES,
  profileChanges,
} from "../lib/haulierRules";
import { czechVatPayer, sameIdentity } from "../lib/haulierInvoiceRules";
import { requireManager } from "../lib/roles";
import { answerOf } from "../lib/managersApprovals";
import { userName } from "../lib/users";
import { settingsService } from "./settings.service";
import { screeningsOf } from "./screeningRead";
import { newHaulierScreeningRefusal, screeningIssues, type ScreeningRead } from "../lib/haulierScreening";
import type { Actor } from "../../../lib/rbac";

type CallAs = Pick<Actor, "userID" | "companyID" | "role">;

export const HAULIER_CONFLICT = "The haulier was changed by someone else. Reload and try again.";

/** The documents bucket, loaded when a certificate is stored or read (this service is used far more often without it). */
const certificateBucket = async () => (await import("../storage/documentBucket")).truckingDocumentBucket;

/** The fields the Customer Database keeps for a haulier (HaulierTerms): never changed by a profile save in Trucking. */
const termsOf = (p: HaulierTerms): HaulierTerms => ({
  paymentDays: p.paymentDays,
  currency: p.currency,
  vatUnreliable: p.vatUnreliable,
  bankAccountPublished: p.bankAccountPublished,
  vatCheckedAt: p.vatCheckedAt,
  bankAccounts: p.bankAccounts,
});

/** The terms of a stored profile row, with when and by whom an account was last added. */
const storedTerms = (r: TruckingHaulierProfileRecord): HaulierTerms & { bankAccountsChange: BankAccountsChange | null } => ({
  paymentDays: r.paymentDays,
  currency: r.currency,
  vatUnreliable: r.vatUnreliable,
  bankAccountPublished: r.bankAccountPublished,
  vatCheckedAt: r.vatCheckedAt,
  bankAccounts: r.bankAccounts ?? [],
  bankAccountsChange: r.bankAccountsChangedAt
    ? {
        at: r.bankAccountsChangedAt.toISOString(),
        byUserId: r.bankAccountsChangedByUserId,
        by: r.bankAccountsChangedBy ?? "",
        how: r.bankAccountsConfirmation ?? "",
        confirmedBy: r.bankAccountsConfirmedBy ?? "",
      }
    : null,
});

/** A stored profile as the input of a save, every field as it is. */
const inputOf = (p: HaulierProfile): HaulierProfileInput => ({
  insurer: p.insurer,
  insurancePolicyNo: p.insurancePolicyNo,
  insuranceLimit: p.insuranceLimit,
  insuranceCurrency: p.insuranceCurrency,
  insuranceValidTo: p.insuranceValidTo,
  licenceNo: p.licenceNo,
  licenceValidTo: p.licenceValidTo,
  licenceUnlimited: p.licenceUnlimited,
  adrCapable: p.adrCapable,
  vehicleTypes: p.vehicleTypes,
  ...termsOf(p),
  costSplitBasis: p.costSplitBasis,
  notes: p.notes,
  preferredLanes: p.preferredLanes,
});

/** A stored profile's columns as a save writes them again, its lanes left as they are. */
const profileValues = (p: HaulierProfile) => {
  const { preferredLanes: _lanes, ...values } = inputOf(p);
  return values;
};

/** Who changed a haulier's published accounts and when, and how the account was confirmed, as the Customer Database stamped it. */
export interface BankAccountsChange {
  at: string;
  byUserId: string | null;
  by: string;
  /** How the account was confirmed (e.g. called back a number we already had); "" when not recorded (one added before this was asked). */
  how: string;
  /** Who confirmed it; "" when not recorded. */
  confirmedBy: string;
}
const MAX_REASON = 500;

const COMPANY_NOT_APPROVED: Record<string, string> = {
  pending: "The company still waits in Company approval (Sales → Managers): a manager approves it there first",
  declined: "The company was declined in Company approval (Sales → Managers): it cannot be approved as a haulier",
};

/** A haulier company as the Customer Database gives it. */
interface HaulierCompanyItem {
  id: string;
  companyName: string;
  ico: string;
  dic: string;
  city: string;
  country: string;
  /** The Customer Database's Company approval: "" = approved */
  approvalStatus?: string;
}

/** `lanesRead`: false when the lanes were not read (a list): what changed since the approval then leaves them out. */
export const toProfile = ({ profile: r, lanes }: StoredProfile, lanesRead = true): HaulierProfile => ({
  customerId: r.customerId,
  insurer: r.insurer,
  insurancePolicyNo: r.insurancePolicyNo,
  insuranceLimit: r.insuranceLimit,
  insuranceCurrency: r.insuranceCurrency,
  insuranceValidTo: r.insuranceValidTo,
  licenceNo: r.licenceNo,
  licenceValidTo: r.licenceValidTo,
  licenceUnlimited: r.licenceUnlimited,
  adrCapable: r.adrCapable,
  vehicleTypes: r.vehicleTypes,
  paymentDays: r.paymentDays,
  currency: r.currency,
  vatUnreliable: r.vatUnreliable,
  bankAccountPublished: r.bankAccountPublished,
  vatCheckedAt: r.vatCheckedAt,
  bankAccounts: r.bankAccounts ?? [],
  bankAccountsChangedAt: r.bankAccountsChangedAt ? r.bankAccountsChangedAt.toISOString() : null,
  bankAccountsChangedBy: r.bankAccountsChangedBy ?? null,
  bankAccountsChangedByUserId: r.bankAccountsChangedByUserId ?? null,
  bankAccountsConfirmation: r.bankAccountsConfirmation ?? "",
  bankAccountsConfirmedBy: r.bankAccountsConfirmedBy ?? "",
  bankChangeHoldUntil: r.bankAccountsChangedAt ? bankHoldUntil(r.bankAccountsChangedAt).toISOString() : null,
  costSplitBasis: r.costSplitBasis,
  blocked: r.blocked,
  blockReason: r.blockReason,
  blockedAt: r.blockedAt ? r.blockedAt.toISOString() : null,
  blockedBy: r.blockedBy,
  blockKind: r.blockKind ?? null,
  blockedByUserId: r.blockedByUserId ?? null,
  notes: r.notes,
  preferredLanes: lanes.map((l) => ({
    id: l.id,
    originPostcodeFrom: l.originPostcodeFrom,
    originPostcodeTo: l.originPostcodeTo,
    destPostcodeFrom: l.destPostcodeFrom,
    destPostcodeTo: l.destPostcodeTo,
    serviceKind: l.serviceKind,
    note: l.note,
  })),
  ...approvalOf(r, lanes, lanesRead),
  version: r.version,
});

/** A stored profile's approval (Owl Council 3, D17): what was approved, by whom, what changed since, the certificates on file. */
function approvalOf(r: TruckingHaulierProfileRecord, lanes: StoredProfile["lanes"], lanesRead: boolean) {
  const vetted = r.vetted ?? null;
  const typed = vettedOf({ ...r, preferredLanes: lanes.map((l) => ({ ...l, note: l.note ?? "" })) });
  const now = lanesRead || !vetted ? typed : { ...typed, preferredLanes: vetted.preferredLanes };
  return {
    vetted,
    approval: vetted && r.approvedAt ? { at: r.approvedAt.toISOString(), by: r.approvedBy ?? "", legacy: !r.approvedByUserId && r.approvedBy === LEGACY_APPROVER } : null,
    pendingApproval: vetted ? pendingChanges(vetted, now) : [],
    certificates: (r.certificates ?? []).map(({ storageKey: _key, uploadedByUserId: _by, ...c }) => c),
  };
}

/** Issues and status of a haulier on `today`; a haulier without a profile cannot be used yet. */
/**
 * Issues and status of a haulier on `today`; a haulier without a profile cannot be used yet. Insurance, licence and the
 * rest count as a manager approved them (Owl Council 3, D17): one never approved is kept off trips, with what its prepared
 * profile still lacks said beside it.
 */
/** `screening`: the haulier's sanctions screening (C7) when the caller read it; left out, nothing is said of it. */
export function assess(profile: HaulierProfile | null, today: string, screening?: ScreeningRead): { status: HaulierStatus; issues: HaulierIssue[] } {
  const issues = [
    ...(!profile
      ? NO_PROFILE_ISSUES
      : [
          ...approvalIssues(profile),
          // The register's warnings only for a Czech VAT payer, by the identity a manager approved the haulier with (Test Council S7-10).
          ...haulierIssues(profile.vetted ? vettedProfile(profile) : profile, today, !profile.vetted?.vatIdentity || czechVatPayer(profile.vetted.vatIdentity)),
        ]),
    ...screeningIssues(screening),
  ];
  return { status: haulierStatus(issues), issues };
}

const today = () => businessDay(new Date());

/** Why the haulier may not confirm an order now: a manager's block, and its papers (lib/haulierRules confirmStops). Its sanctions screening is asked beside this. */
export async function confirmStopsOf(companyId: string, customerId: string): Promise<{ blocked: boolean; papers: HaulierIssue[] }> {
  const stored = await haulierRepository.find(companyId, customerId);
  return { blocked: !!stored?.profile.blocked, papers: confirmStops(assess(stored ? toProfile(stored) : null, today()).issues) };
}

const editable = (p: HaulierProfile): Omit<HaulierProfileInput, "preferredLanes"> => ({
  insurer: p.insurer,
  insurancePolicyNo: p.insurancePolicyNo,
  insuranceLimit: p.insuranceLimit,
  insuranceCurrency: p.insuranceCurrency,
  insuranceValidTo: p.insuranceValidTo,
  licenceNo: p.licenceNo,
  licenceValidTo: p.licenceValidTo,
  licenceUnlimited: p.licenceUnlimited,
  adrCapable: p.adrCapable,
  vehicleTypes: p.vehicleTypes,
  paymentDays: p.paymentDays,
  currency: p.currency,
  vatUnreliable: p.vatUnreliable,
  bankAccountPublished: p.bankAccountPublished,
  vatCheckedAt: p.vatCheckedAt,
  bankAccounts: p.bankAccounts,
  costSplitBasis: p.costSplitBasis,
  notes: p.notes,
});

/** The haulier's VAT id and country as the Customer Database has them. */
const identityOf = (company: { dic?: string | null; country?: string | null }) => ({ dic: (company.dic ?? "").trim().toUpperCase(), country: (company.country ?? "").trim().toUpperCase() });

/**
 * The profile, saying so when the haulier's VAT id or country in the Customer Database is no longer what a manager
 * approved it with (Test Council S7-03): it shows as changed since the approval, and a manager approves it again.
 */
function withIdentityChange(profile: HaulierProfile, company: { dic?: string | null; country?: string | null }): HaulierProfile {
  if (!profile.vetted) return profile;
  const approved = profile.vetted.vatIdentity;
  const says = !approved ? VAT_IDENTITY_NOT_KEPT : sameIdentity(approved, identityOf(company)) ? null : VAT_IDENTITY_CHANGED;
  if (!says || profile.pendingApproval.includes(says)) return profile;
  return { ...profile, pendingApproval: [...profile.pendingApproval, says] };
}

/** Whether a profile waits for a manager's approval: never approved, or changed since. */
const waitsForApproval = (profile: HaulierProfile): boolean => !profile.vetted || profile.pendingApproval.length > 0;

/**
 * What a profile waiting for a manager's approval needs first (a paper, the sanctions screening of a new one), or null
 * when a manager can answer it now. One rule for the Approvals tab, the Cockpit's "Not ready to approve" and the
 * Hauliers list's chip of the same name.
 */
const approvalWaitsFor = (profile: HaulierProfile, screening: ScreeningRead | undefined): string | null =>
  approvalRefusal(profile) ?? renewalRefusal(profile, profile.pendingApproval) ?? (profile.vetted ? null : newHaulierScreeningRefusal(screening));

/** A haulier that waits for a manager, as waitingForApproval says it. */
export interface HaulierWaiting {
  customerId: string;
  name: string;
  /** Never approved; else changed since the approval */
  isNew: boolean;
  changed: string[];
  /** What a manager needs before approving (papers), or null */
  missing: string | null;
  preparers: string[];
  since: string | null;
  refusalFor: (person: { userId: string; role: string }) => string | null;
}

class HaulierService {
  /** The company in the Customer Database, if it is a live haulier there. */
  private async company(customerId: string, as?: CallAs): Promise<HaulierCompanyItem> {
    if (!isUuid(customerId)) throw APIError.notFound("Haulier not found");
    const { hauliers } = await customers._internalHaulierList({ ids: [customerId] }, as ? { authData: as } : undefined);
    const company = hauliers.find((h) => h.id === customerId);
    if (!company) throw APIError.notFound("Haulier not found");
    return company;
  }

  private async detail(company: HaulierCompanyItem, stored: StoredProfile | null, as?: CallAs): Promise<HaulierDetail> {
    const profile = withIdentityChange(stored ? toProfile(stored) : defaultProfile(company.id), company);
    // Changes saved before kept the login e-mail: the name is shown (TRC-2158, TRC-2795), the stored text when it cannot be
    // read. Not for the haulier portal, which never shows who changed them.
    if (!as && profile.bankAccountsChangedAt && profile.bankAccountsChangedByUserId) profile.bankAccountsChangedBy = (await userName(profile.bankAccountsChangedByUserId)) || profile.bankAccountsChangedBy;
    const screening = (await screeningsOf([company.id], as)).get(company.id);
    return {
      customerId: company.id,
      companyName: company.companyName,
      ico: company.ico,
      dic: company.dic,
      city: company.city,
      country: company.country ?? "",
      companyApproval: company.approvalStatus ?? "",
      profile,
      ...assess(stored ? profile : null, today(), screening),
    };
  }

  /**
   * Every haulier of the Customer Database with its trucking status, by company name.
   */
  async list(companyId: string, filter: { status?: HaulierStatus; search?: string }): Promise<HaulierListItem[]> {
    const [{ hauliers }, profiles] = await Promise.all([customers._internalHaulierList({}), haulierRepository.listWithLaneCounts(companyId)]);
    const byCustomer = new Map(profiles.map((x) => [x.profile.customerId, x]));
    const screenings = await screeningsOf(hauliers.map((h) => h.id));
    const day = today();
    const search = filter.search?.trim().toLowerCase() ?? "";
    const items = hauliers.map((h): HaulierListItem => {
      const stored = byCustomer.get(h.id);
      const profile = stored ? withIdentityChange(toProfile({ profile: stored.profile, lanes: [] }, false), h) : null;
      // The insurance, licence and ADR columns say what a manager approved, as the status beside them does: a tick or a
      // date only typed into the profile is no "ADR: Yes" (vettedProfile; one never approved has none of them).
      const approved = profile ? vettedProfile(profile) : null;
      return {
        customerId: h.id,
        companyName: h.companyName,
        ico: h.ico,
        city: h.city,
        hasProfile: !!profile,
        ...assess(profile, day, screenings.get(h.id)),
        // A cleared cover or licence counts as none (vettedProfile), so its old end date is not listed beside it.
        insuranceValidTo: approved?.insuranceLimit == null ? null : approved.insuranceValidTo,
        licenceValidTo: approved?.licenceNo && !approved.licenceUnlimited ? approved.licenceValidTo : null,
        licenceUnlimited: !!approved?.licenceNo && approved.licenceUnlimited,
        adrCapable: approved?.adrCapable ?? false,
        vehicleTypes: profile?.vehicleTypes ?? [],
        preferredLaneCount: stored?.laneCount ?? 0,
        rating: h.rating,
        ratingReason: h.ratingReason,
        inUse: h.inUse,
        // As waitingForApproval: only a haulier in use waits for a manager.
        approvalWaitsFor: profile && h.inUse && waitsForApproval(profile) ? approvalWaitsFor(profile, screenings.get(h.id)) : null,
      };
    });
    return items
      .filter((i) => !filter.status || i.status === filter.status)
      .filter((i) => !search || [i.companyName, i.ico, i.city].some((v) => v.toLowerCase().includes(search)))
      .sort((a, b) => a.companyName.localeCompare(b.companyName, "cs"));
  }

  /** `as`: who the Customer Database is asked as when the request has no app user (the haulier portal). */
  async get(companyId: string, customerId: string, as?: CallAs): Promise<HaulierDetail> {
    const company = await this.company(customerId, as);
    return this.detail(company, await haulierRepository.find(companyId, customerId), as);
  }

  /** Whether the haulier may be put on a trip today (no block issue), with all its issues. */
  async usable(companyId: string, customerId: string): Promise<{ usable: boolean; issues: HaulierIssue[] }> {
    const { status, issues } = await this.get(companyId, customerId);
    return { usable: status !== "blocked", issues };
  }

  // Any user. The whole profile is sent with the version read (0 when none is saved yet); the
  // block stays as it is. Refused when someone saved, blocked or unblocked meanwhile. The payment
  // terms and VAT / bank details are not changed here: they are the Customer Database's (step 6b).
  async update(companyId: string, userId: string, customerId: string, input: HaulierProfileInput, version: number): Promise<HaulierDetail> {
    if (!Number.isInteger(version) || version < 0) throw APIError.invalidArgument("version must be the version you read (0 when none is saved yet)");
    const company = await this.company(customerId);
    const stored = await haulierRepository.find(companyId, customerId);
    const cur = stored ? toProfile(stored) : defaultProfile(customerId);
    // The payment terms and VAT / bank details are the Customer Database's (step 6b): kept as they are here,
    // whatever the page sends back. They are left out of the checks too, so a value the Customer Database
    // allows and Trucking's own rules would not never stops the rest of the profile from being saved.
    const checked = cleanProfileInput({ ...input, ...termsOf(defaultProfile(customerId)) }, await settingsService.vehicleCodes(companyId), today());
    const next = { ...checked, ...termsOf(cur) };
    if (cur.version !== version) throw APIError.aborted(HAULIER_CONFLICT);
    const changes = profileChanges(cur, next);
    if (stored && !Object.keys(changes).length) return await this.detail(company, stored);
    const by = await userName(userId);
    const { preferredLanes, ...values } = next;
    const saved = await haulierRepository.save(companyId, customerId, version, values, preferredLanes, {
      kind: stored ? "profile_updated" : "profile_created",
      byUserId: userId || null,
      byName: by,
      payload: { changes },
    });
    if (!saved) throw APIError.aborted(HAULIER_CONFLICT);
    return this.get(companyId, customerId);
  }

  /**
   * Trucking's copy of what the Customer Database keeps for a haulier, updated on every save there (the
   * caller checked who may). Written with the profile's event, as any change of a profile; a save of
   * someone else in between is tried again once.
   */
  async setTermsFromCustomers(companyId: string, customerId: string, terms: HaulierTerms, bankChange: BankAccountsChange | null, by: { userId: string; name: string }): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const stored = await haulierRepository.find(companyId, customerId);
      const cur = stored ? toProfile(stored) : defaultProfile(customerId);
      const next: HaulierProfileInput = { ...inputOf(cur), ...terms };
      const changes = profileChanges(cur, next);
      // Nothing new - unless the save brings an account's hold stamp Trucking does not have yet (a retry
      // after the Customer Database's own write failed, or the haulier role given again).
      const stampKnown = !bankChange || cur.bankAccountsChangedAt === new Date(bankChange.at).toISOString();
      if (stored && !Object.keys(changes).length && stampKnown) return;
      const { preferredLanes: _lanes, ...values } = next;
      // The user's name, as the rest of Trucking shows people; the Customer Database sends the login e-mail (TRC-2158).
      const saverName = (await userName(by.userId)) || by.name;
      const changedBy = !bankChange?.byUserId ? "" : bankChange.byUserId === by.userId ? saverName : await userName(bankChange.byUserId);
      const stamp = bankChange
        ? {
            bankAccountsChangedAt: new Date(bankChange.at),
            bankAccountsChangedByUserId: bankChange.byUserId,
            bankAccountsChangedBy: changedBy || bankChange.by || null,
            bankAccountsConfirmation: bankChange.how.trim(),
            bankAccountsConfirmedBy: bankChange.confirmedBy.trim(),
          }
        : {};
      const vatBank = managerOnlyChanges(changes);
      const confirmation = bankChange ? ` (${bankConfirmationNote(bankChange.how, bankChange.confirmedBy)})` : "";
      const saved = await haulierRepository.save(companyId, customerId, cur.version, { ...values, ...stamp }, null, {
        kind: stored ? "profile_updated" : "profile_created",
        byUserId: by.userId || null,
        byName: saverName,
        payload: {
          changes,
          summary: `Payment terms and VAT / bank details changed in the Customer Database${vatBank.length ? `: ${vatBank.join(", ")}` : ""}${confirmation}`,
          facts: {
            fromCustomerDatabase: true,
            ...(vatBank.length ? { vatBankChanged: vatBank, bankAccountAdded: !!bankChange } : {}),
            ...(bankChange ? { bankAccountConfirmation: { how: bankChange.how.trim(), confirmedBy: bankChange.confirmedBy.trim() } } : {}),
          },
        },
      });
      if (saved) return;
    }
    throw APIError.aborted(HAULIER_CONFLICT);
  }

  /** What Trucking holds for one haulier, or null when it has no saved profile: the Customer Database's first save of it starts from this. */
  async termsFor(companyId: string, customerId: string): Promise<(HaulierTerms & { bankAccountsChange: BankAccountsChange | null }) | null> {
    const stored = await haulierRepository.find(companyId, customerId);
    return stored ? storedTerms(stored.profile) : null;
  }

  /** What Trucking holds for each haulier it has a profile of: the Customer Database copies it once (step 6b, E2). */
  async termsList(companyId: string): Promise<(HaulierTerms & { customerId: string; bankAccountsChange: BankAccountsChange | null })[]> {
    const profiles = await haulierRepository.listWithLaneCounts(companyId);
    return profiles.map(({ profile: r }) => ({ customerId: r.customerId, ...storedTerms(r) }));
  }

  /**
   * What the haulier still has open here - trips not done, partner deliveries not done, invoices not paid, work done
   * but not invoiced yet - for the Customer Database, which does not delete it meanwhile (mock test TRC-1496). All 0
   * when the company has nothing in Trucking.
   */
  async openWork(companyId: string, customerId: string): Promise<HaulierOpenWorkCounts> {
    if (!isUuid(customerId)) return { openTrips: 0, openLegs: 0, unpaidInvoices: 0, notInvoiced: 0 };
    // Loaded here, not at the top: only the Customer Database's delete check needs it, and the many
    // test suites that stand in for haulier.repository then need no stand-in for this read too.
    const { haulierOpenWorkRepository } = await import("../repositories/haulierOpenWork.repository");
    return haulierOpenWorkRepository.openWork(companyId, customerId);
  }

  /** Its trips not done and partner deliveries not done, by day: what a block would leave running (Council Outlay 16, F3). */
  async openWorkList(companyId: string, customerId: string): Promise<TruckingOpenWork[]> {
    if (!isUuid(customerId)) throw APIError.notFound("Haulier not found");
    const { haulierOpenWorkRepository } = await import("../repositories/haulierOpenWork.repository");
    return (await haulierOpenWorkRepository.openWorkOf(companyId, [customerId])).map(openWorkShown);
  }

  // ---- approval with the certificates (Owl Council 3, D17, H5) --------------------------------------

  /**
   * Any user: attaches the insurance certificate, the licence or the ADR certificate (a PDF or a photo, 10 MB) to the
   * haulier's saved profile; a manager approves the profile with them.
   */
  async addCertificate(companyId: string, userId: string, customerId: string, input: { kind: unknown; fileName: unknown; fileBase64: unknown }): Promise<HaulierDetail> {
    const kind = input.kind as HaulierCertificateKind;
    if (!(kind in CERTIFICATE_LABELS)) throw APIError.invalidArgument("The certificate must be INSURANCE, LICENCE or ADR");
    const company = await this.company(customerId);
    const stored = await haulierRepository.find(companyId, customerId);
    if (!stored) throw APIError.failedPrecondition("Save the haulier's profile first, then attach its certificates");
    const file = checkUpload(input.fileName, input.fileBase64, true);
    const key = `${companyId}/haulier-certificates/${randomUUID()}`;
    const bucket = await certificateBucket();
    await bucket.upload(key, file.bytes, { contentType: file.contentType });
    const by = await userName(userId);
    const certificate = {
      id: randomUUID(),
      kind,
      fileName: file.fileName,
      contentType: file.contentType,
      sizeBytes: file.bytes.length,
      sha256: file.sha256,
      storageKey: key,
      uploadedAt: new Date().toISOString(),
      uploadedBy: by,
      uploadedByUserId: userId || null,
    };
    const saved = await haulierRepository.save(
      companyId,
      customerId,
      stored.profile.version,
      { ...profileValues(toProfile(stored)), certificates: [...(stored.profile.certificates ?? []), certificate] },
      null,
      {
        kind: "haulier_certificate_added",
        byUserId: userId || null,
        byName: by,
        payload: { changes: {}, summary: `${CERTIFICATE_LABELS[kind][0]!.toUpperCase()}${CERTIFICATE_LABELS[kind].slice(1)} attached: ${file.fileName}`, facts: { certificateId: certificate.id, kind } },
      },
    );
    if (!saved) {
      await bucket.remove(key).catch(() => undefined);
      throw APIError.aborted(HAULIER_CONFLICT);
    }
    return await this.detail(company, await haulierRepository.find(companyId, customerId));
  }

  /** A certificate's file. */
  async certificateFile(companyId: string, customerId: string, certificateId: string): Promise<FileDownload> {
    const stored = await haulierRepository.find(companyId, customerId);
    const c = (stored?.profile.certificates ?? []).find((x) => x.id === certificateId);
    if (!c) throw APIError.notFound("Certificate not found");
    const bytes = await (await certificateBucket()).download(c.storageKey);
    return { fileName: c.fileName, fileBase64: bytes.toString("base64"), contentType: servedFileType(c.contentType) };
  }

  /**
   * Manager only (Owl Council 3, D17): approves the profile as it is typed now - its insurance, licence, ADR and
   * preferred lanes then count - once each certificate it needs is on file. `version`: the version read.
   */
  async approve(companyId: string, userId: string, role: string, customerId: string, version: number): Promise<HaulierDetail> {
    requireManager(role, "approve a haulier");
    const company = await this.company(customerId);
    // A new supplier is approved as a company first (TRC-1369): until then it is in no list, and no haulier either.
    if (company.approvalStatus) throw APIError.failedPrecondition(COMPANY_NOT_APPROVED[company.approvalStatus] ?? COMPANY_NOT_APPROVED.pending!);
    const stored = await haulierRepository.find(companyId, customerId);
    if (!stored) throw APIError.failedPrecondition("Save the haulier's profile first");
    if (stored.profile.version !== version) throw APIError.aborted(HAULIER_CONFLICT);
    const cur = toProfile(stored);
    const refusal = approvalRefusal(cur);
    if (refusal) throw APIError.failedPrecondition(refusal);
    // A new haulier is screened against the sanctions lists before its first approval (Owl Council 4, F11).
    const unscreened = cur.vetted ? null : newHaulierScreeningRefusal((await screeningsOf([customerId])).get(customerId));
    if (unscreened) throw APIError.failedPrecondition(unscreened);
    // Four eyes: who prepared the profile since its last approval does not approve it (a superadmin may).
    const preparers = await this.preparers(companyId, customerId, stored);
    const own = selfApprovalRefusal(role, userId, preparers);
    if (own) throw APIError.failedPrecondition(own);
    // A changed insurance, licence or ADR is approved on its NEW certificate (Test Council S7-19).
    const renewal = renewalRefusal(cur, pendingChanges(cur.vetted, vettedOf(cur)));
    if (renewal) throw APIError.failedPrecondition(renewal);
    // With the VAT id and country it has in the Customer Database now (Test Council S7-03): its invoices are read by these.
    const vatIdentity = identityOf(company);
    const vetted = { ...vettedOf(cur), vatIdentity };
    const changed = [...pendingChanges(cur.vetted, vetted), ...(cur.vetted?.vatIdentity && !sameIdentity(cur.vetted.vatIdentity, vatIdentity) ? [VAT_IDENTITY_CHANGED] : [])];
    const by = await userName(userId);
    const lanes = vetted.preferredLanes.length;
    const saved = await haulierRepository.save(
      companyId,
      customerId,
      version,
      { ...profileValues(cur), vetted, approvedAt: new Date(), approvedByUserId: userId || null, approvedBy: by },
      null,
      {
        kind: "haulier_approved",
        byUserId: userId || null,
        byName: by,
        payload: {
          changes: {},
          summary: `Approved with its certificates${cur.vetted ? ` (changed: ${changed.join(", ") || "nothing"})` : ""}: insured to ${vetted.insuranceValidTo}, licence ${vetted.licenceUnlimited ? "unlimited" : `to ${vetted.licenceValidTo}`}${vetted.adrCapable ? ", ADR-capable" : ""}, ${lanes} preferred lane${lanes === 1 ? "" : "s"}`,
          facts: { vetted, certificates: cur.certificates.map((c) => c.id) },
          answer: answerOf(`Haulier approved · ${company.companyName}`, `/trucking/hauliers/${customerId}`, [...preparers], userId),
        },
      },
    );
    if (!saved) throw APIError.aborted(HAULIER_CONFLICT);
    return await this.detail(company, await haulierRepository.find(companyId, customerId));
  }

  /**
   * The hauliers in use a manager has still to approve, or whose changes wait for one (Council Outlay 16, step 4): the
   * list's own "not approved" and "changed since the approval", with approve()'s refusals.
   */
  async waitingForApproval(companyId: string): Promise<HaulierWaiting[]> {
    const [{ hauliers }, profiles] = await Promise.all([customers._internalHaulierList({}), haulierRepository.listWithLaneCounts(companyId)]);
    const byCustomer = new Map(profiles.map((x) => [x.profile.customerId, x.profile]));
    const waiting = hauliers.flatMap((h) => {
      const stored = byCustomer.get(h.id);
      if (!stored || !h.inUse) return [];
      const profile = withIdentityChange(toProfile({ profile: stored, lanes: [] }, false), h);
      return waitsForApproval(profile) ? [{ company: h, stored, profile }] : [];
    });
    const events = await haulierRepository.preparationEventsOf(companyId, waiting.map((w) => w.company.id));
    const screenings = await screeningsOf(waiting.filter((w) => !w.profile.vetted).map((w) => w.company.id));
    return waiting.map(({ company, stored, profile }) => {
      const own = events.filter((e) => e.customerId === company.id);
      const preparers = haulierPreparers(own, stored.approvedAt ?? null);
      // Since the first change not approved yet; what nobody here prepared (a new VAT id) has no moment of its own.
      const first = own.find((e) => e.byUserId && preparers.has(e.byUserId) && (!stored.approvedAt || e.at > stored.approvedAt));
      return {
        customerId: company.id,
        name: company.companyName,
        isNew: !profile.vetted,
        changed: profile.pendingApproval,
        missing: approvalWaitsFor(profile, screenings.get(company.id)),
        preparers: [...preparers],
        since: first ? first.at.toISOString() : null,
        refusalFor: (p) => selfApprovalRefusal(p.role, p.userId, preparers),
      };
    });
  }

  /**
   * Why the caller may not approve the haulier because they prepared it themselves, or null: the Approve button says
   * so before the manager tries. Null when no profile is saved yet (nothing to approve).
   */
  async selfApprovalCheck(companyId: string, userId: string, role: string, customerId: string): Promise<string | null> {
    requireManager(role, "approve a haulier");
    if (!isUuid(customerId)) throw APIError.notFound("Haulier not found");
    const stored = await haulierRepository.find(companyId, customerId);
    if (!stored) return null;
    return selfApprovalRefusal(role, userId, await this.preparers(companyId, customerId, stored));
  }

  /** Who saved a change of what is approved, or attached a certificate, since the haulier's last approval. */
  private async preparers(companyId: string, customerId: string, stored: StoredProfile): Promise<Set<string>> {
    return haulierPreparers(await haulierRepository.preparationEvents(companyId, customerId), stored.profile.approvedAt ?? null);
  }

  /**
   * Manager only: keeps the haulier off trips until unblocked, with the reason and its kind (Owl Council 4, K23). A block
   * for its quality or papers leaves the payment of what it has done alone; one for fraud holds it, and is lifted by
   * another manager. A haulier blocked already may be put under a fraud block: it is never free in between.
   */
  async block(companyId: string, userId: string, role: string, customerId: string, reason: string, kind: BlockKind): Promise<HaulierDetail> {
    requireManager(role, "block a haulier");
    const why = typeof reason === "string" ? reason.trim() : "";
    if (why.length < 3 || why.length > MAX_REASON) throw APIError.invalidArgument(`Give a reason for the block (3 to ${MAX_REASON} characters)`);
    if (!BLOCK_KINDS.includes(kind)) throw APIError.invalidArgument("Say why it is blocked: quality, papers or fraud");
    return this.setBlocked(companyId, userId, role, customerId, kind, why);
  }

  /** Manager only: lets a blocked haulier be used again, with the reason. */
  async unblock(companyId: string, userId: string, role: string, customerId: string, reason: string): Promise<HaulierDetail> {
    requireManager(role, "unblock a haulier");
    const why = typeof reason === "string" ? reason.trim() : "";
    // The same rule as a block and as the Unblock… dialog: 3 characters at least.
    if (why.length < 3 || why.length > MAX_REASON) throw APIError.invalidArgument(`Give a reason for lifting the block (3 to ${MAX_REASON} characters)`);
    return this.setBlocked(companyId, userId, role, customerId, null, why);
  }

  /** `blockAs`: the kind of block; null lifts it. */
  private async setBlocked(companyId: string, userId: string, role: string, customerId: string, blockAs: BlockKind | null, reason: string): Promise<HaulierDetail> {
    const blocked = blockAs !== null;
    await this.company(customerId);
    const stored = await haulierRepository.find(companyId, customerId);
    const cur = stored ? toProfile(stored) : defaultProfile(customerId);
    const toFraud = blockAs === "FRAUD" && cur.blocked && cur.blockKind !== "FRAUD";
    if (cur.blocked === blocked && !toFraud) {
      throw APIError.failedPrecondition(blocked ? "This haulier is already blocked" : "This haulier is not blocked");
    }
    const refusal = blocked ? null : unblockRefusal(role, userId, cur);
    if (refusal) throw APIError.permissionDenied(refusal);
    const by = await userName(userId);
    const block = blocked
      ? { blocked: true, blockReason: reason, blockedAt: new Date(), blockedBy: by || null, blockKind: blockAs, blockedByUserId: userId || null }
      : { blocked: false, blockReason: "", blockedAt: null, blockedBy: null, blockKind: null, blockedByUserId: null };
    const kind: TruckingEventKind = blocked ? "haulier_blocked" : "haulier_unblocked";
    const saved = await haulierRepository.save(companyId, customerId, cur.version, { ...editable(cur), ...block }, null, {
      kind,
      byUserId: userId || null,
      byName: by,
      payload: {
        changes: {
          blocked: { before: cur.blocked, after: blocked },
          blockReason: { before: cur.blockReason, after: block.blockReason },
          blockKind: { before: cur.blockKind, after: block.blockKind },
        },
        reason,
      },
    });
    if (!saved) throw APIError.aborted(HAULIER_CONFLICT);
    // Its portal users are logged out, and refused until the block is lifted - unless it still has an order to finish
    // (Council Outlay 16, D25 (c)): then the portal closes by itself once that is done (portalAuth.service portalClosed).
    if (blocked) {
      const { haulierOpenWorkRepository } = await import("../repositories/haulierOpenWork.repository");
      if (!(await haulierOpenWorkRepository.hasRunningOrder(companyId, customerId))) await portalRepository.revokeSessionsOfHaulier(companyId, customerId);
    }
    return this.get(companyId, customerId);
  }
}

export const haulierService = new HaulierService();
