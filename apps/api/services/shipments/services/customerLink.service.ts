import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { appUrl } from "../../../lib/appUrl";
import { businessDay } from "../../../lib/businessDate";
import type { PublicShipmentStatus, ShipmentCustomerLink } from "../interfaces/interfaces";
import { LINK_INVALID, LINK_TOO_OFTEN, customerLinkUrl, hashLinkToken, linkAskAllowed, linkMayOpen, linkOpenUntil, looksLikeLinkToken, newLinkToken, publicStatusOf } from "../lib/customerLink";
import { buildTracking } from "../lib/trackingTimeline";
import { userNames } from "../../../lib/userNames";
import { withSuperadminNames } from "../../../lib/superadminNames";
import { containerRepository } from "../repositories/container.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentCustomerLinkRepository } from "../repositories/shipmentCustomerLink.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import { DETAILS_REFUSAL } from "../lib/shipmentEditRule";
import { TRACKING_EVENTS_LIMIT, type TrackingActor } from "./tracking.service";
import { shipmentService } from "./shipment.service";
import { ourContact } from "./ourContact";
import { pickupReadyOf } from "./pickupReadyOf";
import { customerPodsOf } from "./customerPods";
import { attachmentBucket } from "../storage/attachmentBucket";
import type { FileContent } from "../../../lib/fileContent";

class CustomerLinkService {
  private async requireShipment(shipmentId: string, companyId: string) {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound("Shipment not found");
    return shipment;
  }

