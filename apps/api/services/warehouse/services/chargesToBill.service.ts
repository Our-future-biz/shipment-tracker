import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "./gateMovement.service";
import {
  acceptedPrice,
  CHARGE_ACCEPTED_EVENT,
  chargeOfRef,
  chargeRef,
  chargesToBill,
  dismissalOf,
  dismissDenied,
  dismissedEvent,
  dismissRefusal,
  daysSinceInvoice,
  isChargeKey,
  leftAfterWaiver,
  linesTogether,
  proposalToAdd,
  proposedAgainEvent,
  storageDaysSetAside,
  waivedCharge,
  waivedRefusal,
  withAccepted,
  withdrawnCharge,
  type ChargeToBill,
  type JobSellingLine,
  type JobSellingPick,
} from "./chargesToBill";
import { userName } from "./users";
import { assertMaxChars } from "../../../lib/textLength";

const BAD_IDS = "The shipment or gate record id is not valid";
const NO_SUCH_CHARGE = "The warehouse bills no such charge — storage, stripping, stuffing, re-weigh, labels or survey";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The charges of one gate record of a job. */
export interface PositionCharges {
  movementId: string;
  /** The position's reference (WCZ...), else the gate reference. */
  ref: string;
  /** The cargo has left (released, or gone in its container): the storage days are final. */
  left: boolean;
  charges: ChargeToBill[];
}

