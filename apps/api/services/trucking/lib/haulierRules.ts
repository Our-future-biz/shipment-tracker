import { APIError } from "encore.dev/api";
import { addDays, businessDay, isRealYmd } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import { formatDay } from "./format";
import { normaliseBankAccount } from "./bankAccount";
import type {
  BlockKind,
  HaulierCertificateKind,
  HaulierIssue,
  HaulierProfile,
  HaulierProfileInput,
  HaulierStatus,
  PreferredLaneInput,
  VettedFields,
} from "../interfaces/interfaces";
import { HAULIER_WARN_DAYS } from "./managersLimits";

// Haulier profile rules: what a new profile starts with, the checks a save must pass, and the
// issues (computed on read) that decide whether a haulier may be put on a trip.

/** Days ahead in which an expiring insurance or licence is warned about, and after which a VAT check is due again. */
export const WARN_DAYS = HAULIER_WARN_DAYS;
export const CURRENCIES = ["CZK", "EUR"] as const;
const MAX_LANES = 200;
// As many as the VAT register publishes for a large firm (65 seen; Customer Database takes the same 200).
const MAX_BANK_ACCOUNTS = 200;

/**
 * The published bank accounts as saved: each normalised (lib/bankAccount.ts), each once, at most
 * 200; throws invalid_argument naming the account that is not a Czech account or an IBAN.
 */
export function cleanBankAccounts(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [];
  const out: string[] = [];
  list.forEach((raw, i) => {
    if (typeof raw === "string" && !raw.trim()) return;
    const account = normaliseBankAccount(raw);
    if (!account) throw bad(`Bank account ${i + 1} ("${String(raw).trim().slice(0, 40)}") is not a valid Czech account (prefix-number/bank) or IBAN`);
    if (!out.includes(account)) out.push(account);
  });
  if (out.length > MAX_BANK_ACCOUNTS) throw bad(`At most ${MAX_BANK_ACCOUNTS} published bank accounts are allowed`);
  return out;
}

/** A profile that is not saved yet (version 0). */
export const defaultProfile = (customerId: string): HaulierProfile => ({
  customerId,
  insurer: "",
  insurancePolicyNo: "",
  insuranceLimit: null,
  insuranceCurrency: "EUR",
  insuranceValidTo: null,
  licenceNo: "",
  licenceValidTo: null,
  licenceUnlimited: true,
  adrCapable: false,
  vehicleTypes: [],
  paymentDays: 30,
  currency: "CZK",
  vatUnreliable: false,
  bankAccountPublished: false,
  vatCheckedAt: null,
  bankAccounts: [],
  bankAccountsChangedAt: null,
  bankAccountsChangedBy: null,
  bankAccountsChangedByUserId: null,
  bankAccountsConfirmation: "",
  bankAccountsConfirmedBy: "",
  bankChangeHoldUntil: null,
  costSplitBasis: "chargeable_weight",
  blocked: false,
  blockReason: "",
  blockedAt: null,
  blockedBy: null,
  blockKind: null,
  blockedByUserId: null,
  notes: "",
  preferredLanes: [],
  vetted: null,
  approval: null,
  pendingApproval: [],
  certificates: [],
  version: 0,
});

export { formatDay };

// ---- approval with the certificates (Owl Council 3, D17, H5) ---------------------------------------

/** Who approved a profile that stood before the approval step: it was taken as approved as it was. */
export const LEGACY_APPROVER = "Before the approval step";

export const CERTIFICATE_LABELS: Record<HaulierCertificateKind, string> = {
  INSURANCE: "insurance certificate",
  LICENCE: "road transport licence (koncese)",
  ADR: "ADR certificate",
};

