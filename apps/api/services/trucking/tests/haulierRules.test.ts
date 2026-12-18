import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { cleanLane, cleanProfileInput, defaultProfile, formatDay, haulierIssues, haulierPreparers, haulierStatus, lowerCover, normaliseCzPostcode, pendingChanges, SELF_APPROVAL_REFUSAL, selfApprovalRefusal, vettedOf, vettedProfile } from "../lib/haulierRules";
import type { HaulierProfile, HaulierProfileInput, PreferredLaneInput } from "../interfaces/interfaces";

const TODAY = "2026-10-15";

// A profile with nothing to report on TODAY.
const good = (over: Partial<HaulierProfile> = {}): HaulierProfile => ({
  ...defaultProfile("c1"),
  insuranceLimit: 300000,
  insuranceValidTo: "2027-06-30",
  licenceNo: "KON-123",
  licenceUnlimited: true,
  vatCheckedAt: "2026-10-01",
  bankAccountPublished: true,
  bankAccounts: ["123456789/0100"],
  version: 1,
  ...over,
});

const codes = (p: HaulierProfile) => haulierIssues(p, TODAY).map((i) => `${i.code}:${i.severity}`);

describe("haulier issues and status", () => {
  it("is ok with valid insurance, an unlimited licence and a recent VAT check", () => {
    expect(haulierIssues(good(), TODAY)).toEqual([]);
    expect(haulierStatus(haulierIssues(good(), TODAY))).toBe("ok");
  });

  it("blocks on an expired insurance and says when it expired", () => {
    const issues = haulierIssues(good({ insuranceValidTo: "2026-09-30" }), TODAY);
    expect(issues).toEqual([{ code: "insurance_expired", severity: "block", message: "Carrier liability insurance expired on 30 Sep 2026" }]);
    expect(haulierStatus(issues)).toBe("blocked");
  });

  it("warns when insurance or licence expire within 30 days (today counts as valid)", () => {
    expect(codes(good({ insuranceValidTo: TODAY }))).toEqual(["insurance_expiring:warn"]);
    expect(codes(good({ insuranceValidTo: "2026-11-14" }))).toEqual(["insurance_expiring:warn"]);
    expect(codes(good({ insuranceValidTo: "2026-11-15" }))).toEqual([]);
    expect(codes(good({ licenceUnlimited: false, licenceValidTo: "2026-11-01" }))).toEqual(["licence_expiring:warn"]);
    expect(haulierStatus(haulierIssues(good({ insuranceValidTo: "2026-11-01" }), TODAY))).toBe("warning");
  });

  it("ignores the licence end date when the licence is unlimited", () => {
    expect(codes(good({ licenceUnlimited: true, licenceValidTo: "2020-01-01" }))).toEqual([]);
    expect(codes(good({ licenceUnlimited: false, licenceValidTo: "2026-10-14" }))).toEqual(["licence_expired:block"]);
    expect(codes(good({ licenceUnlimited: false, licenceValidTo: null }))).toEqual(["missing_licence:block"]);
  });

  it("blocks on missing insurance (no end date or no limit) and on a missing licence", () => {
    expect(codes(good({ insuranceLimit: null }))).toEqual(["missing_insurance:block"]);
    expect(codes(good({ insuranceValidTo: null }))).toEqual(["missing_insurance:block"]);
    expect(codes(good({ licenceNo: "" }))).toEqual(["missing_licence:block"]);
  });

  it("blocks a blocked haulier and an unreliable VAT payer", () => {
    expect(haulierIssues(good({ blocked: true, blockReason: "Damaged cargo twice" }), TODAY)[0]).toEqual({
      code: "blocked",
      severity: "block",
      message: "Blocked: Damaged cargo twice",
    });
    expect(codes(good({ vatUnreliable: true }))).toEqual(["vat_unreliable:block"]);
  });

  it("warns that a VAT check is due when never done or older than 30 days", () => {
    expect(codes(good({ vatCheckedAt: null }))).toEqual(["vat_check_due:warn"]);
    expect(codes(good({ vatCheckedAt: "2026-09-15" }))).toEqual([]);
    expect(codes(good({ vatCheckedAt: "2026-09-14" }))).toEqual(["vat_check_due:warn"]);
  });

  it("warns (never blocks) when no bank account from the VAT register is listed: its invoices will be blocked (T10)", () => {
    const none = haulierIssues(good({ bankAccounts: [] }), TODAY);
    expect(none).toEqual([{ code: "no_bank_account", severity: "warn", message: "No bank account on file — its invoices will be blocked" }]);
    expect(haulierStatus(none)).toBe("warning");
    expect(haulierIssues(good({ bankAccounts: [], bankAccountPublished: false }), TODAY)).toEqual(none);
    // Listed but not marked published: payment is refused all the same, so it is said too.
    expect(haulierIssues(good({ bankAccountPublished: false }), TODAY)).toEqual([
      { code: "no_bank_account", severity: "warn", message: "The bank account is not marked as published in the VAT register — its invoices will be blocked" },
    ]);
    // A new profile has neither: it warns beside its blocks.
    expect(codes({ ...defaultProfile("c1"), version: 1 })).toContain("no_bank_account:warn");
  });

  it("a block issue wins over warnings", () => {
    expect(haulierStatus(haulierIssues(good({ vatCheckedAt: null, vatUnreliable: true }), TODAY))).toBe("blocked");
  });

  it("formats days in plain English", () => {
    expect(formatDay("2026-01-05")).toBe("5 Jan 2026");
  });
});

