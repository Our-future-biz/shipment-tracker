import { showPostcode, fmt } from "./rateEngine";
import { CONTACTS_KEPT_MONTHS, DOCUMENTS_KEPT_YEARS } from "./retention";
import { formatDay } from "./format";
import type { CmrDoc, DocLanguage, DocLoad, DocParty, DocStop, TransportOrderDoc } from "./documentTypes";
import type { LoadInput, PriceSnapshot, ServiceLevelCode, StopInput } from "../interfaces/interfaces";

// The transport order and the CMR as plain data (lib/documentTypes.ts), built from a trip, its
// consignment and the parties. Pure, so every printed line has its test; the PDF builders
// (transportOrderPdf.ts, cmrPdf.ts) only lay them out. The Pick-up PIN is passed through to the
// document and nowhere else.

/** Our company as printed when no company details are saved yet. */
export const EMPTY_PARTY: DocParty = { name: "", street: "", postcode: "", city: "", country: "CZ", ico: "", dic: "", contact: "" };

/** A text in the document's language: Czech, English, or both ("Czech / English"). */
export const say = (language: DocLanguage, cs: string, en: string): string => (language === "cs" ? cs : language === "en" ? en : `${cs} / ${en}`);

const pragueTime = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const pragueDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague" }).format(new Date(iso));

/** A day as a Czech or bilingual document prints it ("16. 10. 2026", as docFormat.formatDate); an English one "16 Oct 2026". */
const docDay = (ymd: string, language: DocLanguage): string => {
  if (language === "en") return formatDay(ymd);
  const [y, m, d] = ymd.split("-");
  return `${Number(d)}. ${Number(m)}. ${y}`;
};
/** "from" and "by" in the document's own words; a bilingual one says both ("do / by"). */
const fromWord = (language: DocLanguage) => say(language, "od", "from");
const byWord = (language: DocLanguage) => say(language, "do", "by");

/** "16 Oct 2026, 08:00–12:00", "16 Oct 2026, from 08:00", "" when there is no window; in Czech "16. 10. 2026, od 08:00", in both "16. 10. 2026, od / from 08:00". */
export function windowText(from: string | null, to: string | null, language: DocLanguage = "en"): string {
  if (!from && !to) return "";
  const day = (iso: string) => docDay(pragueDay(iso), language);
  if (from && to) {
    const sameDay = pragueDay(from) === pragueDay(to);
    return sameDay ? `${day(from)}, ${pragueTime(from)}–${pragueTime(to)}` : `${day(from)} ${pragueTime(from)} – ${day(to)} ${pragueTime(to)}`;
  }
  return from ? `${day(from)}, ${fromWord(language)} ${pragueTime(from)}` : `${day(to!)}, ${byWord(language)} ${pragueTime(to!)}`;
}

/** What says when the haulier unloads (Owl Council 3, R5 · S2, D9). */
export interface UnloadFacts {
  serviceLevel?: ServiceLevelCode | null;
  promisedDate?: string | null;
  /** The Express hour, "10:00" (consignment promisedTime) */
  promisedTime?: string | null;
  /** The window agreed with the consignee, when one was (avizace) */
  avizace?: { agreedFrom: string | null; agreedTo: string | null } | null;
}

/**
 * The unload-by the haulier is held to when the stop has no window (Owl Council 3, R5 · S2, D9: the
 * promised day on every FTL and partner delivery, with the Express hour): "1 Dec 2026, by 10:00";
 * an Express fixed date's agreed day as the day itself ("21 Oct 2026", User Council Q13); "by
 * 1 Dec 2026" for the others; null without a promised day.
 */
export function unloadByText(c: UnloadFacts, language: DocLanguage = "en"): string | null {
  if (!c.promisedDate) return null;
  const day = docDay(c.promisedDate, language);
  if (c.promisedTime) return `${day}, ${byWord(language)} ${c.promisedTime}`;
  return c.serviceLevel === "EXP_FIXED" || c.serviceLevel === "EXP_SAMEDAY" ? day : `${byWord(language)} ${day}`;
}

/** The loading day and the time agreed at booking, when the stop has no window (R5): "16 Oct 2026, 08:00". */
export const loadingText = (pickupDate: string, pickupTime?: string | null, language: DocLanguage = "en"): string =>
  `${docDay(pickupDate, language)}${pickupTime ? `, ${pickupTime}` : ""}`;