class ChargesToBillService {
  /**
   * What the warehouse did for a job that may be charged, per gate record (archived ones left out),
   * each line with the selling line it was accepted as. `invoicingRead` false: Invoicing could not
   * be asked, so nothing says what is accepted already - the screen then offers no Add.
   */
  async forShipment(companyId: string, shipmentId: string): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; selling: JobSellingPick[] }> {
    if (!UUID.test(shipmentId)) throw APIError.invalidArgument("The shipment id is not valid");
    const rows = (await gateMovementRepository.listForShipments([shipmentId], companyId)).filter((m) => !m.deletedAt);
    if (!rows.length) return { positions: [], invoicingRead: true, selling: [] };
    const items = await gateMovementService.itemsFor(rows, companyId);
    let lines: Awaited<ReturnType<typeof invoicing._internalWarehouseChargeList>>["lines"] = [];
    // The job's selling lines no warehouse charge made: shown beside a proposal of the same charge code (S4-05).
    let others: JobSellingLine[] = [];
    let invoicingRead = true;
    try {
      const read = await invoicing._internalWarehouseChargeList({ shipmentId });
      lines = read.lines;
      others = read.others ?? [];
    } catch (err) {
      log.warn(err, "charges to bill: the job's selling lines could not be read", { shipmentId });
      invoicingRead = false;
    }
    const ofRef = (ref: string) => lines.filter((l) => l.ref === ref);
    const positions = items
      .map((m) => {
        const proposed = chargesToBill({ id: m.id, ref: m.positionRef || m.gateRef, storage: m.storage, events: m.events }).map((p) => withAccepted(p, linesTogether(ofRef(p.ref)), { events: m.events, others, lines: ofRef(p.ref) }));
        // A line accepted for this record that nothing proposes now (its work voided since) still bills: it stays on the card, withdrawn.
        const current = new Set(proposed.map((p) => p.ref));
        const withdrawn = lines.flatMap((l) => {
          const of = chargeOfRef(l.ref);
          return of && of.movementId === m.id.toLowerCase() && !current.has(chargeRef(of.movementId, of.key)) ? [withdrawnCharge(of.key, l)] : [];
        });
        return { movementId: m.id, ref: m.positionRef || m.gateRef, left: !!m.impRelease || !!m.leftAt, charges: [...proposed, ...withdrawn] };
      })
      .filter((p) => p.charges.length > 0);
    // What the release gates' "invoiced" tick may name: the warehouse's own lines first (S4-Q2).
    const selling: JobSellingPick[] = [
      ...lines.map((l) => ({ sellingId: l.sellingId, description: l.description, amount: l.amount, currency: l.currency, charge: l.ref.split(":")[2] ?? "" })),
      ...others.map((o) => ({ sellingId: o.sellingId, description: o.description, amount: o.amount, currency: o.currency, charge: "" })),
    ];
    return { positions, invoicingRead, selling };
  }

  /**
   * A proposed charge is set aside (Test Council S4-05): "already billed" - the job's Selling holds
   * it another way, the quote's line or one typed by hand - or "not chargeable". Who and why go to
   * the gate record's History, and the proposal leaves the "to add" count. `again` takes that back.
   * Nothing is written to the job. Storage set aside comes back by itself when its days grow.
   */
  async dismiss(
    companyId: string,
    userId: string,
    shipmentId: string,
    movementId: string,
    key: string,
    input: { how?: string; reason?: string; again?: boolean },
    role = "user",
  ): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; selling: JobSellingPick[] }> {
    assertMaxChars(input.reason, 500, "The reason");
    if (!UUID.test(shipmentId) || !UUID.test(movementId)) throw APIError.invalidArgument(BAD_IDS);
    if (!isChargeKey(key)) throw APIError.invalidArgument(NO_SUCH_CHARGE);
    // Live or archived: an archived record is refused in its own words below, not as one of another shipment (WHC-1905).
    const row = await gateMovementRepository.findByIdAny(movementId, companyId);
    if (!row || row.shipmentId !== shipmentId) throw APIError.notFound("This gate record is not of the shipment");
    if (row.deletedAt) throw APIError.failedPrecondition("The gate record is archived");
    const [m] = await gateMovementService.itemsFor([row], companyId);
    const proposal = chargesToBill({ id: m!.id, ref: m!.positionRef || m!.gateRef, storage: m!.storage, events: m!.events }).find((p) => p.key === key);
    if (!proposal) throw APIError.failedPrecondition("Nothing of this kind is to bill on the gate record any more — reload");
    const standing = dismissalOf(m!.events, proposal);
    const at = new Date().toISOString();
    if (input.again) {
      // Nothing set aside (any more): asked twice, or the storage grew meanwhile - nothing to write.
      if (standing) await gateMovementRepository.appendEvents(movementId, companyId, [proposedAgainEvent(proposal, at, await userName(userId))]);
      return this.forShipment(companyId, shipmentId);
    }
    const refusal = dismissRefusal(input);
    if (refusal) throw APIError.invalidArgument(refusal);
    const denied = dismissDenied(proposal, (input.how ?? "").trim(), ["manager", "admin", "superadmin"].includes(role));
    if (denied) throw APIError.permissionDenied(denied);
    // On the job's Selling already: there is nothing left to set aside. Invoicing not answering is said in our words (review minor 9).
    const { lines } = await invoicing._internalWarehouseChargeList({ shipmentId }).catch((err) => {
      log.warn(err, "charges to bill: the job's selling lines could not be read for a set-aside", { shipmentId });
      throw APIError.unavailable("Invoicing could not be asked what is on the job already — try again in a moment");
    });
    if (lines.some((l) => l.ref === proposal.ref)) throw APIError.failedPrecondition(`${proposal.label} is on the job's Selling already — change or delete that line on Costs Breakdown`);
    await gateMovementRepository.appendEvents(movementId, companyId, [dismissedEvent(proposal, (input.how ?? "").trim(), input.reason ?? "", at, await userName(userId))]);
    return this.forShipment(companyId, shipmentId);
  }

  /**
   * Operations accept one proposed charge: it becomes a selling line of the job (ticked for the
   * invoice), as the user accepting. What is charged and how much of it is built here from the gate
   * record, never from what a browser sends; the price per unit is the tariff, or the one given (the
   * app has no tariff for most work, and the line can be changed on Costs Breakdown anyway). Logged
   * on the gate record. A charge accepted already adds nothing - but for storage that grew after its
   * line was invoiced: `moreDays` adds the days since on a line of their own (fault 95).
   */
  async accept(
    companyId: string,
    userId: string,
    shipmentId: string,
    movementId: string,
    key: string,
    unitPriceCzk?: number,
    opts: { allDays?: boolean; moreDays?: boolean } = {},
  ): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; selling: JobSellingPick[]; created: boolean }> {
    if (!UUID.test(shipmentId) || !UUID.test(movementId)) throw APIError.invalidArgument(BAD_IDS);
    if (!isChargeKey(key)) throw APIError.invalidArgument(NO_SUCH_CHARGE);
    // Live or archived: an archived record is refused in its own words below, not as one of another shipment (WHC-1905).
    const row = await gateMovementRepository.findByIdAny(movementId, companyId);
    if (!row || row.shipmentId !== shipmentId) throw APIError.notFound("This gate record is not of the shipment");
    if (row.deletedAt) throw APIError.failedPrecondition("The gate record is archived");
    const [m] = await gateMovementService.itemsFor([row], companyId);
    const whole = chargesToBill({ id: m!.id, ref: m!.positionRef || m!.gateRef, storage: m!.storage, events: m!.events }).find((p) => p.key === key);
    if (!whole) throw APIError.failedPrecondition("Nothing of this kind is to bill on the gate record any more — reload");
    // Storage with days set aside before: only the days since are added, unless every day is asked for (review B-M3).
    let proposal = proposalToAdd(whole, m!.events, opts.allDays === true);
    // Storage a manager waived at the gate is not billed, whatever was asked for: only what the waiver left is added.
    const waived = waivedCharge(whole, m!.events, []);
    if (waived && !opts.moreDays) {
      if (!waived.leftDays) throw APIError.failedPrecondition(waivedRefusal(waived));
      proposal = leftAfterWaiver(whole, waived);
    }
    let beyondQty: number | undefined;
    if (opts.moreDays) {
      const { lines } = await invoicing._internalWarehouseChargeList({ shipmentId }).catch((err) => {
        log.warn(err, "charges to bill: the job's selling lines could not be read for the days since an invoice", { shipmentId });
        throw APIError.unavailable("Invoicing could not be asked what is on the job already — try again in a moment");
      });
      const own = lines.filter((l) => l.ref === whole.ref);
      const now = withAccepted(whole, linesTogether(own), { events: m!.events, lines: own });
      // Added by someone else meanwhile, or the invoice credited: the card shows how it stands.
      if (!now.accepted || now.moreDaysToAdd === null) return { ...(await this.forShipment(companyId, shipmentId)), created: false };
      proposal = now.waived ? leftAfterWaiver(whole, now.waived) : daysSinceInvoice(whole, now.moreDaysToAdd);
      beyondQty = now.accepted.qty;
    }
    const price = acceptedPrice(proposal, unitPriceCzk);
    if ("refused" in price) throw APIError.invalidArgument(price.refused);
    const { line, created } = await invoicing._internalWarehouseChargeAccept({
      shipmentId,
      ref: proposal.ref,
      category: proposal.category,
      description: proposal.description,
      qty: proposal.qty,
      unitPrice: price.unitPriceCzk,
      currency: "CZK",
      ...(beyondQty === undefined ? {} : { beyondQty }),
    });
    if (created) {
      const by = await userName(userId);
      const at = new Date().toISOString();
      // Every day added: the days set aside before are on this line now, so the set-aside is taken back. Left
      // standing, the Storage settled tick counted them again on top of the line (5 set aside + "add all 6"
      // settled 11 days) and the days after never opened the line again (review of fix step 4).
      const takenBack = opts.allDays === true && !waived && key === "storage" && storageDaysSetAside(m!.events) > 0 ? [{ ...proposedAgainEvent(proposal, at, by), detail: "every chargeable day was added to the job's Selling" }] : [];
      await gateMovementRepository.appendEvents(movementId, companyId, [
        ...takenBack,
        { kind: CHARGE_ACCEPTED_EVENT, label: `Charge to bill accepted: ${proposal.label} — CZK ${line.amount.toLocaleString("en-GB")} on the job's Selling`, at, by },
      ]);
    }
    return { ...(await this.forShipment(companyId, shipmentId)), created };
  }
}

export const chargesToBillService = new ChargesToBillService();
