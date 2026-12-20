import type { interfaces } from "@/lib/api/client";
import { addDays, businessDayOf, formatDate } from "@/lib/date";
import { formatPostcode } from "@/lib/postcode";

// Pure helpers of the Hauliers tab and the haulier page: status chip, postcodes (PSČ), expiry and
// the checks a profile must pass before it is saved.

export type HaulierStatus = interfaces.HaulierStatus;
export type HaulierIssue = interfaces.HaulierIssue;

export const EXPIRY_WARNING_DAYS = 30;

/** Text and tone of a status chip; the chip also carries an icon, so colour is never the only sign. */
export const HAULIER_STATUS_CHIP: Record<HaulierStatus, { label: string; tone: "green" | "amber" | "red"; hint: string }> = {
  ok: { label: "OK", tone: "green", hint: "Can be put on a trip" },
  warning: { label: "Warning", tone: "amber", hint: "Can be put on a trip, but something needs attention soon" },
  blocked: { label: "Blocked", tone: "red", hint: "Cannot be put on a trip until the issues are solved" },
};

/** Block issues first, then warnings, each group in the server's order. */
export function sortIssues(issues: readonly HaulierIssue[]): HaulierIssue[] {
  return [...issues.filter((i) => i.severity === "block"), ...issues.filter((i) => i.severity !== "block")];
}

// Kept in the Customer Database (Council Outlay 7, step 6b): the VAT register check and the bank
// accounts are changed on the customer's Finance tab, not on the haulier page.
const CUSTOMER_FINANCE_ISSUES: ReadonlySet<interfaces.HaulierIssueCode> = new Set(["vat_unreliable", "vat_check_due", "no_bank_account"]);

/**
 * Where an issue of the haulier is put right: the Customer Database's Finance tab for the VAT
 * register and bank account, else the haulier page (insurance, licence, blocked). Plan trip links
 * each warning there (User Council T10: "with a direct link to the field"; mock council S6-4).
 */
const SCREENING_ISSUES: ReadonlySet<interfaces.HaulierIssueCode> = new Set(["screening_match", "screening_possible_match", "not_screened", "screening_due"]);

export function issueFixHref(customerId: string, code: interfaces.HaulierIssueCode): string {
  const id = encodeURIComponent(customerId);
  // The sanctions screening is kept in the Customer Database, on the company's overview (Owl Council 3, C7).
  if (SCREENING_ISSUES.has(code)) return `/customers/${id}`;
  return CUSTOMER_FINANCE_ISSUES.has(code) ? `/customers/${id}?tab=finance` : `/trucking/hauliers/${id}`;
}

/**
 * "Carrier liability insurance expired … +2": the first issue (block first), how many more, and all of
 * them for the tooltip — blocking issues before warnings, as in the column.
 */
export function issueSummary(issues: readonly HaulierIssue[]): { first: string; more: number; all: string } | null {
  const sorted = sortIssues(issues);
  if (!sorted.length) return null;
  return { first: sorted[0]!.message, more: sorted.length - 1, all: sorted.map((i) => i.message).join(" · ") };
}

/** A Czech postcode as shown: "110 00"; anything not 5 digits stays as typed. */
export function formatPsc(psc: string): string {
  return formatPostcode(psc);
}

/** What is typed into a postcode field, kept to its digits (at most 5): "110 00" → "11000". */
export function pscDigits(input: string): string {
  return input.replace(/\D/g, "").slice(0, 5);
}

export const isValidPsc = (psc: string) => /^\d{5}$/.test(psc);

/** Why a postcode range cannot be saved, or null when it can. */
export function pscRangeProblem(from: string, to: string): string | null {
  if (!isValidPsc(from) || !isValidPsc(to)) return "postcodes have 5 digits";
  if (from > to) return "“from” must not be after “to”";
  return null;
}

/** A date (YYYY-MM-DD) from today up to `days` days ahead; past or missing dates are not "expiring". */
export function expiresWithin(date: string | null | undefined, today: string, days = EXPIRY_WARNING_DAYS): boolean {
  if (!date) return false;
  return date >= today && date <= addDays(today, days);
}

/** Quick filters of the Hauliers tab. */
export type HaulierChipId = "attention" | "waiting" | "notReady" | "notScreened" | "blocked" | "expiring" | "adr" | "noProfile";

const hasIssue = (h: interfaces.HaulierListItem, code: interfaces.HaulierIssueCode) => h.issues.some((i) => i.code === code);

