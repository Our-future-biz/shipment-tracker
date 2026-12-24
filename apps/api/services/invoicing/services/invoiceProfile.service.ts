import { APIError } from "encore.dev/api";
import { invoiceProfileRepository, profileVersion } from "../repositories/invoiceProfile.repository";
import type { InvoiceProfileRecord } from "../schemas/invoiceProfile.schema";
import { accountProblems, missingForIssue, normaliseProfile, profileChanges, profileWarnings, validateProfile, type InvoiceProfileInput } from "../lib/invoiceProfile";
import { checkedLogo } from "../lib/invoiceLogo";
import type { InvoiceProfileChangeItem, InvoiceProfileItem } from "../interfaces/interfaces";
import { userEmailOf } from "../../../lib/companyUsers";
import { assertCzechPhone } from "../../../lib/phone";
import { assertMaxChars } from "../../../lib/textLength";

/** What a company that has not filled in its issuer details yet sees. */
const EMPTY: InvoiceProfileInput = normaliseProfile({
  companyName: "", street: "", city: "", postalCode: "", country: "CZ", ico: "", dic: "",
  vatPayer: true, registerEntry: "", email: "", phone: "", web: "", logoData: "",
  bankAccounts: [], defaultDueDays: 14, footerNote: "",
});

/** The longest each text may be, in characters (the endpoint's own limits count bytes). */
const MAX_CHARS: [keyof InvoiceProfileInput, number, string][] = [
  ["companyName", 200, "The company name"],
  ["street", 200, "The street"],
  ["city", 100, "The city"],
  ["postalCode", 20, "The postal code"],
  ["registerEntry", 300, "The commercial register entry"],
  ["email", 200, "The e-mail"],
  ["phone", 50, "The phone"],
  ["web", 200, "The web"],
  ["footerNote", 1000, "The footer note"],
];

/** How many changes the settings show at first. */
const CHANGES_SHOWN = 50;

/** The answer to a save over a colleague's change; the form keeps what was typed. */
export const PROFILE_CHANGED = "Someone else changed the invoicing details meanwhile, so nothing was saved";

const toItem = (row: InvoiceProfileRecord | null): InvoiceProfileItem => {
  const p = row ? normaliseProfile(row) : EMPTY;
  return { ...p, version: profileVersion(row), missingForIssue: missingForIssue(p), accountProblems: accountProblems(p), warnings: profileWarnings(p) };
};

class InvoiceProfileService {
  async get(companyId: string): Promise<InvoiceProfileItem> {
    return toItem(await invoiceProfileRepository.getByCompany(companyId));
  }

  /**
   * Saves the issuer details; IČO / DIČ / IBAN checks and the rest are in lib/invoiceProfile. `version`: that of the
   * details the form was filled from. Changed by someone else since, the save is refused: it would put back
   * what they changed - their bank accounts above all.
   */
  async save(companyId: string, userId: string, input: InvoiceProfileInput, version: string | undefined): Promise<InvoiceProfileItem> {
    for (const [field, max, label] of MAX_CHARS) assertMaxChars(String(input[field] ?? ""), max, label);
    for (const a of input.bankAccounts ?? []) assertMaxChars(a.bankName, 200, "The bank name");
    const profile = normaliseProfile(input);
    assertCzechPhone(profile.phone);
    const errors = validateProfile(profile);
    if (errors.length) throw APIError.invalidArgument(errors.join("; "));
    const checked = await checkedLogo(profile.logoData);
    if ("problem" in checked) throw APIError.invalidArgument(checked.problem);
    const data = { ...profile, logoData: checked.logo };

    // Who it was is recorded with the change; the id stands when the e-mail can't be read.
    const userEmail = await userEmailOf(userId).catch(() => "");
    const row = await invoiceProfileRepository.save(companyId, data, version ?? "", { userId, userEmail }, (before) =>
      profileChanges(before ? normaliseProfile(before) : EMPTY, data),
    );
    if (!row) throw APIError.aborted(PROFILE_CHANGED);
    return toItem(row);
  }

  /** Who changed the issuer details, when, and what was there before; the newest first. `more`: older ones exist. */
  async changes(companyId: string, limit = CHANGES_SHOWN): Promise<{ changes: InvoiceProfileChangeItem[]; more: boolean }> {
    const rows = await invoiceProfileRepository.listChanges(companyId, limit + 1);
    return {
      changes: rows.slice(0, limit).map((r) => ({ id: r.id, at: r.createdAt.toISOString(), by: r.changedByName, changes: r.changes })),
      more: rows.length > limit,
    };
  }
}

export const invoiceProfileService = new InvoiceProfileService();
