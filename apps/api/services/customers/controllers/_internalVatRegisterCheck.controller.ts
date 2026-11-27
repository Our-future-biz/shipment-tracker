import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { userEmailOf } from "../../../lib/companyUsers";
import { supplierTermsService, type VatRegisterCheck } from "../services/supplierTerms.service";

interface VatRegisterCheckRequest {
  /** The suppliers to check (at most 500) */
  customerIds: string[] & MaxLen<500>;
}

interface VatRegisterCheckResponse {
  checks: VatRegisterCheck[];
}

// The Czech VAT register read automatically for these suppliers (Owl Council 3, D14 (b)): Trucking asks it at a
// haulier invoice's approval, before a payment is noted, once a day for the hauliers it owes, and when a manager
// presses "Check the VAT register". Written as a save of the supplier's terms; a haulier's go to Trucking with it.
// Called as the user (or the company's service user for the daily run); refused as unavailable when the register
// cannot be read.
export const _internalVatRegisterCheck = api(
  { expose: false, auth: true, method: "POST", path: "/internal/customers/vat-register-check" },
  async ({ customerIds }: VatRegisterCheckRequest): Promise<VatRegisterCheckResponse> => {
    const actor = getAuthData()!;
    const name = actor.userID ? await userEmailOf(actor.userID).catch(() => "VAT register check") : "VAT register check";
    return { checks: await supplierTermsService.checkRegister(actor.companyID, customerIds, { userId: actor.userID || null, name }) };
  },
);
