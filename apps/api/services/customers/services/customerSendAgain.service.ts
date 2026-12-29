import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customerRepository } from "../repositories/customer.repository";
import { customerEventOutboxRepository } from "../repositories/customerEventOutbox.repository";
import type { CustomerEventOutboxRecord } from "../schemas/customerEventOutbox.schema";
import type { ContactChangedEvent } from "../topics";
import type { CustomerUnsent } from "../interfaces/interfaces";
import type { Actor } from "../../../lib/rbac";
import { canManageSales } from "../../../lib/salesPolicy";
import { deliverCustomerEvents } from "./customerEvents.service";

// "Not sent — Send again" on a company's page: the changes of the company and its contacts that could not
// be published for good (quotes, sales, shipments and trucking keep the old names meanwhile, and the
// minute warning repeats), and a manager's action that publishes them again with a fresh count. One made
// obsolete by a newer change of the same record that was sent is cancelled instead, as it is when that one goes out.

const MANAGERS_ONLY = "Only a manager can send failed changes again";

type Row = Pick<CustomerEventOutboxRecord, "topic" | "event" | "lastError" | "updatedAt">;

function whatOf(row: Row): string {
  if (row.topic !== "contact-changed") return "company name and account type";
  const event = row.event as ContactChangedEvent;
  return `contact ${event.name.trim() || "without a name"}${event.deleted ? " (deleted)" : ""}`;
}

/** The failed changes as shown; null when nothing failed. */
export function unsentState(rows: Row[]): CustomerUnsent | null {
  if (!rows.length) return null;
  const latest = [...rows].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0]!;
  return { count: rows.length, what: [...new Set(rows.map(whatOf))], lastError: latest.lastError };
}

/** What the company and its contacts failed to pass on, for a manager's page; null for anyone else and when nothing failed. */
export async function customerUnsent(companyId: string, customerId: string, role: string): Promise<CustomerUnsent | null> {
  if (!canManageSales(role)) return null;
  return unsentState(await customerEventOutboxRepository.failedOfCustomer(companyId, customerId));
}

/**
 * Publishes the failed changes of the company and its contacts again: back to pending with a fresh count,
 * then sent straight away. Managers only. Returns how many, what is still failed afterwards, and whether any of
 * them did not go out yet (messaging still down): those are tried again by themselves.
 */
export async function sendCustomerEventsAgain(actor: Actor, customerId: string): Promise<{ requeued: number; unsent: CustomerUnsent | null; stillWaiting: boolean }> {
  if (!canManageSales(actor.role)) throw APIError.permissionDenied(MANAGERS_ONLY);
  const companyId = actor.companyID;
  if (!(await customerRepository.getByIdForCompany(customerId, companyId))) throw APIError.notFound("Customer not found");
  const failed = await customerEventOutboxRepository.failedOfCustomer(companyId, customerId);
  if (!failed.length) throw APIError.failedPrecondition("Nothing failed to send again");
  // Published, not sent as a user (the rows have no acting user): no identity to replace, as the gate's events for Trucking.
  const requeued = await customerEventOutboxRepository.requeueFailed(companyId, failed.map((r) => r.id), null);
  log.info("customers: failed changes sent again", { companyId, customerId, requeued: requeued.length, byUserId: actor.userID });
  await deliverCustomerEvents(customerId);
  const [stillFailed, stillWaiting] = await Promise.all([
    customerEventOutboxRepository.failedOfCustomer(companyId, customerId),
    customerEventOutboxRepository.anyWaiting(companyId, requeued.map((r) => r.id)),
  ]);
  return { requeued: requeued.length, unsent: unsentState(stillFailed), stillWaiting };
}