/** The approved fields of a profile as they are typed now. */
export function vettedOf(p: Pick<HaulierProfile, keyof Omit<VettedFields, "preferredLanes" | "vatIdentity">> & { preferredLanes: PreferredLaneInput[] }): VettedFields {
  return {
    insurer: p.insurer,
    insurancePolicyNo: p.insurancePolicyNo,
    insuranceLimit: p.insuranceLimit,
    insuranceCurrency: p.insuranceCurrency,
    insuranceValidTo: p.insuranceValidTo,
    licenceNo: p.licenceNo,
    licenceValidTo: p.licenceUnlimited ? null : p.licenceValidTo,
    licenceUnlimited: p.licenceUnlimited,
    adrCapable: p.adrCapable,
    preferredLanes: p.preferredLanes.map((l) => ({
      originPostcodeFrom: l.originPostcodeFrom,
      originPostcodeTo: l.originPostcodeTo,
      destPostcodeFrom: l.destPostcodeFrom,
      destPostcodeTo: l.destPostcodeTo,
      serviceKind: l.serviceKind,
      note: l.note ?? "",
    })),
  };
}

/** Nothing approved: what a profile counts as until a manager approves it. */
export const NOTHING_VETTED: VettedFields = {
  insurer: "",
  insurancePolicyNo: "",
  insuranceLimit: null,
  insuranceCurrency: "EUR",
  insuranceValidTo: null,
  licenceNo: "",
  licenceValidTo: null,
  licenceUnlimited: false,
  adrCapable: false,
  preferredLanes: [],
};

/** Where a lane runs and for which service, its note left out. */
const laneWhere = (l: VettedFields["preferredLanes"][number]) => [l.originPostcodeFrom, l.originPostcodeTo, l.destPostcodeFrom, l.destPostcodeTo, l.serviceKind].join("|");
// A lane's note is our own remark, nothing a manager vouches for: changed alone it asks for no new approval (TRC-3056).
const sameLanes = (a: VettedFields["preferredLanes"], b: VettedFields["preferredLanes"]) => {
  const x = a.map(laneWhere).sort();
  const y = b.map(laneWhere).sort();
  return x.length === y.length && x.every((k, i) => k === y[i]);
};
const num = (v: number | null) => (v === null || v === undefined ? null : Math.round(Number(v) * 100) / 100);

/** What the haulier page says changed when the VAT id or country is no longer the one it was approved with (Test Council S7-03). */
export const VAT_IDENTITY_CHANGED = "VAT id or country";
/**
 * What it says of a haulier approved before the VAT id and country were kept with the approval (Review 3, minor 9):
 * until a manager approves it again nothing holds its invoices when they are changed - so it shows as waiting, on the
 * haulier, the hauliers list and "Ready for the go".
 */
export const VAT_IDENTITY_NOT_KEPT = "VAT id and country: not kept with the approval yet, approve again";

/** What changed (in words) between what was approved and what is typed now; [] when nothing did. */
export function pendingChanges(approved: VettedFields | null, now: VettedFields): string[] {
  const was = approved ?? NOTHING_VETTED;
  const out: string[] = [];
  if (was.insurer !== now.insurer || was.insurancePolicyNo !== now.insurancePolicyNo || num(was.insuranceLimit) !== num(now.insuranceLimit) || was.insuranceCurrency !== now.insuranceCurrency || was.insuranceValidTo !== now.insuranceValidTo) {
    out.push("insurance");
  }
  if (was.licenceNo !== now.licenceNo || was.licenceUnlimited !== now.licenceUnlimited || (was.licenceValidTo ?? null) !== (now.licenceValidTo ?? null)) out.push("licence");
  if (was.adrCapable !== now.adrCapable) out.push("ADR");
  if (!sameLanes(was.preferredLanes, now.preferredLanes)) out.push("preferred lanes");
  return out;
}

/** A cargo cover: the insurance limit and its currency. */
export interface CoverLimit {
  amount: number | null;
  currency: VettedFields["insuranceCurrency"];
}

/**
 * The lower of the approved and the typed cover (Test Council S7-06). None on either side is none. In
 * two currencies they are compared in CZK at `eurRate`; with no rate nobody can tell which is lower,
 * and the EUR one is answered - the cover check then says there is no rate instead of trusting either.
 */
