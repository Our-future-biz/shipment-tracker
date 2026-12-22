import { APIError } from "encore.dev/api";
import type { Actor } from "../../../lib/rbac";
import { quoteEditRefusal } from "../../../lib/salesPolicy";
import type { CompanyUser } from "../../../lib/companyUsers";
import type { SalesQuoteRecord } from "../schemas/quote.schema";
import { matchOwnerLabel } from "../utils/ownerMatch.utils";
import { stateOf } from "../utils/quoteLifecycle.utils";
import type { People } from "./people";

/**
 * Whose quote it is, by user id; null for nobody's. An owner text nobody compared with the users yet
 * may name a colleague: the quote is judged as theirs in the gap before the matching has run.
 */
export function ownerOf(quote: SalesQuoteRecord, users: CompanyUser[]): string | null {
  const { ownerUserId, ownerLabel } = stateOf(quote);
  return ownerUserId ?? (quote.ownerMatchCheckedAt ? null : matchOwnerLabel(ownerLabel, users));
}

/**
 * THE ONE CHECK every change of a quote by a user goes through - a save, a status, a validity, a
 * follow-up, a price, a revision, a question to a manager or the warehouse: refused to anybody but
 * the person in Quoted by and the managers (salesPolicy.quoteEditRefusal). Asked on the quote as
 * locked. Not for what the app does with a quote for others: a shipment that names it
 * (syncShipments), a manager's or the warehouse's answer, a copy of it.
 */
export function requireEdit(actor: Actor, quote: SalesQuoteRecord, people: People): void {
  const ownerUserId = ownerOf(quote, people.users);
  const refusal = quoteEditRefusal(actor, { ownerUserId, ownerName: (ownerUserId && people.emails.get(ownerUserId)) || stateOf(quote).ownerLabel });
  if (!refusal) return;
  // An owner text not compared with the users yet, and the users could not be read: it may be their own quote.
  if (ownerUserId === null && !people.users.length && !quote.ownerMatchCheckedAt && stateOf(quote).ownerLabel) {
    throw APIError.unavailable("Whose quote this is could not be read — try again in a moment");
  }
  throw APIError.permissionDenied(refusal);
}
