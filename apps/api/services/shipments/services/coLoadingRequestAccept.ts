import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers, fx } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { companyUsers, requireUserEmail, userEmailOf } from "../../../lib/companyUsers";
import { WAREHOUSE_ROLE } from "../../../lib/warehouseRole";
import type { AgentCharge, RequestMoney, RequestScreening } from "../interfaces/interfaces";
import { chargeTotals } from "../lib/coLoadingAgentCharge";
import { sailingScreening, type ShipmentParties } from "../lib/coLoadingScreening";
import { canManageServices } from "../lib/coLoadingService";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingPartyScreeningRepository as screenings } from "../repositories/coLoadingPartyScreening.repository";
import { lastScreeningsOf } from "./coLoadingScreeningRead";

// What our people say when they accept an agent's booking, on a sailing or off any (Council Outlay 18, step 8): who has the
// new shipment in charge (K5), and that its parties may be dealt with (S8; owner's answer, 31 Dec 2026).

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

/** A request as its parties are screened: `shipmentId`, one of our shipments it names, whose own parties count. */
export interface RequestParties {
  id: string;
  kind: string | null;
  agentCustomerId: string;
  shipmentId: string | null;
  shipper: string;
  consignee: string;
}

/** The new shipment's Person in Charge: who was picked, else the service's first coordinator still in the company, else whoever accepts. */
export async function inChargeOf(picked: string | undefined, coordinatorIds: readonly string[], actor: Actor): Promise<string> {
  if (picked?.trim() || coordinatorIds.length > 0) {
    const users = await companyUsers();
    if (picked?.trim()) return requireUserEmail(picked, "Person in Charge", users);
    const coordinator = coordinatorIds.map((id) => users.find((u) => u.id === id && u.role !== WAREHOUSE_ROLE)).find((u) => u !== undefined);
    if (coordinator) return coordinator.email;
  }
  // A superadmin is no one's person in charge.
  return actor.role === "superadmin" ? "" : (await userEmailOf(actor.userID)).trim().toLowerCase();
}

/** How a request's parties stand in sanctions screening, judged as on a shipment: the Shipper and Consignee typed, and of routed cargo the agent, who becomes its Customer. */
export async function screeningOfRequest(request: RequestParties, companyId: string): Promise<RequestScreening> {
  let of: ShipmentParties[];
  if (request.shipmentId) of = await screenings.partiesOfShipments([request.shipmentId], companyId);
  else {
    const typed = { shipmentId: request.id, jobNumber: "", status: "", customerId: request.kind === "routed" ? request.agentCustomerId : null, customer: "", shipperId: null, shipper: request.shipper, consigneeId: null, consignee: request.consignee };
    of = [{ ...typed, typed: (await screenings.typedOf([typed], companyId)).get(request.id) }];
  }
  const known = await lastScreeningsOf(of, companyId);
  const { read, parties, unscreened, hits } = sailingScreening(of, known?.byId ?? null, businessDay(new Date()), CANCELLED_STATUS, known?.matchedByName, null, known?.validDays);
  return { read, unscreened, hits, parties: parties.map((p) => ({ name: p.name, roles: p.roles, state: p.state })) };
}

/** What a booking's amounts come to, and which of their currencies the agent is not billed in (Council Outlay 18, M5); null with no amounts. What can't be read is left out. */
export async function moneyOfRequest(charges: readonly AgentCharge[], agentCustomerId: string): Promise<RequestMoney | null> {
  if (charges.length === 0) return null;
  const [rates, usual] = await Promise.all([
    fx.fxRatesOn({}).then((on) => new Map(on.rates.map((r) => [r.currency, r.rate]))).catch((err: unknown) => {
      log.warn(err, "Co-Loading: the rates for an agent's amounts could not be read");
      return null;
    }),
    customers.customerGet({ id: agentCustomerId }).then(({ customer: c }) => [c.currency, ...c.secondaryCurrencies].filter(Boolean)).catch((err: unknown) => {
      log.warn(err, "Co-Loading: the currencies an agent is billed in could not be read", { agentCustomerId });
      return [] as string[];
    }),
  ]);
  const totals = chargeTotals(charges, rates);
  return { totals, usual, unusual: usual.length ? totals.map((x) => x.currency).filter((c) => !usual.includes(c)) : [] };
}

export const SCREENING_REASON_MAX = 300;

/**
 * Refuses to accept a request whose parties may not be dealt with: one that matched is a manager's to accept, with a written
 * reason; while the Customer Database does not answer, a manager's too. A party nobody screened yet is only a warning.
 * Answers what our own record keeps of it, "" for nothing.
 */
export async function requireScreened(request: RequestParties, reason: string | undefined, actor: Actor): Promise<string> {
  const { read, hits, parties } = await screeningOfRequest(request, actor.companyID);
  const isManager = canManageServices(actor.role);
  if (hits > 0) {
    const names = parties.filter((p) => p.state === "match" || p.state === "possible_match").map((p) => p.name);
    const matched = `${names.join(", ")} matched in sanctions screening`;
    if (!isManager) throw APIError.permissionDenied(`${matched}: only a manager accepts this booking.`);
    const why = (reason ?? "").trim();
    if (!why) throw APIError.failedPrecondition(`${matched}: write why the booking is accepted all the same.`);
    if (why.length > SCREENING_REASON_MAX) throw APIError.invalidArgument(`Keep the reason to ${SCREENING_REASON_MAX} characters.`);
    return `${matched}. Accepted all the same: ${why}`;
  }
  if (!read && !isManager) throw APIError.unavailable("The parties' sanctions screening could not be read from the Customer Database: try again in a moment. Until then only a manager accepts this booking.");
  return read ? "" : "The parties' sanctions screening could not be read when it was accepted";
}