/** The delivery stop as the haulier is held to it: the window agreed with the consignee (avizace) replaces the stop's own. */
export function deliveryStopOf<S extends Pick<StopInput, "windowFrom" | "windowTo">>(stop: S, c: UnloadFacts): S {
  const agreed = c.avizace;
  return agreed && (agreed.agreedFrom || agreed.agreedTo) ? { ...stop, windowFrom: agreed.agreedFrom, windowTo: agreed.agreedTo } : stop;
}

/**
 * The day and the end hour the order really printed for the delivery stop - what its haulier is held to and
 * scored by ("Delivered on time", Test Council S9-02; Review 4, B-1). The stop's window when the order prints one
 * - the booking's own, or the one agreed with the consignee at the avizace - by its end ("3 Dec, 08:00–12:00" =
 * by 12:00 on the 3rd; "from 08:00" = that day); only without a window the promised day and its Express hour.
 * The promise and the window are not tied: a consignee that takes goods a day after the promise is no lateness
 * of a haulier that unloaded inside the window its order said. Kept on the copy of each order sent.
 */
export function printedUnloadBy(delivery: Pick<StopInput, "windowFrom" | "windowTo">, c: UnloadFacts): { unloadBy: string | null; unloadByTime: string | null } {
  const stop = deliveryStopOf(delivery, c);
  if (stop.windowTo) {
    const day = pragueDay(stop.windowTo);
    const time = pragueTime(stop.windowTo);
    // A window that ends at midnight ends with the day before.
    if (time === "00:00" || time === "24:00") return { unloadBy: new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), unloadByTime: null };
    return { unloadBy: day, unloadByTime: time };
  }
  if (stop.windowFrom) return { unloadBy: pragueDay(stop.windowFrom), unloadByTime: null };
  return { unloadBy: c.promisedDate ?? null, unloadByTime: c.promisedTime ?? null };
}

/**
 * A stop's window as printed ("21 Oct 2026, by 14:00" - its "by" time is the window's end); with
 * none, `fallback`: the loading day and time, or the unload-by (loadingText, unloadByText).
 */
export const stopWindowText = (s: Pick<StopInput, "windowFrom" | "windowTo">, fallback: string | null = null, language: DocLanguage = "en"): string =>
  windowText(s.windowFrom, s.windowTo, language) || (fallback ?? "");

const joinNonEmpty = (parts: (string | null | undefined)[], sep = ", ") => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(sep);

/** A CZ postcode as printed ("110 00"); others as stored. */
const printedPostcode = (postcode: string, country: string) => (country === "CZ" ? showPostcode(postcode) : postcode);

/** A stop as printed; `when` (loadingText, unloadByText) is said on a stop with no window. */
export function docStop(s: StopInput, when: string | null = null, language: DocLanguage = "en"): DocStop {
  return {
    name: s.name,
    street: s.street,
    postcode: printedPostcode(s.postcode, s.country),
    city: s.city,
    country: s.country,
    windowText: stopWindowText(s, when, language),
    contact: joinNonEmpty([s.contactName, s.contactPhone]),
    reference: s.reference,
    notes: s.notes,
    avizaceRequired: s.avizaceRequired,
  };
}

/** A stop as a party of the CMR (sender / consignee): its name and address, no IČO. */
export function stopParty(s: StopInput): DocParty {
  return {
    name: s.name,
    street: s.street,
    postcode: printedPostcode(s.postcode, s.country),
    city: s.city,
    country: s.country,
    ico: "",
    dic: "",
    contact: joinNonEmpty([s.contactName, s.contactPhone]),
  };
}

export function docLoad(l: LoadInput): DocLoad {
  return {
    pieces: l.pieces,
    palletPlaces: l.palletPlaces,
    ldm: l.ldm,
    weightKg: l.weightKg,
    cbm: l.cbm,
    description: l.description,
    nonStackable: l.nonStackable,
    tailLift: l.tailLift,
    adr: l.adr
      ? { un: l.adrUn, className: l.adrClass, packingGroup: l.adrPackingGroup, shippingName: l.adrShippingName ?? "", tunnelCode: l.adrTunnelCode ?? "", quantity: l.adrQuantity ?? "" }
      : null,
  };
}

/** "1AB2345 / 2CD6789", one of them, or "". */
export const platesText = (tractor: string, trailer: string) => joinNonEmpty([tractor, trailer], " / ");