export function lowerCover(approved: CoverLimit, typed: CoverLimit, eurRate: number | null): CoverLimit {
  if (approved.amount === null || typed.amount === null) return { amount: null, currency: approved.currency };
  if (approved.currency === typed.currency) return typed.amount < approved.amount ? typed : approved;
  if (!eurRate) return approved.currency === "EUR" ? approved : typed;
  const czk = (c: CoverLimit) => (c.currency === "EUR" ? (c.amount ?? 0) * eurRate : (c.amount ?? 0));
  return czk(typed) < czk(approved) ? typed : approved;
}

const earlierDay = (a: string | null, b: string | null): string | null => (a === null || b === null ? null : a < b ? a : b);

/**
 * The profile as its rules read it (Owl Council 3, D17, H5): insurance, licence, ADR and preferred lanes as a manager
 * approved them - a change for the better typed since waits for a manager. Nothing approved: none of them counts.
 *
 * A change for the worse counts at once, without an approval or a certificate (Test Council S7-06): field by field
 * the stricter of the approved and the typed value is taken - the earlier insurance end date, the lower cover, the
 * earlier licence end date (unlimited only when both say so), ADR only when both say so; an insurance or a licence
 * someone cleared counts as none. A dispatcher who learns that a policy was cancelled or an ADR driver left types it
 * in, and the haulier is kept off trips and ADR orders from that moment, not from a manager's next approval.
 * `eurRate` (CZK for 1 EUR) is needed only where the cover's amount is compared: without it a cover typed in another
 * currency than the approved one cannot be ranked (lowerCover).
 */
export function vettedProfile(p: HaulierProfile, eurRate: number | null = null): HaulierProfile {
  if (!p.vetted) return { ...p, ...NOTHING_VETTED, preferredLanes: [] };
  // The VAT identity kept with the approval is the invoices' to read (haulierInvoiceRules), not a field of the profile.
  const { vatIdentity: _identity, ...v } = p.vetted;
  const cover = lowerCover({ amount: v.insuranceLimit, currency: v.insuranceCurrency }, { amount: p.insuranceLimit ?? null, currency: p.insuranceCurrency }, eurRate);
  // The licence's end: none while both are unlimited; else the earliest end date given, and a limited one without a date has none.
  const licenceUnlimited = v.licenceUnlimited && p.licenceUnlimited === true;
  const ends = [...(v.licenceUnlimited ? [] : [v.licenceValidTo ?? null]), ...(p.licenceUnlimited === true ? [] : [p.licenceValidTo || null])];
  return {
    ...p,
    ...v,
    insuranceLimit: cover.amount,
    insuranceCurrency: cover.currency,
    insuranceValidTo: earlierDay(v.insuranceValidTo, p.insuranceValidTo || null),
    licenceNo: p.licenceNo ? v.licenceNo : "",
    licenceUnlimited,
    licenceValidTo: licenceUnlimited ? null : ends.reduce<string | null>((a, b) => earlierDay(a, b), ends[0] ?? null),
    // A profile taken as approved when the approval step came in kept its ADR tick with nothing behind
    // it (Test Council S10-12): for ADR it counts once the ADR certificate is on file, or a manager approves it.
    adrCapable: v.adrCapable && p.adrCapable === true && (!p.approval?.legacy || (p.certificates ?? []).some((x) => x.kind === "ADR")),
    // An approved lane counts only while it is still typed: one removed or changed since is a change for the worse
    // and counts at once (TRC-1841); a lane added or changed waits for a manager.
    preferredLanes: v.preferredLanes
      .map((l, i) => ({ id: `vetted-${i}`, ...l, typed: (p.preferredLanes ?? []).find((t) => laneWhere(t) === laneWhere(l)) }))
      .flatMap(({ typed, ...l }) => (typed ? [{ ...l, note: typed.note ?? "" }] : [])),
  };
}

/** The certificates a profile needs on file to be approved as it is typed: insurance and licence, ADR when it says ADR-capable. */
export const neededCertificates = (p: Pick<HaulierProfile, "adrCapable">): HaulierCertificateKind[] => (p.adrCapable ? ["INSURANCE", "LICENCE", "ADR"] : ["INSURANCE", "LICENCE"]);

