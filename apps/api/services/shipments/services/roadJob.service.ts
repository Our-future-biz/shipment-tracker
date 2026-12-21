import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { personEmail } from "../../../lib/cockpitPeopleRules";
import { companyUsers, type CompanyUser } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { shipmentRepository } from "../repositories/shipment.repository";
import { billingStatusFor, TRUCKING_JOB_CREATED_STATUS } from "../lib/roadBilling";
import { personIn, TRUCKING_PREFIX } from "../lib/people";
import { isTruckingJob } from "../lib/trackingEvents";
import { shipmentService } from "./shipment.service";
import type { RoadJobBasics, RoadJobInput } from "../interfaces/interfaces";

// What Trucking needs of Shipments: a "Road / Domestic" job made for a domestic-only order, the
// basics of its jobs, and the Billing step once every consignment of a job has its POD. Writes go
// through the shipment service, so the field rules and the audit log apply as to any write.

const MAX_IDS = 500;

class RoadJobService {
  /**
   * The e-mail of the user of the company Trucking acts for - people are recorded by e-mail. ""
   * when there is no such user: Trucking's service identity ("Trucking (system)", which the
   * company's users list leaves out). Throws unavailable when the users could not be read: a write
   * that names a person does not name nobody because auth did not answer (lib/companyUsers userEmailOf).
   */
  private async userEmail(userId?: string): Promise<string> {
    if (!userId) return "";
    let users: CompanyUser[];
    try {
      users = await companyUsers();
    } catch (err) {
      log.warn(err, "road job user not looked up");
      throw APIError.unavailable("The company's users could not be read just now - try again in a moment");
    }
    return users.find((u) => u.id === userId)?.email ?? "";
  }

  /** The same for a new job, which is made all the same when the users can't be read (null): by nobody, just "Trucking". */
  private creatorEmail(userId?: string): Promise<string | null> {
    return this.userEmail(userId).catch(() => null);
  }

  /**
   * Who made the job, as its Created By says: "Trucking · <e-mail>" for the user of the company
   * Trucking acts for (`email`). Without such a user what Trucking sent stays only when it names
   * nobody ("Trucking", "Trucking · Trucking (system)"); a name it sends is never stored, just "Trucking".
   */
  private createdBy(sent: string, email: string): string {
    if (email) return TRUCKING_PREFIX + email;
    return personIn("createdBy", sent) ? "Trucking" : sent;
  }

  /**
   * A new Road Freight job (Full Load, or Consolidation for LTL) for a domestic order; the job
   * number is the next CZ one. `userId`: the user Trucking acts for - when that is a signed-in user
   * of the company, the job is theirs from the start: they are its Handled By (Council Outlay 11,
   * D10), so it is not born as a job nobody handles. One the system made (Trucking's service
   * identity) names nobody: no person stands behind it. `handledByUnread`: the users could not be read, so
   * who made it is not in its Handled By yet - Trucking then owes it (nameHandledBy), as on a job nobody handles.
   */
  async create(companyId: string, input: RoadJobInput, userId?: string): Promise<{ shipmentId: string; jobNumber: string; handledByUnread: boolean }> {
    if (!isUuid(input.customerId)) throw APIError.invalidArgument("Unknown customer");
    const read = await this.creatorEmail(userId);
    const creator = read ?? "";
    const createdBy = this.createdBy(input.createdBy, creator);
    const { shipment } = await shipmentService.create(companyId, {
      customerId: input.customerId,
      customer: input.customerName,
      shipper: input.shipper,
      consignee: input.consignee,
      freightMode: "Road Freight",
      tradeDirection: "Domestic",
      status: TRUCKING_JOB_CREATED_STATUS,
      loadType: input.loadType === "Consolidation" ? "Consolidation" : "Full Load",
      department: "Road Department",
      serviceName: "Domestic",
      pickupAddress: input.pickupAddress,
      pickupSiteId: input.pickupSiteId,
      pickupPostcode: input.pickupPostcode,
      pickupCountry: input.pickupCountry,
      deliveryAddress: input.deliveryAddress,
      deliverySiteId: input.deliverySiteId,
      deliveryPostcode: input.deliveryPostcode,
      deliveryCountry: input.deliveryCountry,
      pickupDate: input.pickupDate,
      pickupTime: input.pickupTime,
      plannedDeliveryDate: input.plannedDeliveryDate ?? "",
      cargoDescription: input.cargoDescription,
      customerReference: input.customerReference,
      // A quote named here is linked to the job (not marked Won, its costs not copied: Trucking pushes its own).
      salesNumber: input.quoteNumber ?? "",
      createdBy,
      ...(creator ? { personInCharge: creator } : {}),
    }, undefined, { allowUnfinishedQuote: true });
    return { shipmentId: shipment.id, jobNumber: shipment.jobNumber, handledByUnread: read === null };
  }

