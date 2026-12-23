import { api } from "encore.dev/api";
import type { Max, MaxLen, Min, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { customerService } from "../services/customer.service";
import type { CustomerItem, CustomerLabel, CustomerLanguage, CustomerRole, CustomerStatus, RiskLevelOverride } from "../interfaces/interfaces";

// The rollups (totalRevenue, totalProfit, totalShipments, lastActivityDate) are not here:
// they are computed from shipments and written only through customerRollupsUpdate.
// Nor is the registered address: it lives in the customer's Registered address (the
// addresses endpoints), and the copy on the customer follows it (lib/seat.ts).
interface CustomerUpdateRequest {
  id: string;
  companyName?: string & MinLen<1> & MaxLen<300>;
  dic?: string & MaxLen<20>;
  status?: CustomerStatus;
  /** A user of the company, or null for no owner. The owner's name is looked up from the user. */
  salesOwnerUserId?: string | null;
  label?: CustomerLabel;
  /** At most what the column's numeric(14,2) holds: a bigger one is refused here, not by the database as a 500 (CDB#22). */
  creditLimit?: number & Min<0> & Max<999999999999.99>;
  currency?: string & MaxLen<3>;
  /** The whole set (at most 2), replacing the current one; [] for none. */
  secondaryCurrencies?: (string & MaxLen<3>)[];
  paymentTerms?: string & MaxLen<100>;
  freightPaymentTerms?: string & MaxLen<100>;
  dutyPaymentTerms?: string & MaxLen<100>;
  /** The language its reminders and statements are written in (a manager's, as the payment terms are). */
  language?: CustomerLanguage;
  companyWebsite?: string & MaxLen<300>;
  nace?: string & MaxLen<500>;
  /** The whole set, replacing the current one; at least one role. */
  roles?: CustomerRole[];
  /** yyyy-mm-dd, or "" to clear: the company age and stability follow it. */
  registrationDate?: string & MaxLen<10>;
  /** Company analysis set by hand; "" goes back to the value derived from the registry data. */
  industry?: string & MaxLen<200>;
  typicalCargo?: string & MaxLen<200>;
  stability?: string & MaxLen<100>;
  riskLevel?: RiskLevelOverride;
  /** The roles as the page showed them: changed by someone else since, a change of the roles is refused (aborted). */
  expectedRoles?: CustomerRole[];
  /** The credit limit as the page showed it: changed by someone else since, a new one is refused (aborted). */
  expectedCreditLimit?: number;
}

interface CustomerUpdateResponse {
  customer: CustomerItem;
}

export const customerUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/customers/:id" },
  async ({ id, expectedRoles, expectedCreditLimit, ...patch }: CustomerUpdateRequest): Promise<CustomerUpdateResponse> => {
    const actor = getAuthData()!;
    const expected = { roles: expectedRoles, creditLimit: expectedCreditLimit };
    return { customer: await customerService.update(id, actor.companyID, actor.role, patch, actor.userID, { expected }) };
  },
);