/**
 * Why a manager cannot approve the profile as it is typed now, or null: insurance and licence filled in, and each
 * certificate it needs on file (Owl Council 3, D17).
 */
export function approvalRefusal(p: Pick<HaulierProfile, "insuranceValidTo" | "insuranceLimit" | "licenceNo" | "licenceUnlimited" | "licenceValidTo" | "adrCapable" | "certificates">): string | null {
  const missing: string[] = [];
  if (!p.insuranceValidTo || p.insuranceLimit === null) missing.push("the insurance's limit and end date");
  if (!p.licenceNo || (!p.licenceUnlimited && !p.licenceValidTo)) missing.push("the licence number and its end date (or unlimited)");
  for (const kind of neededCertificates(p)) if (!p.certificates.some((c) => c.kind === kind)) missing.push(`the ${CERTIFICATE_LABELS[kind]}`);
  return missing.length ? `Before a manager approves the haulier: ${missing.join(", ")}` : null;
}

/** The approval's own issues: never approved (kept off trips), changes waiting, a certificate missing from an older approval. */
export function approvalIssues(p: HaulierProfile): HaulierIssue[] {
  if (!p.vetted) return [block("not_approved", "Not approved by a manager yet: insurance, licence, ADR and preferred lanes count once a manager approves them with their certificates")];
  const out: HaulierIssue[] = [];
  if (p.pendingApproval.length) {
    // What a change for the worse does is said by its own issue (expired, missing); this line says why a better value does not count yet (Test Council S7-06).
    out.push(warn("pending_approval", `Changed since the approval (${p.pendingApproval.join(", ")}): a change for the worse counts at once, one for the better once a manager approves it`));
  }
  const vettedAdr = p.vetted.adrCapable;
  const missing = (vettedAdr ? (["INSURANCE", "LICENCE", "ADR"] as const) : (["INSURANCE", "LICENCE"] as const)).filter((k) => !p.certificates.some((c) => c.kind === k));
  if (missing.length) out.push(warn("missing_certificate", `No ${missing.map((k) => CERTIFICATE_LABELS[k]).join(", ")} on file`));
  return out;
}

export const BLOCK_KINDS: readonly BlockKind[] = ["QUALITY", "PAPERS", "FRAUD"];
export const BLOCK_KIND_LABEL: Readonly<Record<BlockKind, string>> = { QUALITY: "quality", PAPERS: "papers", FRAUD: "fraud" };

/** Why this manager may not lift the block, or null: one for fraud is lifted by another than who set it (Owl Council 4, K23). A superadmin may, so a company with a single manager is not stuck. */
export const unblockRefusal = (role: string, userId: string, p: Pick<HaulierProfile, "blockKind" | "blockedByUserId">): string | null =>
  role !== "superadmin" && p.blockKind === "FRAUD" && !!userId && p.blockedByUserId === userId ? "You blocked this haulier for fraud: another manager lifts the block" : null;

const block = (code: HaulierIssue["code"], message: string): HaulierIssue => ({ code, severity: "block", message });
const warn = (code: HaulierIssue["code"], message: string): HaulierIssue => ({ code, severity: "warn", message });

/** Issues of a haulier with no profile yet: it cannot be used until insurance and licence are on file. */
export const NO_PROFILE_ISSUES: HaulierIssue[] = [
  block("missing_insurance", "No carrier liability insurance on file"),
  block("missing_licence", "No road transport licence on file"),
];

/**
 * What stands in the way of using the haulier on `today` (a Prague business day, YYYY-MM-DD).
 * Block issues keep it off trips; warn issues are shown but do not.
 */
/**
 * `registerApplies`: whether the Czech VAT register's rules apply to the haulier - false for one a manager approved
 * as from abroad or without a Czech VAT id (Test Council S7-10). Such a haulier is not in the register: "never
 * checked" and "account not published" were said for ever, its status stayed "warning" and Ready for the go never
 * counted it. An account on file is still needed for anyone (S7-01).
 */
