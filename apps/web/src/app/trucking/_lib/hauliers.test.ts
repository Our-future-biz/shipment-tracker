import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { approvalProblem, approvalText, companyApprovalText, expiresWithin, formatPsc, latestCertificates, HAULIER_CHIPS, HAULIER_STATUS_CHIP, issueFixHref, issueSummary, profileProblems, pscDigits, pscRangeProblem, sortIssues, type LaneDraft } from "./hauliers";

const issue = (code: interfaces.HaulierIssueCode, severity: "block" | "warn", message: string = code): interfaces.HaulierIssue => ({ code, severity, message });

describe("haulier status chip", () => {
  it("names every status in words, not by colour only", () => {
    expect(HAULIER_STATUS_CHIP.ok).toMatchObject({ label: "OK", tone: "green" });
    expect(HAULIER_STATUS_CHIP.warning).toMatchObject({ label: "Warning", tone: "amber" });
    expect(HAULIER_STATUS_CHIP.blocked).toMatchObject({ label: "Blocked", tone: "red" });
  });
});

describe("issues", () => {
  it("puts block issues first", () => {
    const sorted = sortIssues([issue("vat_check_due", "warn"), issue("missing_licence", "block"), issue("insurance_expiring", "warn"), issue("blocked", "block")]);
    expect(sorted.map((i) => i.code)).toEqual(["missing_licence", "blocked", "vat_check_due", "insurance_expiring"]);
  });

  it("summarises as the first issue and how many more", () => {
    expect(issueSummary([])).toBeNull();
    // TC-1020: the tooltip lists the blocking issue before the warning too.
    expect(issueSummary([issue("vat_check_due", "warn", "VAT check due"), issue("missing_insurance", "block", "No insurance")])).toEqual({ first: "No insurance", more: 1, all: "No insurance · VAT check due" });
  });
});

describe("postcodes (PSČ)", () => {
  it("shows 5 digits as 3 + 2", () => {
    expect(formatPsc("11000")).toBe("110 00");
    expect(formatPsc("110")).toBe("110");
  });

  it("keeps only the digits typed, at most 5", () => {
    expect(pscDigits("110 00")).toBe("11000");
    expect(pscDigits("7 0 2 0 0 9")).toBe("70200");
  });

  it("checks a range", () => {
    expect(pscRangeProblem("10000", "19999")).toBeNull();
    expect(pscRangeProblem("10000", "10000")).toBeNull();
    expect(pscRangeProblem("1000", "19999")).toMatch(/5 digits/);
    expect(pscRangeProblem("20000", "10000")).toMatch(/after/);
  });
});

describe("expiry", () => {
  it("counts dates from today up to 30 days ahead", () => {
    expect(expiresWithin("2026-10-15", "2026-10-15")).toBe(true);
    expect(expiresWithin("2026-11-14", "2026-10-15")).toBe(true);
    expect(expiresWithin("2026-11-15", "2026-10-15")).toBe(false);
    expect(expiresWithin("2026-10-14", "2026-10-15")).toBe(false);
    expect(expiresWithin(null, "2026-10-15")).toBe(false);
  });
});

describe("quick filters", () => {
  const base: interfaces.HaulierListItem = {
    customerId: "c1",
    companyName: "Haul s.r.o.",
    ico: "12345678",
    city: "Praha",
    hasProfile: true,
    status: "ok",
    issues: [],
    insuranceValidTo: "2027-06-30",
    licenceValidTo: null,
    licenceUnlimited: true,
    adrCapable: false,
    vehicleTypes: [],
    preferredLaneCount: 0,
    rating: null,
    ratingReason: "",
    inUse: true,
    approvalWaitsFor: null,
  };
  const chip = (id: string) => HAULIER_CHIPS.find((c) => c.id === id)!;

  // The Cockpit's "Not ready to approve N" opens this chip: it lists exactly those N, not every one waiting.
  it("list who waits for a manager's approval but needs a paper or the screening first, as the server says", () => {
    const today = "2026-10-15";
    const waits = [issue("not_approved", "block")];
    expect(chip("notReady").match({ ...base, issues: waits, approvalWaitsFor: "Before a manager approves the haulier: the insurance certificate" }, today)).toBe(true);
    expect(chip("notReady").match({ ...base, issues: waits }, today)).toBe(false);
    expect(chip("waiting").match({ ...base, issues: waits }, today)).toBe(true);
  });

  it("match what their label says", () => {
    expect(chip("attention").match({ ...base, status: "warning" }, "2026-10-15")).toBe(true);
    expect(chip("attention").match(base, "2026-10-15")).toBe(false);
    expect(chip("expiring").match({ ...base, licenceValidTo: "2026-10-20" }, "2026-10-15")).toBe(true);
    expect(chip("expiring").match(base, "2026-10-15")).toBe(false);
    expect(chip("adr").match({ ...base, adrCapable: true }, "2026-10-15")).toBe(true);
    expect(chip("noProfile").match({ ...base, hasProfile: false }, "2026-10-15")).toBe(true);
  });

  // Trucking → Managers counts them by the same rules (apps/api trucking/tests/managersCockpit.test.ts).
  it("list who waits for a manager's approval, and who a manager blocked", () => {
    const today = "2026-10-15";
    expect(chip("waiting").match({ ...base, issues: [issue("pending_approval", "warn")] }, today)).toBe(true);
    expect(chip("waiting").match({ ...base, issues: [issue("not_approved", "block")] }, today)).toBe(true);
    expect(chip("waiting").match({ ...base, hasProfile: false, issues: [issue("not_approved", "block")] }, today)).toBe(false);
    expect(chip("blocked").match({ ...base, issues: [issue("blocked", "block")] }, today)).toBe(true);
    expect(chip("blocked").match({ ...base, status: "blocked", issues: [issue("missing_licence", "block")] }, today)).toBe(false);
  });
});