const lane = (over: Partial<PreferredLaneInput> = {}): PreferredLaneInput => ({
  originPostcodeFrom: "110 00",
  originPostcodeTo: "199 00",
  destPostcodeFrom: "60000",
  destPostcodeTo: "69999",
  serviceKind: "ANY",
  note: " daily ",
  ...over,
});

// Test Council S7-06: bad news about a haulier typed after the approval counts at once; only a change
// for the better waits for a manager.
describe("the profile as its rules read it: the stricter of approved and typed", () => {
  // Approved: insured to 30 June 2027 for 1,000,000 EUR, an unlimited licence, ADR-capable.
  const approvedAs = { insuranceLimit: 1_000_000, insuranceCurrency: "EUR" as const, insuranceValidTo: "2027-06-30", licenceNo: "KON-123", licenceUnlimited: true, licenceValidTo: null as string | null, adrCapable: true };
  const typed = (over: Partial<HaulierProfile> = {}, vettedOver: Partial<typeof approvedAs> = {}) =>
    good({ ...approvedAs, ...vettedOver, vetted: vettedOf({ ...good(), ...approvedAs, ...vettedOver }), ...over });
  const blockCodes = (p: HaulierProfile) => haulierIssues(vettedProfile(p), TODAY).filter((i) => i.severity === "block").map((i) => i.code);

  it("unchanged since the approval, it reads as approved", () => {
    expect(vettedProfile(typed())).toMatchObject(approvedAs);
    expect(blockCodes(typed())).toEqual([]);
  });

  // TRC-3056: a lane's note is our own remark.
  it("a lane's changed note counts at once and asks for no approval; another area does ask", () => {
    const l = (over: object = {}) => ({ id: "l1", originPostcodeFrom: "10000", originPostcodeTo: "19999", destPostcodeFrom: "60000", destPostcodeTo: "69999", serviceKind: "ANY" as const, note: "daily", ...over });
    const vetted = vettedOf({ ...good(), ...approvedAs, preferredLanes: [l()] });
    const p = (lanes: ReturnType<typeof l>[]) => good({ ...approvedAs, vetted, preferredLanes: lanes });
    expect(pendingChanges(vetted, vettedOf(p([l({ note: "weekly" })])))).toEqual([]);
    expect(vettedProfile(p([l({ note: "weekly" })])).preferredLanes).toMatchObject([{ note: "weekly", destPostcodeFrom: "60000" }]);
    expect(pendingChanges(vetted, vettedOf(p([l({ destPostcodeTo: "79999" })])))).toEqual(["preferred lanes"]);
  });

  it("an insurance end date typed earlier counts at once; a later one waits for a manager", () => {
    expect(vettedProfile(typed({ insuranceValidTo: "2026-11-30" })).insuranceValidTo).toBe("2026-11-30");
    expect(blockCodes(typed({ insuranceValidTo: "2026-09-30" }))).toEqual(["insurance_expired"]);
    expect(vettedProfile(typed({ insuranceValidTo: "2028-06-30" })).insuranceValidTo).toBe("2027-06-30");
    // Approved to a day already past, a later day typed: still expired until a manager approves it
    expect(blockCodes(typed({ insuranceValidTo: "2027-09-30" }, { insuranceValidTo: "2026-09-30" }))).toEqual(["insurance_expired"]);
  });

  it("a lower cover counts at once, a higher one waits; in another currency they are compared in CZK", () => {
    expect(vettedProfile(typed({ insuranceLimit: 100_000 }))).toMatchObject({ insuranceLimit: 100_000, insuranceCurrency: "EUR" });
    expect(vettedProfile(typed({ insuranceLimit: 5_000_000 }))).toMatchObject({ insuranceLimit: 1_000_000, insuranceCurrency: "EUR" });
    // 2,000,000 CZK is less than 1,000,000 EUR at 25 CZK; 30,000,000 CZK is more
    expect(vettedProfile(typed({ insuranceLimit: 2_000_000, insuranceCurrency: "CZK" }), 25)).toMatchObject({ insuranceLimit: 2_000_000, insuranceCurrency: "CZK" });
    expect(vettedProfile(typed({ insuranceLimit: 30_000_000, insuranceCurrency: "CZK" }), 25)).toMatchObject({ insuranceLimit: 1_000_000, insuranceCurrency: "EUR" });
    // No rate: nobody can tell which is lower - the EUR one is answered, and the cover check says there is no rate
    expect(lowerCover({ amount: 1_000_000, currency: "EUR" }, { amount: 2_000_000, currency: "CZK" }, null)).toEqual({ amount: 1_000_000, currency: "EUR" });
    expect(lowerCover({ amount: 2_000_000, currency: "CZK" }, { amount: 1_000_000, currency: "EUR" }, null)).toEqual({ amount: 1_000_000, currency: "EUR" });
  });

  it("a cleared insurance or licence counts as none, without a certificate or an approval", () => {
    expect(blockCodes(typed({ insuranceValidTo: null }))).toEqual(["missing_insurance"]);
    expect(blockCodes(typed({ insuranceLimit: null }))).toEqual(["missing_insurance"]);
    expect(blockCodes(typed({ licenceNo: "" }))).toEqual(["missing_licence"]);
    // No longer unlimited and no end date given
    expect(blockCodes(typed({ licenceUnlimited: false, licenceValidTo: null }))).toEqual(["missing_licence"]);
  });

  it("a licence that ended counts at once; 'unlimited' typed over an approved end date waits", () => {
    expect(blockCodes(typed({ licenceUnlimited: false, licenceValidTo: "2026-09-30" }))).toEqual(["licence_expired"]);
    const limited = { licenceUnlimited: false, licenceValidTo: "2026-12-31" };
    expect(vettedProfile(typed({ licenceUnlimited: true, licenceValidTo: null }, limited))).toMatchObject(limited);
    expect(vettedProfile(typed({ licenceUnlimited: false, licenceValidTo: "2026-11-30" }, limited))).toMatchObject({ licenceUnlimited: false, licenceValidTo: "2026-11-30" });
    expect(vettedProfile(typed({ licenceUnlimited: false, licenceValidTo: "2027-12-31" }, limited))).toMatchObject(limited);
  });

  it("ADR switched off counts at once; switched on, it waits for a manager", () => {
    expect(vettedProfile(typed({ adrCapable: false })).adrCapable).toBe(false);
    expect(vettedProfile(typed({ adrCapable: true }, { adrCapable: false })).adrCapable).toBe(false);
    expect(vettedProfile(typed()).adrCapable).toBe(true);
  });

  it("never approved, nothing counts, whatever is typed", () => {
    expect(vettedProfile(good({ adrCapable: true }))).toMatchObject({ insuranceLimit: null, insuranceValidTo: null, licenceNo: "", adrCapable: false, preferredLanes: [] });
  });
});

