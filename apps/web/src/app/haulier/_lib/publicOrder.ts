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

/** Confirm / reject is asked once, while the order waits for it. */
export const canRespond = (o: Pick<PublicTransportOrder, "status">) => o.status === "AWAITING_CONFIRMATION";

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

/** What a Confirm gives (Owl Council 3, C5 · H8, D27): the truck, the trailer when there is one, the driver, and the acceptance of our conditions. */
export interface ConfirmDraft {
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  acceptConditions: boolean;
}

export const confirmDraftOf = (v: { tractorPlate: string; trailerPlate: string; driverName: string; driverPhone: string }): ConfirmDraft => ({ ...v, acceptConditions: false });

/** Why a Confirm cannot be sent yet, or null. */
export function confirmProblem(d: ConfirmDraft, conditions: { version: number } | null): BiText | null {
  if (!d.tractorPlate.trim()) return { cs: "Vyplňte SPZ tahače / vozidla.", en: "Enter the truck's registration plate." };
  if (d.driverName.trim().length < 2) return { cs: "Vyplňte jméno řidiče.", en: "Enter the driver's name." };
  if (!/^\+?[0-9 ()/-]{6,40}$/.test(d.driverPhone.trim())) return { cs: "Vyplňte telefon řidiče, např. +420 777 123 456.", en: "Enter the driver's phone, e.g. +420 777 123 456." };
  if (conditions && !d.acceptConditions) return { cs: "Potvrďte souhlas s našimi přepravními podmínkami.", en: "Accept our carrier conditions." };
  return null;
}
