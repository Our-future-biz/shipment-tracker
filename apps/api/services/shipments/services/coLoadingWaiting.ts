import type { BoxWaitingBooking } from "../interfaces/interfaces";
import { bookingAdr, bookingFreightTons, notCountedWhy } from "../lib/coLoadingBooking";
import { coLoadingAgentBookingRepository, type WaitingBooking } from "../repositories/coLoadingAgentBooking.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";

/** A waiting booking as a box holds it, for our own people: written out field by field, its money is not among them. */
export const inBox = (b: WaitingBooking): BoxWaitingBooking => ({
  id: b.id,
  kind: b.kind as BoxWaitingBooking["kind"],
  jobNumber: b.jobNumber,
  shipper: b.shipper,
  consignee: b.consignee,
  reference: b.reference,
  colli: b.colli,
  weightKg: Number(b.weightKg),
  volumeCbm: Number(b.volumeCbm),
  freightTons: bookingFreightTons(Number(b.weightKg), Number(b.volumeCbm)),
  dangerous: b.dangerous,
  adr: bookingAdr(b),
  dangerousStated: b.dangerousStated,
  bookedByName: b.createdByName,
});

type Sailing = Pick<CoLoadingSailingRecord, "id" | "stage">;

/**
 * The handling agents' bookings that wait on these sailings, by sailing id: those that take room in its box, and how many wait
 * in all - one on a sailing that has left takes none, and is still to be answered. `but`: not in the box those naming one of
 * these shipments - what is put in is counted as itself.
 */
export async function waitingOn(sailings: readonly Sailing[], companyId: string, but: readonly string[] = []): Promise<Map<string, { inBox: BoxWaitingBooking[]; toAnswer: number }>> {
  const waiting = await coLoadingAgentBookingRepository.waitingOf(sailings.map((s) => s.id), companyId);
  return new Map(
    sailings.map((s) => {
      const all = waiting.get(s.id) ?? [];
      return [s.id, { inBox: all.filter((b) => notCountedWhy(s, b) === null && !(b.shipmentId && but.includes(b.shipmentId))).map(inBox), toAnswer: all.length }];
    }),
  );
}

/** Only those that take room in the boxes. */
export const waitingInBoxes = async (sailings: readonly Sailing[], companyId: string, but: readonly string[] = []): Promise<Map<string, BoxWaitingBooking[]>> =>
  new Map([...(await waitingOn(sailings, companyId, but))].map(([id, w]) => [id, w.inBox]));