  /**
   * Takes back a job Trucking made a moment ago for a consignment that then could not be saved (two
   * bookings of one quote at once, a database error): deleted as any job is - the quote it named
   * loses it, the services keeping rows for it hear of it. Only a job Trucking created, never one
   * that is invoiced; one already gone is fine.
   */
  async retire(companyId: string, shipmentId: string, userId: string, role: string): Promise<void> {
    const existing = isUuid(shipmentId) ? await shipmentRepository.getByIdForCompany(shipmentId, companyId) : null;
    if (!existing) return;
    if (!existing.createdBy.startsWith("Trucking")) throw APIError.failedPrecondition("Only a job Trucking created can be taken back by Trucking");
    await shipmentService.softDelete(shipmentId, companyId, userId, role);
  }

  /**
   * Names the user who booked a consignment on this job in its Handled By, when nobody is named
   * (Council Outlay 16, D18): an app's write like the Billing step, with its history line. Only on a
   * Trucking job (Domestic, Road Department) - D18 names the owner of the ROAD job: whoever books a
   * delivery truck on a sea or an air job does not become that job's Handled By. Nobody is ever
   * replaced: one named meanwhile stays, so a call that comes twice or late changes nothing. Nothing
   * for Trucking's service identity, no person. Refused as unavailable when the users can't be read,
   * so Trucking's outbox sends it again rather than settle it with nobody named.
   */
  async nameHandledBy(companyId: string, shipmentId: string, userId: string): Promise<void> {
    const existing = isUuid(shipmentId) ? await shipmentRepository.getByIdForCompany(shipmentId, companyId) : null;
    if (!existing) throw APIError.notFound("Shipment not found");
    if (!isTruckingJob(existing) || personEmail(existing.personInCharge)) return;
    const email = await this.userEmail(userId);
    if (!email) return;
    await shipmentService.update(shipmentId, companyId, { personInCharge: email }, userId, undefined, undefined, (current) => {
      if (personEmail(current.personInCharge)) throw APIError.aborted("The job was given a Handled By meanwhile");
    });
  }

  /** The company's live jobs among `ids`; deleted or unknown ones are left out. */
  async basics(companyId: string, ids: string[]): Promise<RoadJobBasics[]> {
    const wanted = [...new Set((ids ?? []).filter(isUuid))];
    if (wanted.length > MAX_IDS) throw APIError.invalidArgument(`At most ${MAX_IDS} jobs at once`);
    return shipmentRepository.basicsByIds(companyId, wanted);
  }

  /**
   * Moves the job to "Billing" (every consignment has its POD) unless it is already Billing or
   * Billed, or cancelled. Answers the status the job has now and whether this call changed it.
   */
  async markBilling(companyId: string, shipmentId: string, userId: string): Promise<{ status: string; changed: boolean }> {
    const existing = isUuid(shipmentId) ? await shipmentRepository.getByIdForCompany(shipmentId, companyId) : null;
    if (!existing) throw APIError.notFound("Shipment not found");
    const next = billingStatusFor(existing.status, existing.tradeDirection);
    if (!next) return { status: existing.status, changed: false };
    const shipment = await shipmentService.update(shipmentId, companyId, { status: next }, userId);
    return { status: shipment.status, changed: true };
  }
}

export const roadJobService = new RoadJobService();
