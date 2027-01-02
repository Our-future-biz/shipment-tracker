import type { interfaces } from "@/lib/api/client";
import { addDays, businessDayOf, formatDate } from "@/lib/date";
import { freeTimeNow } from "@/lib/freeTime";

// The words of a master job's Tracking tab (Council Outlay 17, B1-B3). Pure.

type Box = interfaces.MasterJobTrackedBox;
type Milestone = interfaces.MasterJobBoxMilestone;
type AtWarehouse = interfaces.MasterJobWarehouseBox;

/** The shipments that say otherwise than the container: "CZLCL00000138: 12.12.2026, CZLCL00000139: none"; "" when none does. */
export const differsWords = ({ differs }: Pick<Milestone, "differs">): string => differs.map((d) => `${d.jobNumber}: ${d.day ? formatDate(d.day) : "none"}`).join(", ");

const dayWords = (at: string | null) => formatDate(businessDayOf(at));

/** Where the container stands in the warehouse. */
export function warehouseWords(w: AtWarehouse): string {
  if (w.gateOutAt) return `Gone out ${dayWords(w.gateOutAt)}`;
  const count = `${w.housesDone} of ${w.houses}`;
  switch (w.status) {
    case "Arrived":
      return `In the yard since ${dayWords(w.gateInAt)}`;
    case "Stripping":
    case "Stripped":
    case "Stuffing":
      return `${w.status} ${count}`;
    default:
      return w.status;
  }
}

/** What of it needs a look, beside its state. */
export function warehouseWarnings(w: AtWarehouse): { tone: "red" | "amber"; text: string }[] {
  const out: { tone: "red" | "amber"; text: string }[] = [];
  if (w.sealArrived) out.push({ tone: "red", text: `Seal differs: ${w.sealOnPapers || "none"} on the papers, ${w.sealArrived} on the door` });
  if (w.kind === "export" && w.status === "Closed" && !w.vgmSentAt) out.push({ tone: "amber", text: "VGM not sent" });
  if (w.vgmDiffers) out.push({ tone: "amber", text: "The weight changed since the VGM was sent" });
  return out;
}

export const vgmWords = (w: AtWarehouse): string => (w.vgmSentAt ? `VGM sent ${dayWords(w.vgmSentAt)}` : "");

/** The containers a save can go to: with a shipment to keep it on, all of them the person's to change. */
export const recordable = (boxes: readonly Box[]): Box[] => boxes.filter((b) => b.mayRecord);

/** Of a container gone from the list once a save was refused: there is nothing left to save onto. */
export const BOX_GONE = "Its number was corrected or it was taken off: close this window and open the container again.";

/** With no departure known, a day this long before the arrival is asked about: no voyage takes longer. */
const LONGEST_VOYAGE_DAYS = 60;

/** Why a day typed for an import's container looks wrong beside the voyage, or "": all its milestones come after the departure. Asked only, it is saved all the same. */
export function beforeVoyage(day: string, mj: Pick<interfaces.MasterJobItem, "actualDeparture" | "estimatedDeparture" | "actualArrival" | "estimatedArrival">): string {
  if (!day) return "";
  const departure = mj.actualDeparture || mj.estimatedDeparture;
  if (departure) return day < departure ? `${formatDate(day)} is before the ${mj.actualDeparture ? "ATD" : "ETD"} ${formatDate(departure)}` : "";
  const arrival = mj.actualArrival || mj.estimatedArrival;
  return arrival && day < addDays(arrival, -LONGEST_VOYAGE_DAYS) ? `${formatDate(day)} is more than ${LONGEST_VOYAGE_DAYS} days before the ${mj.actualArrival ? "ATA" : "ETA"} ${formatDate(arrival)}` : "";
}

/** What a save for these containers writes over, a container a line: those that have another day than the one typed. */
export const replacedDays = (boxes: readonly Box[], kind: string, day: string): string[] =>
  boxes.flatMap((b) => {
    const m = b.milestones.find((x) => x.kind === kind);
    if (!m || !day) return [];
    const words = [m.day && m.day !== day ? formatDate(m.day) : "", ...m.differs.filter((d) => d.day && d.day !== day).map((d) => `${d.jobNumber}: ${formatDate(d.day)}`)].filter(Boolean);
    return words.length > 0 ? [`${b.containerNumber}: ${words.join(", ")}`] : [];
  });

/** What one free time for these containers writes over, a container a line: those that have another one, or a shipment with another. */
export const replacedFreeTimes = (boxes: readonly Box[], free: interfaces.MasterJobBoxFreeTime): string[] =>
  boxes.flatMap(({ containerNumber, freeTime: now, freeTimeDiffers }) => {
    const none = now.freeTimeDays === null && !now.lastFreeDayStated;
    const same = now.freeTimeDays === free.freeTimeDays && now.lastFreeDayStated === free.lastFreeDayStated && (now.freeTimeDays === null || now.freeTimeFrom === free.freeTimeFrom);
    const words = [none || same ? "" : freeTimeNow(now), freeTimeDiffers.length > 0 ? `another on ${freeTimeDiffers.join(", ")}` : ""].filter(Boolean);
    return words.length > 0 ? [`${containerNumber}: ${words.join(", ")}`] : [];
  });
