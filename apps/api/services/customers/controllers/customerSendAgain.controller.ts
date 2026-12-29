import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { sendCustomerEventsAgain } from "../services/customerSendAgain.service";
import type { CustomerUnsent } from "../interfaces/interfaces";

interface CustomerSendAgainRequest {
  id: string;
}

interface CustomerSendAgainResponse {
  /** How many failed changes were sent again */
  requeued: number;
  /** What is still failed afterwards; null when nothing */
  unsent: CustomerUnsent | null;
  /** Some of them did not go out yet and are tried again by themselves */
  stillWaiting: boolean;
}

// Managers: "Send again" for the changes of a company and its contacts that could not be passed on for good
// (the names quotes, sales, shipments and trucking copy).
export const customerSendAgain = api(
  { expose: true, auth: true, method: "POST", path: "/customers/:id/send-again" },
  async ({ id }: CustomerSendAgainRequest): Promise<CustomerSendAgainResponse> => {
    return sendCustomerEventsAgain(requireRole(), id);
  },
);