export function haulierIssues(p: HaulierProfile, today: string, registerApplies = true): HaulierIssue[] {
  const issues: HaulierIssue[] = [];
  const warnUntil = addDays(today, WARN_DAYS);
  if (p.blocked) issues.push(block("blocked", `Blocked${p.blockKind ? ` (${BLOCK_KIND_LABEL[p.blockKind]})` : ""}${p.blockReason ? `: ${p.blockReason}` : ""}`));

  if (!p.insuranceValidTo || p.insuranceLimit === null) {
    issues.push(block("missing_insurance", "No carrier liability insurance on file"));
  } else if (p.insuranceValidTo < today) {
    issues.push(block("insurance_expired", `Carrier liability insurance expired on ${formatDay(p.insuranceValidTo)}`));
  } else if (p.insuranceValidTo <= warnUntil) {
    issues.push(warn("insurance_expiring", `Carrier liability insurance expires on ${formatDay(p.insuranceValidTo)}`));
  }

  if (!p.licenceNo) {
    issues.push(block("missing_licence", "No road transport licence on file"));
  } else if (!p.licenceUnlimited && !p.licenceValidTo) {
    issues.push(block("missing_licence", "The road transport licence has no end date (mark it unlimited if it has none)"));
  } else if (!p.licenceUnlimited && p.licenceValidTo && p.licenceValidTo < today) {
    issues.push(block("licence_expired", `Road transport licence expired on ${formatDay(p.licenceValidTo)}`));
  } else if (!p.licenceUnlimited && p.licenceValidTo && p.licenceValidTo <= warnUntil) {
    issues.push(warn("licence_expiring", `Road transport licence expires on ${formatDay(p.licenceValidTo)}`));
  }

  if (p.vatUnreliable) issues.push(block("vat_unreliable", "Listed as an unreliable VAT payer"));
  if (!registerApplies) {
    // Not in the Czech register: nothing to check there, and no account is "published".
  } else if (!p.vatCheckedAt) {
    issues.push(warn("vat_check_due", "The VAT register has never been checked"));
  } else if (p.vatCheckedAt < addDays(today, -WARN_DAYS)) {
    issues.push(warn("vat_check_due", `The VAT register was last checked on ${formatDay(p.vatCheckedAt)}`));
  }
  // Payment is never approved into an account not published in the VAT register
  // (haulierInvoiceRules.ts invoiceBlockReasons). Said here already (T10) so the hauliers list,
  // the haulier page and Plan trip warn before the trip; transport is never held up, only payment.
  if (!(p.bankAccounts ?? []).length) {
    issues.push(warn("no_bank_account", "No bank account on file — its invoices will be blocked"));
  } else if (registerApplies && !p.bankAccountPublished) {
    issues.push(warn("no_bank_account", "The bank account is not marked as published in the VAT register — its invoices will be blocked"));
  }
  return issues;
}

/**
 * Why a manager cannot approve a CHANGED insurance, licence or ADR yet, or null (Test Council S7-19): the certificate of
 * what changed must have been attached since the last approval - a renewed insurance was approved on last year's
 * certificate, because any certificate of the kind ever attached was enough. `changed`: pendingChanges' words.
 */
export function renewalRefusal(p: Pick<HaulierProfile, "approval" | "certificates" | "adrCapable">, changed: readonly string[]): string | null {
  if (!p.approval) return null;
  const since = p.approval.at;
  const kinds: HaulierCertificateKind[] = [
    ...(changed.includes("insurance") ? (["INSURANCE"] as const) : []),
    ...(changed.includes("licence") ? (["LICENCE"] as const) : []),
    ...(changed.includes("ADR") && p.adrCapable ? (["ADR"] as const) : []),
  ];
  const stale = kinds.filter((kind) => !p.certificates.some((c) => c.kind === kind && c.uploadedAt > since));
  if (!stale.length) return null;
  return `Changed since the approval of ${formatDay(businessDay(new Date(since)))}: attach the new ${stale.map((k) => CERTIFICATE_LABELS[k]).join(", ")} first — the one on file is from before the change`;
}