describe("preferred lanes", () => {
  it("normalises CZ postcodes to 5 digits", () => {
    expect(normaliseCzPostcode(" 110 00 ")).toBe("11000");
    expect(normaliseCzPostcode("1100")).toBeNull();
    expect(normaliseCzPostcode("11000a")).toBeNull();
    expect(cleanLane(lane(), 1)).toEqual({
      originPostcodeFrom: "11000",
      originPostcodeTo: "19900",
      destPostcodeFrom: "60000",
      destPostcodeTo: "69999",
      serviceKind: "ANY",
      note: "daily",
    });
  });

  it("refuses postcodes that are not 5 digits", () => {
    expect(() => cleanLane(lane({ destPostcodeTo: "6999" }), 2)).toThrow("Lane 2: the destination to postcode must be 5 digits, like 110 00");
  });

  it("refuses a range that runs from high to low", () => {
    expect(() => cleanLane(lane({ originPostcodeFrom: "20000", originPostcodeTo: "19999" }), 1)).toThrow(/origin postcode range must run from the lower/);
    expect(() => cleanLane(lane({ destPostcodeFrom: "70000" }), 1)).toThrow(/destination postcode range/);
    expect(cleanLane(lane({ originPostcodeFrom: "11000", originPostcodeTo: "11000" }), 1).originPostcodeTo).toBe("11000");
  });
});