/** What we pay the haulier: "30 days after invoice with original POD" in the document's language. */
export const paymentTermsText = (language: DocLanguage, days: number) =>
  say(language, `${days} dní od doručení faktury s originálem POD (potvrzeného CMR)`, `${days} days after invoice with original POD (signed CMR)`);

/** Conditions that are not today's: named without their text, as only today's is kept. */
function earlierConditionsText(language: DocLanguage, { version: v, accepted }: NonNullable<OrderTerms["earlierConditions"]>): string {
  if (v === null) return say(language, "Objednávka se řídí podmínkami vytištěnými na objednávce, která byla dopravci odeslána.", "This order is governed by the terms printed on the order sent to the carrier.");
  return accepted
    ? say(
        language,
        `Objednávka se řídí našimi přepravními podmínkami pro dopravce (verze ${v}), které dopravce přijal potvrzením objednávky.`,
        `This order is governed by our carrier conditions (version ${v}), which the carrier accepted by confirming the order.`,
      )
    : say(
        language,
        `Objednávka se řídí našimi přepravními podmínkami pro dopravce (verze ${v}), které byly vytištěny na objednávce odeslané dopravci.`,
        `This order is governed by our carrier conditions (version ${v}), which were printed on the order sent to the carrier.`,
      );
}

/**
 * The numbered conditions printed at the end of a transport order: the SSL general terms, our
 * liability as a forwarder and the carrier's, the ADR duty when the goods are dangerous, POD and
 * payment, confidentiality, and the PIN's secrecy when one is printed.
 */
export function transportOrderTerms(
  language: DocLanguage,
  o: { adr: DocLoad["adr"]; paymentDays: number; pinPrinted: boolean } & OrderTerms,
): string[] {
  // Our own carrier conditions once a manager has saved the lawyer's text (Owl Council 3, D27); the SSL terms until then.
  const v = o.conditionsVersion ?? 0;
  const terms = [
    o.earlierConditions
      ? earlierConditionsText(language, o.earlierConditions)
      : v > 0
      ? say(
          language,
          // Test Council S10-03: "shown with the order" was true only on the link's page - the PDF, the
          // mail and the copy we keep never carried the text. It is now the order's last pages.
          `Objednávka se řídí našimi přepravními podmínkami pro dopravce (verze ${v}), které jsou vytištěny na konci této objednávky; dopravce je přijímá potvrzením objednávky.`,
          `This order is governed by our carrier conditions (version ${v}), printed at the end of this order; the carrier accepts them by confirming the order.`,
        )
      : say(
          language,
          "Objednávka se řídí Všeobecnými podmínkami Svazu spedice a logistiky České republiky (SSL) v platném znění; dopravce je přijímá potvrzením objednávky.",
          "This order is governed by the General Terms and Conditions of the Association of Forwarding and Logistics of the Czech Republic (SSL), current version; the carrier accepts them by confirming the order.",
        ),
    say(
      language,
      "Jednáme jako zasílatel podle § 2471 a násl. zákona č. 89/2012 Sb., občanský zákoník. Dopravce odpovídá za zásilku od jejího převzetí do vydání příjemci podle § 2555 a násl. občanského zákoníku, u mezinárodní přepravy podle Úmluvy CMR.",
      "We act as a freight forwarder under Section 2471 et seq. of Act No. 89/2012 Coll., the Czech Civil Code. The carrier is liable for the goods from taking them over until delivery to the consignee under Section 2555 et seq. of the Civil Code, and under the CMR Convention for international carriage.",
    ),
  ];
  if (o.adr) {
    const goods = joinNonEmpty([`UN ${o.adr.un}`, o.adr.className ? `class ${o.adr.className}` : "", o.adr.packingGroup ? `PG ${o.adr.packingGroup}` : ""]);
    const zbozi = joinNonEmpty([`UN ${o.adr.un}`, o.adr.className ? `třída ${o.adr.className}` : "", o.adr.packingGroup ? `obalová skupina ${o.adr.packingGroup}` : ""]);
    terms.push(
      say(
        language,
        `Zásilka je nebezpečná věc podle ADR (${zbozi}). Dopravce zajistí vozidlo vybavené podle ADR a řidiče s platným osvědčením ADR a veze předepsané doklady.`,
        `The goods are dangerous goods under ADR (${goods}). The carrier provides an ADR-equipped vehicle and a driver with a valid ADR certificate, and carries the required documents.`,
      ),
    );
  }
  terms.push(
    say(
      language,
      `Dopravce doloží doručení podepsaným dokladem (POD / CMR) a nahraje jej ${o.portal ? "v portálu dopravce" : "přes odkaz v této objednávce"}. Platba: ${paymentTermsText("cs", o.paymentDays)}.`,
      `The carrier proves delivery with a signed POD / CMR and uploads it ${o.portal ? "in the haulier portal" : "through the link in this order"}. Payment: ${paymentTermsText("en", o.paymentDays)}.`,
    ),
    say(
      language,
      "Objednávka, cena a údaje o zákazníkovi jsou důvěrné. Dopravce nesmí přepravu dále postoupit ani jednat přímo s naším zákazníkem bez našeho písemného souhlasu.",
      "This order, its price and the customer's details are confidential. The carrier may not subcontract the carriage or deal directly with our customer without our written consent.",
    ),
    // Personal data (Owl Council 3, C9 · D29): what we keep and for how long, and the carrier's duty.
    say(
      language,
      `Osobní údaje řidičů a kontaktních osob použijeme jen k provedení přepravy; kontakty a telefony řidičů uchováváme ${CONTACTS_KEPT_MONTHS} měsíců po doručení, přepravní doklady ${DOCUMENTS_KEPT_YEARS} let. Dopravce s osobními údaji z objednávky nakládá stejně.`,
      `We use the personal data of drivers and contact persons only to carry out the order; contacts and drivers' phones are kept ${CONTACTS_KEPT_MONTHS} months after delivery, transport documents ${DOCUMENTS_KEPT_YEARS} years. The carrier treats the personal data in this order the same way.`,
    ),
  );
  if (o.pinPrinted) {
    terms.push(
      say(language, "PIN pro vyzvednutí je důvěrný: řidič jej sdělí pouze při nakládce.", "The Pick-up PIN is confidential: the driver gives it only at loading."),
    );
  }
  return terms;
}