/**
 * The profile fields a manager approves that a save of the profile changes (VettedFields but the VAT identity): a save
 * that changed one of them prepared the approval. The VAT identity is changed in the Customer Database, not here, so
 * it names no preparer: a manager who changed the DIČ there may approve the haulier on it, as the four eyes cover
 * only what Trucking's own saves prepared.
 */
const APPROVED_FIELDS = [
  "insurer",
  "insurancePolicyNo",
  "insuranceLimit",
  "insuranceCurrency",
  "insuranceValidTo",
  "licenceNo",
  "licenceValidTo",
  "licenceUnlimited",
  "adrCapable",
  "preferredLanes",
] as const;

/** A haulier event as the four-eyes check reads it, oldest first. */
export interface HaulierPreparationEvent {
  kind: string;
  byUserId: string | null;
  /** payload.changes: the fields the save changed */
  changes: Record<string, unknown> | null | undefined;
  at: Date;
}

/**
 * Who prepared what a manager approves now (four eyes, as a buy price raised or an invoice above the limit): each
 * user who, since the last approval, saved a change of the insurance, licence, ADR or preferred lanes, or attached a
 * certificate. A copy of the Customer Database's terms changes none of these and prepares nothing. `legacyApprovedAt`:
 * the approval of a profile approved before approvals were written as events (none of them then).
 */
export function haulierPreparers(events: readonly HaulierPreparationEvent[], legacyApprovedAt: Date | null): Set<string> {
  const lastApproval = events.reduce<Date | null>((at, e) => (e.kind === "haulier_approved" && (!at || e.at > at) ? e.at : at), null) ?? legacyApprovedAt;
  const out = new Set<string>();
  for (const e of events) {
    if (!e.byUserId || (lastApproval && e.at <= lastApproval)) continue;
    const prepared =
      e.kind === "haulier_certificate_added" ||
      ((e.kind === "profile_created" || e.kind === "profile_updated") && APPROVED_FIELDS.some((f) => f in (e.changes ?? {})));
    if (prepared) out.add(e.byUserId);
  }
  return out;
}

export const SELF_APPROVAL_REFUSAL =
  "You prepared this profile since its last approval (changed its insurance, licence, ADR or preferred lanes, or attached a certificate): another manager approves it";

/**
 * Why this caller may not approve the haulier, or null: a manager or admin never approves what they prepared
 * themselves. A superadmin may, so a company with a single manager is not stuck.
 */
export function selfApprovalRefusal(role: string, userId: string, preparers: ReadonlySet<string>): string | null {
  if (role === "superadmin") return null;
  return preparers.has(userId) ? SELF_APPROVAL_REFUSAL : null;
}

/**
 * What stops a haulier from taking the order at its Confirm (Owl Council 4, F5, K2): every reason Plan and Send refuse it
 * for, its papers as they are today. A block and a sanctions hit have their own way out and are refused beside this.
 */
export const confirmStops = (issues: readonly HaulierIssue[]): HaulierIssue[] =>
  issues.filter((i) => i.severity === "block" && i.code !== "blocked" && i.code !== "screening_match" && i.code !== "screening_possible_match");

export function haulierStatus(issues: HaulierIssue[]): HaulierStatus {
  if (issues.some((i) => i.severity === "block")) return "blocked";
  if (issues.length) return "warning";
  return "ok";
}

const bad = (message: string) => APIError.invalidArgument(message);

const text = (v: unknown, what: string, max: number): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw bad(`${what} can be at most ${max} characters long`);
  return s;
};

const day = (v: unknown, what: string): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !isRealYmd(v)) throw bad(`${what} must be a date like 2026-12-31`);
  return v;
};

const isCurrency = (c: string): c is (typeof CURRENCIES)[number] => (CURRENCIES as readonly string[]).includes(c);
const currency = (v: unknown, what: string): (typeof CURRENCIES)[number] => {
  const c = typeof v === "string" ? v.trim().toUpperCase() : "";
  if (!isCurrency(c)) throw bad(`${what} must be CZK or EUR`);
  return c;
};