export const HAULIER_CHIPS: { id: HaulierChipId; label: string; hint: string; danger?: boolean; match: (h: interfaces.HaulierListItem, today: string) => boolean }[] = [
  { id: "attention", label: "Needs attention", hint: "Blocked or with a warning", danger: true, match: (h) => h.status !== "ok" },
  // "Blocked" and "Expiring" are counted on Trucking → Managers by the same rules (apps/api trucking/lib/managersCockpit haulierFigures).
  {
    id: "waiting",
    label: "Waiting for approval",
    hint: "A profile, or a change to one, that a manager has not approved",
    match: (h) => hasIssue(h, "pending_approval") || (h.hasProfile && hasIssue(h, "not_approved")),
  },
  // The Cockpit's "Not ready to approve" counts by the same rule, worked out on the server (apps/api haulier.service approvalWaitsFor).
  {
    id: "notReady",
    label: "Not ready to approve",
    hint: "Waits for a manager's approval, but a paper or the sanctions screening is missing first",
    match: (h) => !!h.approvalWaitsFor,
  },
  {
    id: "notScreened",
    label: "Not screened",
    hint: "In use, and never screened against the sanctions lists or not for a year",
    // Counted on Trucking → Managers → Hauliers and prices by the same rule (apps/api managersHauliers.service notScreened).
    match: (h) => h.inUse && (hasIssue(h, "not_screened") || hasIssue(h, "screening_due")),
  },
  { id: "blocked", label: "Blocked by a manager", hint: "A manager blocked it: no new trip or order until unblocked", match: (h) => hasIssue(h, "blocked") },
  {
    id: "expiring",
    label: `Expiring in ${EXPIRY_WARNING_DAYS} days`,
    hint: `Insurance or licence ends within ${EXPIRY_WARNING_DAYS} days`,
    match: (h, today) => expiresWithin(h.insuranceValidTo, today) || expiresWithin(h.licenceValidTo, today),
  },
  { id: "adr", label: "ADR capable", hint: "Can carry dangerous goods (ADR)", match: (h) => h.adrCapable },
  { id: "noProfile", label: "No profile", hint: "Haulier in the Customer Database without a Trucking profile yet", match: (h) => !h.hasProfile },
];

export const LANE_KIND_LABELS: Record<interfaces.LaneServiceKind, string> = {
  ANY: "Any",
  LTL: "LTL",
  FTL: "FTL",
  LINEHAUL: "Line haul",
};

export const COST_SPLIT_LABELS: Record<interfaces.CostSplitBasis, string> = {
  chargeable_weight: "Chargeable weight",
  ldm: "LDM",
  pallet_places: "Pallet places",
};

export const CURRENCIES = ["CZK", "EUR"] as const;

/** A preferred lane being edited: `key` tells rows apart, `id` is there once it is saved. */
export interface LaneDraft {
  key: string;
  id?: string;
  originPostcodeFrom: string;
  originPostcodeTo: string;
  destPostcodeFrom: string;
  destPostcodeTo: string;
  serviceKind: interfaces.LaneServiceKind;
  note: string;
}

export interface ProfileDraftChecks {
  insuranceLimit: number | null;
  paymentDays: number;
  preferredLanes: readonly LaneDraft[];
}

/** Why a profile cannot be saved yet, one line per problem. */
export function profileProblems(draft: ProfileDraftChecks): string[] {
  const out: string[] = [];
  if (draft.insuranceLimit != null && draft.insuranceLimit < 0) out.push("Insurance limit cannot be negative");
  if (!Number.isInteger(draft.paymentDays) || draft.paymentDays < 0) out.push("Payment days must be a whole number, 0 or more");
  draft.preferredLanes.forEach((l, i) => {
    const origin = pscRangeProblem(l.originPostcodeFrom, l.originPostcodeTo);
    const dest = pscRangeProblem(l.destPostcodeFrom, l.destPostcodeTo);
    if (origin) out.push(`Lane ${i + 1} origin: ${origin}`);
    if (dest) out.push(`Lane ${i + 1} destination: ${dest}`);
  });
  return out;
}

// ---- approval with the certificates (Owl Council 3, D17, H5) ---------------------------------------

export type HaulierCertificateKind = interfaces.HaulierCertificateKind;

export const CERTIFICATE_LABELS: Record<HaulierCertificateKind, string> = {
  INSURANCE: "Insurance certificate",
  LICENCE: "Road transport licence (koncese)",
  ADR: "ADR certificate",
};

/** A certificate as a sentence names it: "the insurance certificate", "the ADR certificate". */
const certificateName = (kind: HaulierCertificateKind) => (kind === "ADR" ? "ADR certificate" : CERTIFICATE_LABELS[kind].toLowerCase());

/** The certificates a profile needs on file for its approval: insurance and licence, ADR when it is ADR-capable. */
export const neededCertificates = (p: Pick<interfaces.HaulierProfile, "adrCapable">): HaulierCertificateKind[] =>
  p.adrCapable ? ["INSURANCE", "LICENCE", "ADR"] : ["INSURANCE", "LICENCE"];