describe("profileProblems", () => {
  const lane: LaneDraft = { key: "a", originPostcodeFrom: "10000", originPostcodeTo: "19999", destPostcodeFrom: "60000", destPostcodeTo: "69999", serviceKind: "ANY", note: "" };

  it("passes a complete profile", () => {
    expect(profileProblems({ insuranceLimit: 1_000_000, paymentDays: 30, preferredLanes: [lane] })).toEqual([]);
  });

  it("names each problem", () => {
    expect(
      profileProblems({ insuranceLimit: -1, paymentDays: 1.5, preferredLanes: [{ ...lane, destPostcodeFrom: "70000" }, { ...lane, originPostcodeTo: "123" }] }),
    ).toEqual([
      "Insurance limit cannot be negative",
      "Payment days must be a whole number, 0 or more",
      "Lane 1 destination: “from” must not be after “to”",
      "Lane 2 origin: postcodes have 5 digits",
    ]);
  });
});

describe("where a haulier's issue is put right (mock council S6-4)", () => {
  it("sends the VAT register and bank account to the Customer Database's Finance tab, the rest to the haulier page", () => {
    expect(issueFixHref("c1", "no_bank_account")).toBe("/customers/c1?tab=finance");
    // The sanctions screening is recorded on the company in the Customer Database (Owl Council 3, C7).
    expect(issueFixHref("c1", "screening_match")).toBe("/customers/c1");
    expect(issueFixHref("c1", "not_screened")).toBe("/customers/c1");
    expect(issueFixHref("c1", "vat_check_due")).toBe("/customers/c1?tab=finance");
    expect(issueFixHref("c1", "vat_unreliable")).toBe("/customers/c1?tab=finance");
    expect(issueFixHref("c1", "insurance_expiring")).toBe("/trucking/hauliers/c1");
    expect(issueFixHref("c1", "missing_licence")).toBe("/trucking/hauliers/c1");
    expect(issueFixHref("c1", "blocked")).toBe("/trucking/hauliers/c1");
  });
});

