import type { PublicTransportOrder } from "@/hooks/useTruckingConsignments";

// Pure helpers of the haulier's public transport-order page (/haulier/order/<token>): Czech and
// English words, what the haulier may do now, the checks of its two forms. Tested in publicOrder.test.ts.

export interface BiText {
  cs: string;
  en: string;
}

export const PUBLIC_STATUS: Record<PublicTransportOrder["status"], BiText & { tone: "amber" | "green" | "red" | "blue" }> = {
  AWAITING_CONFIRMATION: { cs: "Čeká na potvrzení", en: "Awaiting your confirmation", tone: "amber" },
  CONFIRMED: { cs: "Potvrzeno", en: "Confirmed", tone: "green" },
  REJECTED: { cs: "Odmítnuto", en: "Rejected", tone: "red" },
  DELIVERED: { cs: "Doručeno", en: "Delivered", tone: "blue" },
};

export const LINK_INVALID: BiText = { cs: "Tento odkaz již neplatí.", en: "This link is no longer valid." };

/** What a haulier does with a link that no longer works. */
export const LINK_ASK_DISPATCHER: BiText = { cs: "Požádejte dispečera o nový odkaz.", en: "Ask your dispatcher for a new link." };

/** Confirm / reject is asked once, while the order waits for it. */
export const canRespond = (o: Pick<PublicTransportOrder, "status">) => o.status === "AWAITING_CONFIRMATION";

/**
 * The order was changed after it was sent (Test Council S10-01): the haulier is not asked to confirm
 * what our dispatcher has not sent again yet - the server refuses that Confirm - it waits for the new order.
 */
export const ORDER_CHANGED: BiText = {
  cs: "Objednávka byla změněna. Vyčkejte prosím na novou objednávku – tuto zatím nepotvrzujte.",
  en: "This order was changed. Please wait for the new order – do not confirm this one yet.",
};

/** The POD rule as the link page states it (owner decision 13). */
export const LINK_POD_RULE: BiText = {
  cs: "POD lze nahrát až po potvrzení objednávky, a to jednou. Opravu provede dispečer.",
  en: "The POD can be uploaded once the order is confirmed, and only once. The dispatcher replaces it if needed.",
};

/** The POD is uploaded once, after the order is confirmed. */
export const canUploadPod = (o: Pick<PublicTransportOrder, "status" | "podUploaded">) => !o.podUploaded && (o.status === "CONFIRMED" || o.status === "DELIVERED");

/** Why the answer cannot be sent yet, or null. A rejection needs its reason. */
export function respondProblem(action: "CONFIRM" | "REJECT", name: string, reason: string): BiText | null {
  if (name.trim().length < 2) return { cs: "Vyplňte své jméno.", en: "Enter your name." };
  if (action === "REJECT" && reason.trim().length < 3) return { cs: "Uveďte důvod odmítnutí.", en: "Give the reason for rejecting." };
  return null;
}

/** Why the POD cannot be sent yet, or null (the file itself is checked apart). */
export function podProblem(hasFile: boolean, receiverName: string, deliveredAt: string | null, now: Date = new Date()): BiText | null {
  if (!hasFile) return { cs: "Vyberte fotku nebo PDF dokladu.", en: "Choose a photo or PDF of the document." };
  if (receiverName.trim().length < 2) return { cs: "Vyplňte jméno příjemce.", en: "Enter the receiver's name." };
  if (deliveredAt && Date.parse(deliveredAt) > now.getTime() + 5 * 60_000) return { cs: "Čas doručení nemůže být v budoucnosti.", en: "The delivery time cannot be in the future." };
  return null;
}

/** What a delivery-time field says while it is left empty. */
export const DELIVERED_NOW_HINT: BiText = { cs: "Prázdné = teď (čas odeslání)", en: "Empty = now (the time you send it)" };

/** The haulier's word on the POD it uploads (Owl Council 3, R9 · C2): our team then checks the POD. */
export type PodWord = "CLEAN" | "REMARKS";

export const POD_WORD_LABELS: Record<PodWord, BiText> = {
  CLEAN: { cs: "Bez výhrad – na CMR / dodacím listu nejsou žádné poznámky", en: "Clean – no remarks on the CMR / delivery note" },
  REMARKS: { cs: "S výhradami – poškození, chybějící kusy nebo jiné poznámky příjemce", en: "With remarks – damage, missing pieces or other notes by the receiver" },
};

/** A POD of a delivery not stamped yet says when the goods were delivered: the upload's own time is not it. */
export const DELIVERED_AT_NEEDED: BiText = { cs: "Uveďte den a čas doručení.", en: "Give the day and time of delivery." };