/** A CZ postcode (PSČ) as stored: 5 digits, no space ("110 00" → "11000"); null when it is not one. */
export const normaliseCzPostcode = (v: unknown): string | null => {
  const digits = typeof v === "string" ? v.replace(/\s+/g, "") : "";
  return /^\d{5}$/.test(digits) ? digits : null;
};

/** A lane as saved; throws invalid_argument naming the lane (1-based) and what is wrong. */
export function cleanLane(lane: PreferredLaneInput, n: number): PreferredLaneInput {
  const postcode = (v: unknown, what: string) => {
    const p = normaliseCzPostcode(v);
    if (!p) throw bad(`Lane ${n}: the ${what} postcode must be 5 digits, like 110 00`);
    return p;
  };
  const originPostcodeFrom = postcode(lane.originPostcodeFrom, "origin from");
  const originPostcodeTo = postcode(lane.originPostcodeTo, "origin to");
  const destPostcodeFrom = postcode(lane.destPostcodeFrom, "destination from");
  const destPostcodeTo = postcode(lane.destPostcodeTo, "destination to");
  if (originPostcodeFrom > originPostcodeTo) throw bad(`Lane ${n}: the origin postcode range must run from the lower to the higher postcode`);
  if (destPostcodeFrom > destPostcodeTo) throw bad(`Lane ${n}: the destination postcode range must run from the lower to the higher postcode`);
  if (!["ANY", "LTL", "FTL", "LINEHAUL"].includes(lane.serviceKind)) throw bad(`Lane ${n}: the kind of service must be ANY, LTL, FTL or LINEHAUL`);
  const id = lane.id ? String(lane.id) : undefined;
  if (id !== undefined && !isUuid(id)) throw bad(`Lane ${n}: unknown lane id`);
  return {
    ...(id ? { id } : {}),
    originPostcodeFrom,
    originPostcodeTo,
    destPostcodeFrom,
    destPostcodeTo,
    serviceKind: lane.serviceKind,
    note: text(lane.note, `Lane ${n}: the note`, 500),
  };
}

/**
 * A profile save as it is stored. `vehicleCodes` are the vehicle types of the trucking settings;
 * `today` is the Prague business day (a VAT check cannot be dated in the future).
 */