describe("a haulier's approval (Owl Council 3, D17, H5)", () => {
  const base = {
    version: 3,
    insuranceValidTo: "2027-06-30",
    insuranceLimit: 300000,
    licenceNo: "KON-1",
    licenceUnlimited: true,
    licenceValidTo: null,
    adrCapable: false,
    certificates: [] as { kind: "INSURANCE" | "LICENCE" | "ADR"; uploadedAt: string }[],
    vetted: null,
    approval: null,
    pendingApproval: [] as string[],
  };
  const cert = (kind: "INSURANCE" | "LICENCE" | "ADR", uploadedAt = "2026-11-01T08:00:00Z") => ({ id: kind + uploadedAt, kind, fileName: `${kind}.pdf`, contentType: "application/pdf", sizeBytes: 1, sha256: "x", uploadedAt, uploadedBy: "Jana" });
  const p = (over: object = {}) => ({ ...base, ...over }) as never;

  it("is a manager's, of the profile as saved, with insurance, licence and the certificates it needs", () => {
    expect(approvalProblem(p(), { manager: false, dirty: false })).toBe("Only a manager approves a haulier");
    expect(approvalProblem(p(), { manager: true, dirty: true })).toMatch(/Save your changes first/);
    expect(approvalProblem(p(), { manager: true, dirty: false })).toBe("Before it is approved: the insurance certificate, the road transport licence (koncese)");
    expect(approvalProblem(p({ certificates: [cert("INSURANCE"), cert("LICENCE")], adrCapable: true }), { manager: true, dirty: false })).toBe("Before it is approved: the ADR certificate");
    expect(approvalProblem(p({ certificates: [cert("INSURANCE"), cert("LICENCE")] }), { manager: true, dirty: false })).toBeNull();
    // Four eyes (TRC-1414): the server's word when this manager prepared the profile since its last approval.
    expect(approvalProblem(p({ certificates: [cert("INSURANCE"), cert("LICENCE")] }), { manager: true, dirty: false, selfApproval: "You prepared this profile" })).toBe("You prepared this profile");
    expect(approvalProblem(p({ certificates: [cert("INSURANCE"), cert("LICENCE")], vetted: {}, approval: { at: "x", by: "Petr", legacy: false } }), { manager: true, dirty: false })).toMatch(/nothing changed/);
  });

  it("waits for the company's own approval in the Customer Database (TRC-1369)", () => {
    const ready = p({ certificates: [cert("INSURANCE"), cert("LICENCE")] });
    expect(approvalProblem(ready, { manager: true, dirty: false, companyApproval: "pending" })).toMatch(/still waits in Company approval/);
    expect(approvalProblem(ready, { manager: true, dirty: false, companyApproval: "declined" })).toMatch(/was declined/);
    expect(approvalProblem(ready, { manager: true, dirty: false, companyApproval: "" })).toBeNull();
    // A new one is screened first; one approved before is not stopped for it (Owl Council 4, F11).
    const issues = [{ code: "not_screened" as const, severity: "warn" as const, message: "Not screened" }];
    expect(approvalProblem(ready, { manager: true, dirty: false, issues })).toBe("Before it is approved: Not screened");
    expect(approvalProblem(p({ certificates: [cert("INSURANCE"), cert("LICENCE")], vetted: {}, pendingApproval: ["preferred lanes"] }), { manager: true, dirty: false, issues })).toBeNull();
    expect(companyApprovalText("")).toBe("");
  });

  // Test Council S7-19: a renewed insurance was approved on last year's certificate.
  it("approves a changed insurance, licence or ADR only on a certificate attached after the approval", () => {
    const approval = { at: "2026-10-01T10:00:00.000Z", by: "Petr", legacy: false };
    const old = [cert("INSURANCE", "2026-09-01T08:00:00.000Z"), cert("LICENCE", "2026-09-01T08:00:00.000Z")];
    const changed = (over: object) => p({ certificates: old, vetted: {}, approval, pendingApproval: ["insurance"], ...over });
    expect(approvalProblem(changed({}), { manager: true, dirty: false })).toBe(
      "Changed since the approval of 01.10.2026: attach the new insurance certificate first — the one on file is from before the change",
    );
    expect(approvalProblem(changed({ certificates: [...old, cert("INSURANCE", "2026-10-02T08:00:00.000Z")] }), { manager: true, dirty: false })).toBeNull();
    expect(approvalProblem(changed({ pendingApproval: ["insurance", "licence"] }), { manager: true, dirty: false })).toMatch(/attach the new insurance certificate, road transport licence \(koncese\) first/);
    // ADR switched off needs no new certificate; switched on, it does.
    expect(approvalProblem(changed({ pendingApproval: ["ADR"], adrCapable: false }), { manager: true, dirty: false })).toBeNull();
    expect(approvalProblem(changed({ pendingApproval: ["ADR"], adrCapable: true, certificates: [...old, cert("ADR", "2026-09-01T08:00:00.000Z")] }), { manager: true, dirty: false })).toMatch(/attach the new ADR certificate first/);
    // Only the lanes changed: no certificate is asked.
    expect(approvalProblem(changed({ pendingApproval: ["preferred lanes"] }), { manager: true, dirty: false })).toBeNull();
  });

  it("says where it stands, and keeps the newest certificate of each kind", () => {
    expect(approvalText(p())).toMatch(/^Not approved yet/);
    expect(approvalText(p({ approval: { at: "x", by: "Petr", legacy: false }, pendingApproval: ["insurance"] }))).toBe(
      "Approved by Petr. Changed since (insurance): a change for the worse counts at once, one for the better once a manager approves it.",
    );
    expect(approvalText(p({ approval: { at: "x", by: "Before the approval step", legacy: true } }))).toBe("Taken as approved when the approval step came in.");
    expect(latestCertificates([cert("INSURANCE", "2026-01-01T00:00:00Z"), cert("INSURANCE", "2026-11-01T00:00:00Z")] as never).INSURANCE?.uploadedAt).toBe("2026-11-01T00:00:00Z");
  });
});
