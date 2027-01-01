import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { companyUsers, companyUsersWithRoles } from "../../../lib/companyUsers";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { isScreeningHit } from "../../../lib/screening";
import { isUuid } from "../../../lib/uuid";
import { matchNotice, tellsOfMatch } from "../lib/coLoadingMatchNotice";
import { nameKeyOf, sailingScreening, type ScreenedParty } from "../lib/coLoadingScreening";
import { canManageServices } from "../lib/coLoadingService";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../repositories/coLoadingService.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { lastScreeningsOf } from "./coLoadingScreeningRead";

/** The moment of a screening is another service's clock: a line written a little before it is looked at too. */
const CLOCKS_APART_MS = 5_000;

// A match is told at once (Council Outlay 19, C6): when a screening finds a match or a possible match, each shipment that
// names the party on a sailing not finished gets one line in its chat, tagging the service's coordinators, the managers
// and the shipment's Person in Charge. Told once however often it is asked: the line itself is looked for first.
class CoLoadingMatchNoticeService {
  /**
   * A company of the Customer Database was saved: when its screening is a hit, its shipments - and those that type its name
   * by hand - are told. Read as it is now, not from the event. Only shipments linked before the screening: whoever links
   * one afterwards sees the match on the screen. Throws, for the event to come again.
   */
  async companyScreened(customerId: string, companyId: string): Promise<number> {
    // An event runs with nobody signed in: asked as the company's service identity.
    const as = await serviceActor(companyId);
    const { parties } = await customers._internalScreeningOf({ customerIds: [customerId], withDeleted: true }, { authData: as });
    const last = parties[0];
    if (!last?.screenedAt || !isScreeningHit(last.result)) return 0;
    const id = customerId.toLowerCase();
    return this.tell((p) => p.customerId === id || p.recorded?.company?.id === id, new Date(last.screenedAt), companyId, as.userID);
  }

  /** A match or a possible match recorded for a name typed by hand: every sailing not finished that carries the name. Never throws: it is recorded either way. */
  async nameScreened(name: string, companyId: string, authorId: string): Promise<void> {
    try {
      const key = nameKeyOf(name);
      await this.tell((p) => p.customerId === null && nameKeyOf(p.name) === key, null, companyId, isUuid(authorId) ? authorId : (await serviceActor(companyId)).userID);
    } catch (err) {
      log.error(err, "Co-Loading: a screening match could not be told in the shipments' chats", { companyId });
    }
  }

  /** `screenedAt`: when the party was screened; null: when each party's own record says. How many lines were written. */
  private async tell(about: (party: ScreenedParty) => boolean, screenedAt: Date | null, companyId: string, authorId: string): Promise<number> {
    const sailings = await repo.notFinished(companyId);
    if (sailings.length === 0) return 0;
    const as = await serviceActor(companyId);
    const services = new Map((await coLoadingServiceRepository.list(companyId)).map((s) => [s.id, s]));
    const parties = await repo.partiesOf(sailings.map((s) => s.id), companyId);
    const agentIds = [...services.values()].flatMap((s) => (s.handlingAgentId ? [s.handlingAgentId] : []));
    const known = await lastScreeningsOf(parties, companyId, agentIds, as);
    if (!known) throw new Error("The Customer Database could not be read");
    const day = businessDay(new Date());
    const found = sailings.flatMap((sailing) => {
      const service = services.get(sailing.serviceId);
      const own = parties.filter((p) => p.sailingId === sailing.id);
      const of = (shipment: (typeof own)[number], agentId: string | null) =>
        sailingScreening([shipment], known.byId, day, CANCELLED_STATUS, known.matchedByName, agentId ? { id: agentId, name: "The service's handling agent" } : null, known.validDays).parties.find((p) => isScreeningHit(p.state) && about(p));
      const named = own.flatMap((shipment) => {
        const party = of(shipment, null);
        return party ? [{ shipment, party, sailing, service }] : [];
      });
      if (named.length > 0 || !service?.handlingAgentId) return named;
      // The service's handling agent is on no one shipment: said once, on the first in the box.
      const first = own.find((s) => s.status !== CANCELLED_STATUS && s.loadState !== "short_shipped");
      const party = first && of(first, service.handlingAgentId);
      return party ? [{ shipment: first, party, sailing, service }] : [];
    });
    if (found.length === 0) return 0;
    const [users, withRoles] = await Promise.all([companyUsers(as), companyUsersWithRoles(as)]);
    const managers = withRoles.filter((u) => canManageServices(u.role));
    let told = 0;
    for (const { shipment, party, sailing, service } of found) {
      const at = screenedAt ?? new Date(party.screenedAt!);
      if (shipment.linkedAt > at) continue;
      const people = await repo.peopleOf(shipment.shipmentId, companyId);
      if (!people) continue;
      const coordinators = users.filter((u) => service?.coordinatorIds.includes(u.id));
      const notice = matchNotice(people, party, { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), stage: sailing.stage }, users, [...coordinators, ...managers], authorId);
      const written = await shipmentCommentRepository.createUnless(
        companyId,
        { shipmentId: shipment.shipmentId, authorId, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) },
        new Date(at.getTime() - CLOCKS_APART_MS),
        (messages) => messages.some((m) => tellsOfMatch(m, party)),
      );
      if (written) told += 1;
    }
    return told;
  }
}

export const coLoadingMatchNoticeService = new CoLoadingMatchNoticeService();
