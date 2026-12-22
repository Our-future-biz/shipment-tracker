import { api } from "encore.dev/api";
import { CronJob } from "encore.dev/cron";
import { deliverCustomerEvents, startCustomerEventTimer } from "../services/customerEvents.service";

startCustomerEventTimer();

interface CustomerEventOutboxResponse {
  sent: number;
  retry: number;
  failed: number;
}

// Called by the cron only (expose: false), without a login: publishes the customer-changed and
// contact-changed events not published straight after their change.
export const _cronCustomerEventOutbox = api(
  { expose: false, auth: false, method: "POST", path: "/internal/customers/event-outbox/deliver" },
  async (): Promise<CustomerEventOutboxResponse> => deliverCustomerEvents(),
);

export const customersEventOutbox = new CronJob("customers-event-outbox", {
  title: "Publish customer and contact changes",
  every: "1m",
  endpoint: _cronCustomerEventOutbox,
});