// The rules still check what arrives untyped: a lower-case or unknown currency.
const raw = (v: string) => v as HaulierProfileInput["currency"];

const input = (over: Partial<HaulierProfileInput> = {}): HaulierProfileInput => ({
  insurer: " Kooperativa ",
  insurancePolicyNo: "P-1",
  insuranceLimit: 300000,
  insuranceCurrency: raw("eur"),
  insuranceValidTo: "2027-06-30",
  licenceNo: "KON-1",
  licenceValidTo: "2030-01-01",
  licenceUnlimited: true,
  adrCapable: true,
  vehicleTypes: ["van", "van"],
  paymentDays: 30,
  currency: "CZK",
  vatUnreliable: false,
  bankAccountPublished: true,
  vatCheckedAt: "2026-10-15",
  costSplitBasis: "ldm",
  notes: "",
  preferredLanes: [lane()],
  ...over,
});

describe("profile save checks", () => {
  it("trims, normalises and drops the licence end date of an unlimited licence", () => {
    const p = cleanProfileInput(input(), ["van"], TODAY);
    expect(p).toMatchObject({ insurer: "Kooperativa", insuranceCurrency: "EUR", licenceValidTo: null, vehicleTypes: ["van"] });
    expect(p.preferredLanes[0].originPostcodeFrom).toBe("11000");
  });

  it("refuses unknown vehicle types, bad dates, a future VAT check and bad numbers", () => {
    expect(() => cleanProfileInput(input({ vehicleTypes: ["rocket"] }), ["van"], TODAY)).toThrow("Unknown vehicle type: rocket");
    expect(() => cleanProfileInput(input({ insuranceValidTo: "2026-02-31" }), ["van"], TODAY)).toThrow(/insurance end date must be a date/);
    expect(() => cleanProfileInput(input({ vatCheckedAt: "2026-10-16" }), ["van"], TODAY)).toThrow(/cannot be in the future/);
    expect(() => cleanProfileInput(input({ paymentDays: -1 }), ["van"], TODAY)).toThrow(/Payment days/);
    expect(() => cleanProfileInput(input({ insuranceLimit: 0 }), ["van"], TODAY)).toThrow(/insurance limit/);
    expect(() => cleanProfileInput(input({ currency: raw("USD") }), ["van"], TODAY)).toThrow("The payment currency must be CZK or EUR");
  });
});

// Test Council S10-12: a profile taken as approved when the approval step came in kept its ADR tick.
describe("ADR of a haulier approved before the approval step", () => {
  const adr = good({ adrCapable: true });
  const approved = { ...adr, vetted: vettedOf(adr) };
  const certificate = { id: "c1", kind: "ADR" as const, fileName: "adr.pdf", contentType: "application/pdf", sizeBytes: 1, sha256: "", uploadedAt: "2026-11-01T10:00:00Z", uploadedBy: "Jana" };

  it("counts once its ADR certificate is on file, or a manager approved it", () => {
    const legacy = { ...approved, approval: { at: "2026-11-01T00:00:00Z", by: "Before the approval step", legacy: true }, certificates: [] };
    expect(vettedProfile(legacy).adrCapable).toBe(false);
    expect(vettedProfile({ ...legacy, certificates: [certificate] }).adrCapable).toBe(true);
    expect(vettedProfile({ ...legacy, approval: { at: "2026-11-20T10:00:00Z", by: "Jana Nováková", legacy: false } }).adrCapable).toBe(true);
  });
});

// Test Council S7-10: the Czech VAT register's warnings are for hauliers that are in it.
describe("a haulier that is no Czech VAT payer", () => {
  it("is not warned about a register check or a published account, and can be ready; an account on file is still needed", () => {
    const foreign = good({ vatCheckedAt: null, bankAccountPublished: false });
    expect(codes(foreign)).toEqual(["vat_check_due:warn", "no_bank_account:warn"]);
    expect(haulierIssues(foreign, TODAY, false)).toEqual([]);
    expect(haulierStatus(haulierIssues(foreign, TODAY, false))).toBe("ok");
    expect(haulierIssues(good({ bankAccounts: [] }), TODAY, false).map((i) => i.message)).toEqual(["No bank account on file — its invoices will be blocked"]);
    expect(haulierIssues(good({ vatUnreliable: true }), TODAY, false).map((i) => i.code)).toEqual(["vat_unreliable"]);
  });
});