/** The newest certificate of each kind on file. */
export function latestCertificates(certificates: readonly interfaces.HaulierCertificateItem[]): Partial<Record<HaulierCertificateKind, interfaces.HaulierCertificateItem>> {
  const out: Partial<Record<HaulierCertificateKind, interfaces.HaulierCertificateItem>> = {};
  for (const c of certificates) if (!out[c.kind] || out[c.kind]!.uploadedAt < c.uploadedAt) out[c.kind] = c;
  return out;
}

/**
 * Why a CHANGED insurance, licence or ADR cannot be approved yet, or null (the server's renewalRefusal, Test Council
 * S7-19): its certificate must have been attached after the last approval - the one on file is of what was approved.
 */
export function renewalProblem(p: Pick<interfaces.HaulierProfile, "approval" | "certificates" | "adrCapable" | "pendingApproval">): string | null {
  if (!p.approval) return null;
  const since = Date.parse(p.approval.at);
  const kinds: HaulierCertificateKind[] = [
    ...(p.pendingApproval.includes("insurance") ? (["INSURANCE"] as const) : []),
    ...(p.pendingApproval.includes("licence") ? (["LICENCE"] as const) : []),
    ...(p.pendingApproval.includes("ADR") && p.adrCapable ? (["ADR"] as const) : []),
  ];
  const stale = kinds.filter((kind) => !p.certificates.some((c) => c.kind === kind && Date.parse(c.uploadedAt) > since));
  if (!stale.length) return null;
  return `Changed since the approval of ${formatDate(businessDayOf(p.approval.at))}: attach the new ${stale.map(certificateName).join(", ")} first — the one on file is from before the change`;
}

/**
 * Why a manager cannot approve the saved profile now, or null (the server's approvalRefusal, then its renewalRefusal):
 * not a manager, unsaved changes (it approves what is saved), insurance and licence not filled in, a certificate it
 * needs missing, or a changed insurance, licence or ADR without its new certificate.
 */
/** `selfApproval`: the server's word when the manager prepared the profile since its last approval (four eyes). */
export function approvalProblem(p: interfaces.HaulierProfile, opts: { manager: boolean; dirty: boolean; selfApproval?: string | null; companyApproval?: string; issues?: readonly interfaces.HaulierIssue[] }): string | null {
  if (!opts.manager) return "Only a manager approves a haulier";
  if (opts.companyApproval) return companyApprovalText(opts.companyApproval);
  if (p.version === 0) return "Save the profile first";
  if (opts.dirty) return "Save your changes first: the approval is of the profile as saved";
  const missing: string[] = [];
  if (!p.insuranceValidTo || p.insuranceLimit === null) missing.push("the insurance's limit and end date");
  if (!p.licenceNo || (!p.licenceUnlimited && !p.licenceValidTo)) missing.push("the licence number and its end date (or unlimited)");
  for (const kind of neededCertificates(p)) if (!p.certificates.some((c) => c.kind === kind)) missing.push(`the ${certificateName(kind)}`);
  if (missing.length) return `Before it is approved: ${missing.join(", ")}`;
  // A new haulier is screened before its first approval, as the server asks (Owl Council 4, F11).
  const screening = p.vetted ? null : opts.issues?.find((i) => SCREENING_ISSUES.has(i.code) || i.code === "screening_unread");
  if (screening) return `Before it is approved: ${screening.message}`;
  if (p.vetted && !p.pendingApproval.length) return "Approved as it is: nothing changed since";
  if (opts.selfApproval) return opts.selfApproval;
  return renewalProblem(p);
}

/** Why a company not approved in the Customer Database (Sales → Managers → Company approval) is no haulier yet; "" once it is. */
export function companyApprovalText(status: string): string {
  if (!status) return "";
  return status === "declined"
    ? "The company was declined in Company approval (Sales → Managers): it cannot be approved as a haulier"
    : "The company still waits in Company approval (Sales → Managers): a manager approves it there first";
}

/** Where the approval stands, in a line. */
export function approvalText(p: Pick<interfaces.HaulierProfile, "approval" | "pendingApproval">): string {
  if (!p.approval) return "Not approved yet: insurance, licence, ADR and preferred lanes count once a manager approves them with their certificates.";
  const who = p.approval.legacy ? "Taken as approved when the approval step came in" : `Approved by ${p.approval.by}`;
  return p.pendingApproval.length ? `${who}. Changed since (${p.pendingApproval.join(", ")}): a change for the worse counts at once, one for the better once a manager approves it.` : `${who}.`;
}