  private async assertMayChange(shipmentId: string, actor: TrackingActor) {
    const shipment = await this.requireShipment(shipmentId, actor.companyID);
    if (!(await shipmentService.mayChangeDetails(shipment, actor.userID, actor.role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
    return shipment;
  }

  /** The shipment's link as the desk sees it. The URL itself can't be told again. */
  async get(shipmentId: string, companyId: string, now = new Date()): Promise<ShipmentCustomerLink | null> {
    const shipment = await this.requireShipment(shipmentId, companyId);
    const link = await shipmentCustomerLinkRepository.liveOf(shipmentId, companyId);
    if (!link) return null;
    // Who made it reads by name (the e-mail for a user with none), as the Tracking tab's timeline beside it
    // (mock test of 21 Nov; review of system-22).
    const names = await withSuperadminNames(await userNames(), [link.createdById]);
    return {
      createdAt: link.createdAt.toISOString(),
      createdBy: names.get(link.createdById) ?? "",
      lastOpenedAt: link.lastOpenedAt?.toISOString() ?? null,
      openUntil: linkOpenUntil(shipment.actualDeliveryDate),
      open: linkMayOpen(shipment, businessDay(now)),
    };
  }

  /** A new link, in place of any earlier one. The answer is the only time the URL is known. */
  async create(shipmentId: string, actor: TrackingActor, now = new Date()): Promise<{ url: string; link: ShipmentCustomerLink }> {
    const shipment = await this.assertMayChange(shipmentId, actor);
    if (!linkMayOpen(shipment, businessDay(now))) throw APIError.failedPrecondition("This job is cancelled or was delivered too long ago for a link");
    const { token, hash } = newLinkToken();
    // In the shipment's write turn: a second click at the same moment waits, then replaces this link.
    await shipmentRepository.writeTurn(shipmentId, actor.companyID, (tx) =>
      shipmentCustomerLinkRepository.replace(tx, { companyId: actor.companyID, shipmentId, tokenHash: hash, createdById: actor.userID }),
    );
    return { url: customerLinkUrl(appUrl(), token), link: (await this.get(shipmentId, actor.companyID, now))! };
  }

  async revoke(shipmentId: string, actor: TrackingActor): Promise<void> {
    await this.assertMayChange(shipmentId, actor);
    if (!(await shipmentCustomerLinkRepository.revoke(shipmentId, actor.companyID, actor.userID))) throw APIError.notFound("This shipment has no link");
  }

  /**
   * The link that opens for this token today, with its shipment; null for every one that doesn't, alike. A link asked
   * too often is refused here, before anything else is read, asked or written for it.
   */
  private async openLink(token: string, now: Date) {
    if (!looksLikeLinkToken(token)) return null;
    const link = await shipmentCustomerLinkRepository.liveByHash(hashLinkToken(token));
    if (!link) return null;
    if (!linkAskAllowed(link.id)) throw APIError.resourceExhausted(LINK_TOO_OFTEN);
    const shipment = await shipmentRepository.getByIdForCompany(link.shipmentId, link.companyId);
    if (!shipment || !linkMayOpen(shipment, businessDay(now))) return null;
    return { link, shipment };
  }

  /**
   * A POD the customer downloads from the page (Owl Council 3, S5): only through a link that opens today, and only
   * a POD the page offers now (asked again, so a POD voided or replaced since is no longer handed out). Null otherwise.
   */
  async podContent(token: string, podId: string, now = new Date()): Promise<FileContent | null> {
    const opened = await this.openLink(token, now);
    if (!opened) return null;
    const pod = (await customerPodsOf(opened.link.shipmentId, opened.link.companyId)).find((p) => p.id === podId.toLowerCase());
    if (!pod) return null;
    try {
      return { fileName: pod.fileName, fileType: pod.fileType, buffer: await attachmentBucket.download(pod.storageKey) };
    } catch (err) {
      log.warn(err, "customer link: POD file missing from storage", { attachmentId: pod.id });
      return null;
    }
  }

  /** The customer's page: the token is the only key, and every link that doesn't open answers alike. */
  async publicStatus(token: string, now = new Date()): Promise<PublicShipmentStatus> {
    const opened = await this.openLink(token, now);
    if (!opened) throw APIError.notFound(LINK_INVALID);
    const { link, shipment } = opened;
    const { companyId, shipmentId } = link;
    const [events, customsStatus, containers, our, shown, warehouse, pods] = await Promise.all([
      shipmentTrackingEventRepository.listByShipmentId(shipmentId, companyId, TRACKING_EVENTS_LIMIT),
      shipmentService.customsStatusOf(shipment, companyId),
      containerRepository.listByShipmentId(shipmentId, companyId),
      ourContact(companyId),
      // The pieces and weight as the job page shows them (the cargo lines' totals win over typed values). Read
      // with no login of the company's: its Booked Dimensions are never filled from here (review of system-23).
      shipmentService.getById(shipmentId, companyId, { fillBookedDimensions: false }),
      // "Ready for pick-up" from the warehouse (Owl Council 2, S9): only once the release's prepayment stop is clear
      // and the shipment says the customer collects (Test Council S5-01, S5-02); else only that the cargo is in our
      // warehouse.
      pickupReadyOf(shipmentId, companyId),
      // The PODs we stand behind (Owl Council 3, S5): checked by our team, not voided, not replaced.
      customerPodsOf(shipmentId, companyId),
    ]);
    // No names, audit or ticks go in, so none can come out.
    const { milestones } = buildTracking({ shipment, customsStatus, audit: [], changesCapped: false, events, notices: [], mayChangeDetails: false, tasks: [], names: new Map(), invoiced: null, now });
    // Knowing it was opened isn't worth failing the customer's page for.
    await shipmentCustomerLinkRepository.touchOpened(link.id, now).catch((err: unknown) => log.warn(err, "customer link: could not note the opening", { shipmentId }));
    const cargo = { pcs: shown?.pcs ?? shipment.pcs, typeOfPackages: shown?.typeOfPackages ?? shipment.typeOfPackages, totalGrossWeightKg: shown?.totalGrossWeightKg ?? "" };
    return publicStatusOf({ ...shipment, ...cargo }, milestones, containers.map((c) => c.containerNumber).filter(Boolean), our, now, warehouse.pickupReady, pods, warehouse.inWarehouse);
  }
}

export const customerLinkService = new CustomerLinkService();