// Test Council S7-19: a renewal is approved on its new certificate.
describe("approving a changed insurance, licence or ADR", () => {
  const approvedOn = "2026-06-01T08:00:00.000Z";
  const cert = (kind: "INSURANCE" | "LICENCE" | "ADR", uploadedAt: string) => ({ id: kind, kind, fileName: `${kind}.pdf`, contentType: "application/pdf", sizeBytes: 1, sha256: "", uploadedAt, uploadedBy: "Eva" });
  const profile = (certificates: ReturnType<typeof cert>[], adrCapable = false) => ({ approval: { at: approvedOn, by: "Jana", legacy: false }, certificates, adrCapable });

  it("asks for the certificate of what changed, attached since the last approval", async () => {
    const { renewalRefusal } = await import("../lib/haulierRules");
    const old = [cert("INSURANCE", "2026-05-20T10:00:00.000Z"), cert("LICENCE", "2026-05-20T10:00:00.000Z")];
    expect(renewalRefusal(profile(old), ["insurance"])).toBe("Changed since the approval of 1 Jun 2026: attach the new insurance certificate first — the one on file is from before the change");
    expect(renewalRefusal(profile([...old, cert("INSURANCE", "2026-10-01T09:00:00.000Z")]), ["insurance"])).toBeNull();
    // Only what changed: the licence's old certificate is fine while the licence is as approved.
    expect(renewalRefusal(profile(old), ["preferred lanes"])).toBeNull();
    expect(renewalRefusal(profile(old, true), ["ADR"])).toContain("ADR certificate");
    // ADR switched off needs no certificate; a first approval is approvalRefusal's.
    expect(renewalRefusal(profile(old, false), ["ADR"])).toBeNull();
    expect(renewalRefusal({ approval: null, certificates: [], adrCapable: false }, ["insurance"])).toBeNull();
  });
});

describe("haulierPreparers and selfApprovalRefusal (mock test TRC-1414: four eyes on the approval)", () => {
  const at = (iso: string) => new Date(iso);
  const saved = (byUserId: string, when: string, changes: Record<string, unknown> = { insuranceValidTo: {} }, kind = "profile_updated") => ({ kind, byUserId, changes, at: at(when) });

  it("counts who changed what is approved or attached a certificate since the last approval", () => {
    const events = [
      saved("a", "2026-10-01T08:00:00Z", { licenceNo: {} }, "profile_created"),
      { kind: "haulier_approved", byUserId: "b", changes: {}, at: at("2026-10-02T08:00:00Z") },
      saved("c", "2026-10-03T08:00:00Z", { preferredLanes: {} }),
      { kind: "haulier_certificate_added", byUserId: "d", changes: {}, at: at("2026-10-04T08:00:00Z") },
      // Only the notes, or the Customer Database's terms copied in: nothing the approval covers
      saved("e", "2026-10-05T08:00:00Z", { notes: {} }),
      saved("f", "2026-10-05T09:00:00Z", { bankAccounts: {}, paymentDays: {} }),
    ];
    expect([...haulierPreparers(events, null)].sort()).toEqual(["c", "d"]);
    // Never approved: everyone who prepared it so far
    expect([...haulierPreparers(events.filter((e) => e.kind !== "haulier_approved"), null)].sort()).toEqual(["a", "c", "d"]);
  });

  it("reads a profile approved before approvals were events from its approval time", () => {
    const events = [saved("a", "2026-09-01T08:00:00Z"), saved("b", "2026-10-03T08:00:00Z")];
    expect([...haulierPreparers(events, at("2026-10-01T00:00:00Z"))]).toEqual(["b"]);
  });

  it("refuses a manager or admin who prepared it, never a superadmin", () => {
    const preparers = new Set(["m"]);
    expect(selfApprovalRefusal("manager", "m", preparers)).toBe(SELF_APPROVAL_REFUSAL);
    expect(selfApprovalRefusal("admin", "m", preparers)).toBe(SELF_APPROVAL_REFUSAL);
    expect(selfApprovalRefusal("manager", "x", preparers)).toBeNull();
    expect(selfApprovalRefusal("superadmin", "m", preparers)).toBeNull();
  });
});
