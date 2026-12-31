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

/** The handling agents' bookings that wait on these sailings and take room in their boxes, by sailing id. `but`: not those naming one of these shipments - what is put in is counted as itself. */
export async function waitingInBoxes(sailings: readonly Pick<CoLoadingSailingRecord, "id" | "stage">[], companyId: string, but: readonly string[] = []): Promise<Map<string, BoxWaitingBooking[]>> {
  const waiting = await coLoadingAgentBookingRepository.waitingOf(sailings.map((s) => s.id), companyId);
  return new Map(sailings.map((s) => [s.id, (waiting.get(s.id) ?? []).filter((b) => notCountedWhy(s, b) === null && !(b.shipmentId && but.includes(b.shipmentId))).map(inBox)]));
}