/** Why the haulier's word on the POD is not complete yet, or null. */
export function podWordProblem(word: PodWord | null, remarks: string): BiText | null {
  if (!word) return { cs: "Uveďte, zda má doklad výhrady.", en: "Say whether the document has remarks." };
  if (word === "REMARKS" && remarks.trim().length < 3) return { cs: "Napište, jaké výhrady doklad má.", en: "Write what the remarks say." };
  return null;
}

/** Why the POD form cannot be sent yet, or null: the file and receiver, the delivery time when it is needed, the haulier's word. */
export function podFormProblem(
  f: { hasFile: boolean; receiverName: string; deliveredAt: string | null; deliveredAtNeeded: boolean; word: PodWord | null; remarks: string },
  now: Date = new Date(),
): BiText | null {
  return podProblem(f.hasFile, f.receiverName, f.deliveredAt, now) ?? (f.deliveredAtNeeded && !f.deliveredAt ? DELIVERED_AT_NEEDED : null) ?? podWordProblem(f.word, f.remarks);
}

/**
 * The delivery time a driver's form sends from its datetime-local field (the phone's own time):
 * null while the field is left empty (the Delivered stamp then takes the moment the server receives
 * it; a POD of a delivery not stamped yet needs the time); otherwise the time the driver set, as
 * ISO. Never a time filled in when the page opened: on a run of several stops that would record
 * every stop delivered then.
 */
export function deliveredAtToSend(fieldValue: string): string | null {
  if (!fieldValue) return null;
  const d = new Date(fieldValue);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * The delivery time as it will be recorded, said back in Prague time before it is sent (Test Council S6-05): the field
 * is read in the phone's own time zone, so a driver whose phone runs on another zone sees at once when the time is an
 * hour out - near midnight at a month's end that would move the delivery into the other month.
 */
export function pragueTimeNote(iso: string): BiText {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const text = `${of("day")}.${of("month")}.${of("year")} ${of("hour")}:${of("minute")}`;
  return { cs: `Zapíše se jako doručeno ${text} (čas v Praze).`, en: `It will be recorded as delivered on ${text} (Prague time).` };
}

/** What a Confirm gives (Owl Council 3, C5 · H8, D27): the truck, the trailer when there is one, the driver, and the acceptance of our conditions. */
export interface ConfirmDraft {
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  acceptConditions: boolean;
  /** "Not known yet" (Test Council S10-Q3): the truck and driver follow before the pick-up */
  vehicleLater: boolean;
}

export const confirmDraftOf = (v: { tractorPlate: string; trailerPlate: string; driverName: string; driverPhone: string }): ConfirmDraft => ({ ...v, acceptConditions: false, vehicleLater: false });

/** What the "not known yet" tick says: a haulier that confirms the day before often does not know its truck yet. */
export const VEHICLE_LATER: BiText = {
  cs: "Vozidlo a řidiče zatím neznám – sdělím je dispečerovi před nakládkou",
  en: "Truck and driver not known yet – I will give them to the dispatcher before loading",
};

/** Why a Confirm cannot be sent yet, or null. With "not known yet" the truck and driver may stay empty; what is typed is still checked. */
export function confirmProblem(d: ConfirmDraft, conditions: { version: number } | null): BiText | null {
  const later = d.vehicleLater;
  if (!d.tractorPlate.trim() && !later) return { cs: "Vyplňte SPZ tahače / vozidla.", en: "Enter the truck's registration plate." };
  if (d.driverName.trim().length < 2 && !(later && !d.driverName.trim())) return { cs: "Vyplňte jméno řidiče.", en: "Enter the driver's name." };
  if (!(later && !d.driverPhone.trim()) && !/^\+?[0-9 ()/-]{6,40}$/.test(d.driverPhone.trim())) {
    return { cs: "Vyplňte telefon řidiče, např. +420 777 123 456.", en: "Enter the driver's phone, e.g. +420 777 123 456." };
  }
  if (conditions && !d.acceptConditions) return { cs: "Potvrďte souhlas s našimi přepravními podmínkami.", en: "Accept our carrier conditions." };
  return null;
}

/**
 * Whether to say why Confirm is off: once the haulier has begun on it - typed the truck or the driver, or ticked "not
 * known yet" (then only the conditions may still hold it, and the button would be off with nothing said).
 */
export const confirmBegun = (d: ConfirmDraft): boolean => !!(d.tractorPlate.trim() || d.driverName.trim() || d.vehicleLater);

/**
 * What a Confirm sends besides the truck and driver: the version of our conditions this page showed
 * (Test Council S10-04: the server accepted whatever version was current at the click) and when the
 * order shown was sent (S8-11: a page opened before a re-send confirmed the changed order).
 */
export const confirmRequest = (d: ConfirmDraft, shown: { conditions: { version: number } | null; sentAt?: string | null }) => ({
  ...d,
  ...(shown.conditions ? { conditionsVersion: shown.conditions.version } : {}),
  ...(shown.sentAt ? { orderSentAt: shown.sentAt } : {}),
});
