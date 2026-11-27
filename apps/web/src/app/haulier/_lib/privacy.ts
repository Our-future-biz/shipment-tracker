import type { BiText } from "./publicOrder";

// The privacy notice the haulier sees on its order link and in the portal (Owl Council 3, C9 · D29),
// in Czech and English. The periods follow the API's (services/trucking/lib/retention.ts).

export const CONTACTS_KEPT_MONTHS = 12;
export const PORTAL_IP_KEPT_MONTHS = 6;
export const DOCUMENTS_KEPT_YEARS = 10;
export const CONTACTS_SHOWN_DAYS = 14;

export interface PrivacySection {
  heading: BiText;
  text: BiText;
}

export const PRIVACY_TITLE: BiText = { cs: "Jak nakládáme s osobními údaji", en: "How we use personal data" };

/** The notice; `company` is our company's name, or "" where the page does not know it (the login). */
export function privacySections(company: string): PrivacySection[] {
  const who: BiText = company
    ? { cs: `Správcem je ${company}, zasílatel, který vám zadal přepravu.`, en: `The controller is ${company}, the forwarder that gave you the transport.` }
    : { cs: "Správcem je zasílatel, který vám zadal přepravu.", en: "The controller is the forwarder that gave you the transport." };
  return [
    { heading: { cs: "Kdo", en: "Who" }, text: who },
    {
      heading: { cs: "Jaké údaje", en: "What" },
      text: {
        cs: "Jméno, telefon a e-mail uživatelů portálu; SPZ a jméno a telefon řidiče, které uvedete při potvrzení; jména a telefony kontaktních osob na nakládce a vykládce; kdo nahrál POD; IP adresu a prohlížeč při přihlášení do portálu.",
        en: "The name, phone and e-mail of portal users; the plates and the driver's name and phone you give when confirming; the names and phones of the contact persons at loading and delivery; who uploaded a POD; the IP address and browser of a portal login.",
      },
    },
    {
      heading: { cs: "Proč", en: "Why" },
      text: {
        cs: "Abychom přepravu zadali, provedli a doložili (smlouva), splnili zákonné povinnosti (účetnictví, daně, přepravní doklady) a chránili portál před zneužitím (oprávněný zájem). Údaje neprodáváme.",
        en: "To order, carry out and prove the transport (the contract), to meet our legal duties (accounting, tax, transport documents) and to keep the portal safe from misuse (legitimate interest). We do not sell the data.",
      },
    },
    {
      heading: { cs: "Kdo je vidí", en: "Who sees it" },
      text: {
        cs: "Naši zaměstnanci, kteří přepravu vyřizují; SPZ, datum doručení a POD jdou i do zakázky našeho zákazníka; náš sklad, pokud zboží jde přes něj.",
        en: "Our staff who handle the transport; the plate, the delivery date and the POD also go to our customer's job; our warehouse, when the goods go through it.",
      },
    },
    {
      heading: { cs: "Jak dlouho", en: "How long" },
      text: {
        cs: `Kontakty a jméno a telefon řidiče ${CONTACTS_KEPT_MONTHS} měsíců po doručení; IP adresu a prohlížeč ${PORTAL_IP_KEPT_MONTHS} měsíců; přepravní příkazy, CMR, POD a faktury ${DOCUMENTS_KEPT_YEARS} let. Kontakty na zastávkách vidíte jen do ${CONTACTS_SHOWN_DAYS} dnů po doručení.`,
        en: `Contacts and the driver's name and phone ${CONTACTS_KEPT_MONTHS} months after delivery; the IP address and browser ${PORTAL_IP_KEPT_MONTHS} months; transport orders, CMR, PODs and invoices ${DOCUMENTS_KEPT_YEARS} years. You see the stop contacts only until ${CONTACTS_SHOWN_DAYS} days after delivery.`,
      },
    },
    {
      heading: { cs: "Vaše práva", en: "Your rights" },
      text: {
        cs: "Můžete požádat o přístup, opravu nebo výmaz, pokud to zákon dovoluje, a vznést námitku; napište dispečerovi, který vám přepravu zadal. Stížnost můžete podat Úřadu pro ochranu osobních údajů (uoou.gov.cz).",
        en: "You may ask for access, correction or erasure where the law allows it, and object; write to the dispatcher who gave you the transport. You may complain to the Czech Office for Personal Data Protection (uoou.gov.cz).",
      },
    },
  ];
}

/** Said where the stop contacts are no longer shown. */
export const CONTACTS_HIDDEN: BiText = {
  cs: `Kontakty na zastávkách už nezobrazujeme (${CONTACTS_SHOWN_DAYS} dnů po doručení). Potřebujete-li je, zavolejte dispečerovi.`,
  en: `The stop contacts are no longer shown (${CONTACTS_SHOWN_DAYS} days after delivery). Call the dispatcher if you need them.`,
};