/** What the order's terms say of our conditions and where the haulier answers (Owl Council 3, D27). */
export interface OrderTerms {
  /** Our carrier conditions' version; 0 or left out = none yet (the SSL terms) */
  conditionsVersion?: number;
  /** That version's text, from the same read of the settings: printed as the order's last pages (Test Council S10-03) */
  conditionsText?: string;
  /** The order carries conditions of ours that are not today's (lib/orderCopies heldConditions) */
  earlierConditions?: { version: number | null; accepted: boolean };
  /** The haulier works in the portal: no link on the order */
  portal?: boolean;
}

/** "Agreed price" or "Tariff Bravo 2026 v3", with "excl. VAT". */
export function agreedPriceOf(buy: PriceSnapshot | null, language: DocLanguage): TransportOrderDoc["agreedPrice"] {
  if (!buy) return null;
  const basis = buy.source === "MANUAL" ? say(language, "Sjednaná cena", "Agreed price") : say(language, `Dle tarifu ${buy.tariffName}`, `Per tariff ${buy.tariffName}`);
  return { total: buy.total, currency: buy.currency, note: `${basis}, ${say(language, "bez DPH", "excl. VAT")}` };
}

/** "Tautliner 13.6 m, tail lift" from the vehicle type's label, or "". */
export const vehicleText = (label: string | null, tailLift: boolean, language: DocLanguage) =>
  joinNonEmpty([label ?? "", label && tailLift ? say(language, "čelo", "tail lift") : ""]);

export interface TransportOrderInput {
  language: DocLanguage;
  issuedAt: Date;
  ourCompany: DocParty;
  haulier: DocParty;
  paymentDays: number;
  trip: {
    ref: string;
    plannedPickupDate: string;
    tractorPlate: string;
    trailerPlate: string;
    driverName: string;
    driverPhone: string;
    buy: PriceSnapshot | null;
  };
  vehicle: { label: string; tailLift: boolean } | null;
  /** With the level and promised date: an Express fixed date's agreed day is printed on the delivery stop */
  consignment: { ref: string; jobNumber: string; pickup: StopInput; delivery: StopInput; load: LoadInput; pickupTime?: string | null } & UnloadFacts;
  /** Typed by the user for this print; printed only */
  pickupPin: string | null;
  /** No PIN: the order says the dispatcher gives it (the haulier portal's copy) */
  pinAsGiven?: boolean;
  podLink: string | null;
  /** Our conditions and where the haulier answers (D27) */
  terms?: OrderTerms;
}

