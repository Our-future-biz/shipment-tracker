import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { isUuid } from "../../../lib/uuid";
import type { SailingCopyResult, SailingShipmentFacts } from "../interfaces/interfaces";
import { emptyToFill, LINK_AT_ONCE_MAX, shipmentFactsDiff, type CopiedField, type FactChange } from "../lib/coLoadingSailing";
import { arrivalOf } from "../lib/coLoadingSettings";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceService } from "./coLoadingService.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { shipmentService } from "./shipment.service";

// A sailing's facts on its shipments (Council Outlay 14, A3): what differs between a sailing and the
// shipments in its box, and "Copy to linked shipments" - the vessel, the voyage, the departure as
// ETD and the ETA worked out from its service's transit days written to the shipments picked, by hand, after a preview.
// Each shipment is written through its own update, so its rules hold (who may change its details,
// its locks, its history): one that refuses is named and kept "To put right by hand", and the others are still written.
class CoLoadingCopyService {
  private async sailingOf(id: string, companyId: string) {
    const sailing = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    return sailing;
  }

  /** The sailing's ETA, worked out; null where its departure or its service's transit days are not known, or the service cannot be read. */
  private async etaOf(sailing: { serviceId: string; departureDate: string | null }, companyId: string): Promise<string | null> {
    try {
      return arrivalOf(sailing.departureDate, await coLoadingServiceService.get(sailing.serviceId, companyId)).etaPort;
    } catch (err) {
      log.warn(err, "Co-Loading: a sailing's service could not be read for its ETA; none is offered", { serviceId: sailing.serviceId });
      return null;
    }
  }

  /** Every linked shipment beside the sailing's facts. Read by everyone. */
  async facts(sailingId: string, companyId: string): Promise<SailingShipmentFacts[]> {
    const sailing = await this.sailingOf(sailingId, companyId);
    const [eta, linked] = await Promise.all([this.etaOf(sailing, companyId), repo.shipmentFacts(sailing.id, companyId)]);
    return linked.map((s) => ({ shipmentId: s.id, jobNumber: s.jobNumber, ...shipmentFactsDiff(sailing, s, CANCELLED_STATUS, eta) }));
  }

  /**
   * Writes the sailing's facts to the shipments picked. Judged again on each shipment as it is now:
   * one that is skipped, or already agrees, is left alone. Not while the service is closed.
   */
  async copy(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string; role: string }): Promise<SailingCopyResult> {
    const ids = new Set(shipmentIds);
    if (ids.size === 0) throw APIError.invalidArgument("Pick the shipments to copy to.");
    if (ids.size > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    const sailing = await this.sailingOf(sailingId, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const eta = arrivalOf(sailing.departureDate, service).etaPort;
    const linked = (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => ids.has(s.id));
    const result: SailingCopyResult = { copied: 0, refused: [] };
    for (const s of linked) {
      const diff = shipmentFactsDiff(sailing, s, CANCELLED_STATUS, eta);
      if (diff.skipped || diff.changes.length === 0) continue;
      // Its own rules refused it (not its Person in Charge, a locked field): named, and the rest go on.
      const reason = await this.write(s.id, diff.changes, actor);
      if (reason === null) result.copied += 1;
      else result.refused.push({ jobNumber: s.jobNumber, reason });
    }
    await coLoadingTodoService.keep(sailing.id, result.refused.map((r) => `${r.jobNumber}: the sailing's vessel and dates were not written - ${r.reason}`), actor);
    return result;
  }

  /** Writes these changes onto one shipment through its own save; null once written, else why not. */
  private async write(shipmentId: string, changes: readonly FactChange[], actor: { userID: string; companyID: string; role: string }): Promise<string | null> {
    const data: Partial<Record<CopiedField, string>> = Object.fromEntries(changes.map((c) => [c.field, c.next]));
    try {
      await shipmentService.update(shipmentId, actor.companyID, data, actor.userID, actor.role);
      return null;
    } catch (err) {
      if (err instanceof APIError) return err.message;
      log.warn(err, "Co-Loading copy to shipment failed", { shipmentId });
      return "It could not be saved.";
    }
  }

  /**
   * Shipments just put on the sailing take its facts where they have none (Council Outlay 19, K1, D1): a field that holds
   * another value is never written over - `differs` names those shipments, and the page asks with old and new. Never
   * throws: the link stands, and what was not written is a note, one for all the shipments refused for the same reason.
   */
  async fillEmpty(sailingId: string, shipmentIds: readonly string[], actor: { userID: string; companyID: string; role: string }, notes: string[]): Promise<{ filled: number; differs: string[] }> {
    const done = { filled: 0, differs: [] as string[] };
    try {
      const sailing = await this.sailingOf(sailingId, actor.companyID);
      const eta = await this.etaOf(sailing, actor.companyID);
      const refused = new Map<string, string[]>();
      for (const s of (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((x) => shipmentIds.includes(x.id))) {
        const diff = shipmentFactsDiff(sailing, s, CANCELLED_STATUS, eta);
        if (diff.skipped) continue;
        const { fill, ask } = emptyToFill(diff.changes);
        if (ask.length > 0) done.differs.push(s.id);
        if (fill.length === 0) continue;
        const reason = await this.write(s.id, fill, actor);
        if (reason === null) done.filled += 1;
        else refused.set(reason, [...(refused.get(reason) ?? []), s.jobNumber]);
      }
      for (const [reason, jobs] of refused) notes.push(`${jobs.join(", ")}: the sailing's vessel and dates were not written - ${reason}`);
    } catch (err) {
      notes.push("The shipments were linked, but the sailing's vessel and dates could not be written to them: copy them from Linked shipments.");
      log.warn(err, "Co-Loading: the sailing's facts could not be filled in on linked shipments", { sailingId });
    }
    return done;
  }
}

export const coLoadingCopyService = new CoLoadingCopyService();