export function cleanProfileInput(input: HaulierProfileInput, vehicleCodes: string[], today: string): HaulierProfileInput {
  const insuranceLimit = input.insuranceLimit;
  if (insuranceLimit !== null && (typeof insuranceLimit !== "number" || !Number.isFinite(insuranceLimit) || insuranceLimit <= 0)) {
    throw bad("The insurance limit must be more than 0 (or left empty)");
  }
  if (!Number.isInteger(input.paymentDays) || input.paymentDays < 0 || input.paymentDays > 365) {
    throw bad("Payment days must be a whole number between 0 and 365");
  }
  if (!["chargeable_weight", "ldm", "pallet_places"].includes(input.costSplitBasis)) {
    throw bad("The cost split must be by chargeable weight, loading metres or pallet places");
  }
  const vehicleTypes = [...new Set((Array.isArray(input.vehicleTypes) ? input.vehicleTypes : []).map((c) => String(c).trim()))];
  const unknown = vehicleTypes.filter((c) => !vehicleCodes.includes(c));
  if (unknown.length) throw bad(`Unknown vehicle type: ${unknown.join(", ")}`);
  const vatCheckedAt = day(input.vatCheckedAt, "The VAT check date");
  if (vatCheckedAt && vatCheckedAt > today) throw bad("The VAT check date cannot be in the future");
  const lanes = Array.isArray(input.preferredLanes) ? input.preferredLanes : [];
  if (lanes.length > MAX_LANES) throw bad(`At most ${MAX_LANES} preferred lanes are allowed`);
  const preferredLanes = lanes.map((l, i) => cleanLane(l, i + 1));
  const ids = preferredLanes.map((l) => l.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw bad("A lane is listed twice");
  const licenceUnlimited = input.licenceUnlimited === true;
  return {
    insurer: text(input.insurer, "The insurer", 200),
    insurancePolicyNo: text(input.insurancePolicyNo, "The insurance policy number", 100),
    insuranceLimit,
    insuranceCurrency: currency(input.insuranceCurrency, "The insurance currency"),
    insuranceValidTo: day(input.insuranceValidTo, "The insurance end date"),
    licenceNo: text(input.licenceNo, "The licence number", 100),
    licenceValidTo: licenceUnlimited ? null : day(input.licenceValidTo, "The licence end date"),
    licenceUnlimited,
    adrCapable: input.adrCapable === true,
    vehicleTypes,
    paymentDays: input.paymentDays,
    currency: currency(input.currency, "The payment currency"),
    vatUnreliable: input.vatUnreliable === true,
    bankAccountPublished: input.bankAccountPublished === true,
    vatCheckedAt,
    bankAccounts: cleanBankAccounts(input.bankAccounts),
    costSplitBasis: input.costSplitBasis,
    notes: text(input.notes, "The notes", 4000),
    preferredLanes,
  };
}

const laneKey = (l: PreferredLaneInput) => [l.originPostcodeFrom, l.originPostcodeTo, l.destPostcodeFrom, l.destPostcodeTo, l.serviceKind, l.note].join("|");

/** The profile fields that differ between the stored profile and a save, with before and after. */
export function profileChanges(before: HaulierProfile, after: HaulierProfileInput): Record<string, { before: unknown; after: unknown }> {
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of Object.keys(after) as (keyof HaulierProfileInput)[]) {
    if (key === "preferredLanes") continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { before: before[key], after: after[key] };
  }
  const lanesBefore = before.preferredLanes.map(laneKey);
  const lanesAfter = after.preferredLanes.map(laneKey);
  const sameIds = JSON.stringify(before.preferredLanes.map((l) => l.id)) === JSON.stringify(after.preferredLanes.map((l) => l.id ?? null));
  if (!sameIds || JSON.stringify(lanesBefore) !== JSON.stringify(lanesAfter)) {
    const strip = (l: PreferredLaneInput) => ({ ...l, id: undefined });
    changes.preferredLanes = { before: before.preferredLanes.map(strip), after: after.preferredLanes.map(strip) };
  }
  return changes;
}

// ---- VAT and bank fields (owner decision 6, 16 Oct 2026) -------------------------------------------

/**
 * The VAT and bank fields: what the VAT bank-account check (ručení za DPH) trusts, changed only in the
 * Customer Database, by a manager. Each with how an event names it.
 */
export const MANAGER_ONLY_FIELDS = {
  vatUnreliable: "unreliable VAT payer",
  bankAccountPublished: "account published in the VAT register",
  vatCheckedAt: "VAT check date",
  bankAccounts: "published bank accounts",
} as const;

/** Days after a bank-account change in which an exact-match invoice of the haulier is not approved automatically. */
export const BANK_HOLD_DAYS = 30;

/** The VAT and bank fields among a save's changes. */
export const managerOnlyChanges = (changes: Record<string, unknown>): (keyof typeof MANAGER_ONLY_FIELDS)[] =>
  (Object.keys(MANAGER_ONLY_FIELDS) as (keyof typeof MANAGER_ONLY_FIELDS)[]).filter((k) => k in changes);

/** The end of the hold after a bank-account change. */
export const bankHoldUntil = (changedAt: Date): Date => new Date(changedAt.getTime() + BANK_HOLD_DAYS * 86_400_000);

/** How the last added account was confirmed, in words: "the account was confirmed by Petr: called back …", or that it is not recorded. */
export const bankConfirmationNote = (how: string, confirmedBy: string): string =>
  how.trim() ? `the account was confirmed by ${confirmedBy.trim() || "someone not named"}: ${how.trim()}` : "how the account was confirmed is not recorded";