export function transportOrderDoc(i: TransportOrderInput): TransportOrderDoc {
  const load = docLoad(i.consignment.load);
  return {
    language: i.language,
    orderNumber: i.trip.ref,
    issuedAt: i.issuedAt.toISOString(),
    ourCompany: i.ourCompany,
    haulier: i.haulier,
    consignmentRef: i.consignment.ref,
    jobNumber: i.consignment.jobNumber,
    plannedPickupDate: i.trip.plannedPickupDate,
    // When to load and unload by, always (Owl Council 3, R5 · S2).
    pickup: docStop(i.consignment.pickup, loadingText(i.trip.plannedPickupDate, i.consignment.pickupTime, i.language), i.language),
    delivery: docStop(deliveryStopOf(i.consignment.delivery, i.consignment), unloadByText(i.consignment, i.language), i.language),
    load,
    vehicleText: vehicleText(i.vehicle?.label ?? null, i.vehicle?.tailLift ?? false, i.language),
    plates: platesText(i.trip.tractorPlate, i.trip.trailerPlate),
    driver: joinNonEmpty([i.trip.driverName, i.trip.driverPhone]),
    agreedPrice: agreedPriceOf(i.trip.buy, i.language),
    paymentTerms: paymentTermsText(i.language, i.paymentDays),
    pickupPin: i.pickupPin,
    pinAsGiven: !i.pickupPin && !!i.pinAsGiven,
    podLink: i.podLink,
    terms: transportOrderTerms(i.language, { adr: load.adr, paymentDays: i.paymentDays, pinPrinted: !!i.pickupPin, ...i.terms }),
    conditions: (i.terms?.conditionsVersion ?? 0) > 0 && i.terms?.conditionsText ? { version: i.terms.conditionsVersion!, text: i.terms.conditionsText } : null,
  };
}

export interface CmrInput {
  issuedAt: Date;
  carrier: DocParty | null;
  plates: string;
  /** The trip's planned pick-up day, when it is planned: box 4's date on a pick-up with no window */
  plannedPickupDate?: string | null;
  consignment: { ref: string; jobNumber: string; pickup: StopInput; delivery: StopInput; load: LoadInput; pickupDate?: string | null; pickupTime?: string | null };
}

/** The consignment note: sender and consignee are the pick-up and delivery places. Printed in both languages. */
export function cmrDoc(i: CmrInput): CmrDoc {
  const c = i.consignment;
  const load = docLoad(c.load);
  const pickupDay = i.plannedPickupDate ?? c.pickupDate ?? null;
  const instructions = joinNonEmpty(
    [
      c.delivery.avizaceRequired ? "Avizace před doručením / Call the consignee before delivery" : "",
      load.nonStackable ? "Nestohovat / Do not stack" : "",
      load.tailLift ? "Vozidlo s čelem / Tail lift needed" : "",
      c.pickup.notes,
      c.delivery.notes,
    ],
    ". ",
  );
  return {
    language: "both",
    consignmentRef: c.ref,
    jobNumber: c.jobNumber,
    issuedAt: i.issuedAt.toISOString(),
    sender: stopParty(c.pickup),
    consignee: stopParty(c.delivery),
    carrier: i.carrier,
    // Box 4 is "place and date of taking over": a pick-up with no window says the loading day (TRC-0657).
    placeOfTakingOver: docStop(c.pickup, pickupDay ? loadingText(pickupDay, c.pickupTime, "both") : null, "both"),
    placeOfDelivery: docStop(c.delivery, null, "both"),
    load,
    documentsAttached: load.adr ? "Přepravní doklad ADR / ADR transport document" : "",
    instructions,
    plates: i.plates,
  };
}

/** "32 pallets, 13.6 ldm, 24 000 kg" for event lines and the history. */
export const loadSummary = (l: LoadInput) =>
  joinNonEmpty([l.palletPlaces ? `${fmt(l.palletPlaces)} pallets` : "", l.ldm ? `${fmt(l.ldm)} ldm` : "", l.weightKg ? `${fmt(l.weightKg)} kg` : ""]);
