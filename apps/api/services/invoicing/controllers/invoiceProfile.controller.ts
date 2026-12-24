import { api, type Query } from "encore.dev/api";
import type { Max, MaxLen, Min } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { invoiceProfileService } from "../services/invoiceProfile.service";
import type { InvoiceProfileChangeItem, InvoiceProfileItem } from "../interfaces/interfaces";

/**
 * Issuer details printed on invoices (Settings → Organization → Invoicing details).
 * Everyone can read them (the Invoice panel shows what is missing); only admins edit.
 */

interface GetProfileResponse {
  profile: InvoiceProfileItem;
}

export const invoiceProfileGet = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/profile" },
  async (): Promise<GetProfileResponse> => ({ profile: await invoiceProfileService.get(getAuthData()!.companyID) }),
);

interface BankAccountInput {
  currency: string & MaxLen<3>;
  bankName: string & MaxLen<800>;
  accountNumber: string & MaxLen<50>;
  iban: string & MaxLen<50>;
  swift: string & MaxLen<20>;
}

/** The text limits here are bytes, four times the characters allowed: the service counts the characters. */
interface SaveProfileRequest {
  /**
   * The version of the details the form was filled from ("" when none were saved yet): changed by someone else since,
   * the save is refused (aborted). Left out, only the very first save goes through.
   */
  version?: string & MaxLen<40>;
  companyName: string & MaxLen<800>;
  street: string & MaxLen<800>;
  city: string & MaxLen<400>;
  postalCode: string & MaxLen<80>;
  country: string & MaxLen<2>;
  ico: string & MaxLen<20>;
  dic: string & MaxLen<20>;
  vatPayer: boolean;
  registerEntry: string & MaxLen<1200>;
  email: string & MaxLen<800>;
  phone: string & MaxLen<200>;
  web: string & MaxLen<800>;
  /** PNG / JPEG data URL (about 300 KB at most) */
  logoData: string & MaxLen<400000>;
  /** The service counts how many there may be (MAX_BANK_ACCOUNTS) and says so. */
  bankAccounts: BankAccountInput[] & MaxLen<100>;
  defaultDueDays: number & Min<0> & Max<365>;
  footerNote: string & MaxLen<4000>;
}

export const invoiceProfileSave = api(
  { expose: true, auth: true, method: "PUT", path: "/invoicing/profile" },
  async (req: SaveProfileRequest): Promise<GetProfileResponse> => {
    const actor = requireRole("superadmin", "admin");
    const { version, ...input } = req;
    return { profile: await invoiceProfileService.save(actor.companyID, actor.userID, input, version) };
  },
);

interface ProfileChangesRequest {
  /** How many changes, the newest first */
  limit?: Query<number & Min<1> & Max<500>>;
}

interface ProfileChangesResponse {
  changes: InvoiceProfileChangeItem[];
  /** Older changes exist than those answered */
  more: boolean;
}

/** Who changed the issuer details (the bank accounts above all), when, and what was there before. */
export const invoiceProfileChanges = api(
  { expose: true, auth: true, method: "GET", path: "/invoicing/profile/changes" },
  async ({ limit }: ProfileChangesRequest): Promise<ProfileChangesResponse> => {
    const actor = requireRole("superadmin", "admin");
    return invoiceProfileService.changes(actor.companyID, limit);
  },
);
