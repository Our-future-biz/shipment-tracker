import type { TransportOrderLanguage } from "@/hooks/useTruckingConsignments";
import { businessDateTime } from "@/lib/date";
import { formatFileSize } from "@/lib/files";

// Pure helpers of the transport-order dialogs (Print… / Record as sent…): the pick-up PIN typed by
// the user, the language, the recipients and the words of each entry point. Tested in
// transportOrder.test.ts.

/**
 * E-mail is off in this app: the order is never sent from here, only recorded as sent while its PDF
 * downloads. Every entry point (consignment, trip page, planning card) says so the same way.
 */
export const recordAsSentLabel = (alreadySent: boolean) => (alreadySent ? "Record as sent again…" : "Record as sent…");

/** Our company as the order prints it: the Invoicing details of the Organization page, the Sales Settings details where those are empty. */
interface OrderIssuer {
  companyName: string;
  street: string;
  city: string;
  ico: string;
  dic: string;
  vatPayer: boolean;
}
interface OrderQuoteDetails {
  name: string;
  address: string;
  companyId: string;
  vatId: string;
}

/**
 * What the order would go out without of our own company (OR30-1207, OR30-1212), as the server prints it (trucking
 * ourCompanyParty): said before it is printed or sent, never a reason to hold it. `failed`: one of the two sources
 * could not be read, so what is missing may only be unread. null when nothing is missing.
 */
export function orderSenderWarning(issuer: OrderIssuer | null, quote: OrderQuoteDetails | null, failed: boolean): { message: string; description: string } | null {
  const has = (v: string | undefined) => !!v?.trim();
  const missing = [
    has(issuer?.companyName) || has(quote?.name) ? "" : "name",
    (has(issuer?.companyName) ? has(issuer?.street) || has(issuer?.city) : has(quote?.address)) ? "" : "address",
    has(issuer?.ico) || has(quote?.companyId) ? "" : "IČO",
    // A company that is no VAT payer has none to print.
    has(issuer?.dic) || has(quote?.vatId) || !issuer?.vatPayer ? "" : "DIČ",
  ].filter(Boolean);
  if (!missing.length) return null;
  if (failed) {
    return {
      message: "Our company's details could not be read",
      description: "The order may go out without our name, address, IČO or DIČ. Read them again first, or check the PDF before the haulier gets it.",
    };
  }
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}` : missing[0];
  return {
    message: `The order goes out without our company's ${list}`,
    description: "An admin fills them in under Invoicing details on the Organization page, so the haulier sees who orders the transport.",
  };
}

/** What an order changed after it was sent means for the haulier's confirmation; `send` names the action ("record as sent again"). */
export const orderChangedText = (confirmed: boolean, send: string): string =>
  confirmed
    ? `the goods are picked up, so the haulier's confirmation stays — ${send} so the haulier has the order as it now reads.`
    : `the haulier's confirmation was cleared — ${send} so the haulier confirms the order as it now reads.`;

/** The column of the Trips list and the line of the trip page that show when the order was recorded as sent. */
export const RECORDED_AS_SENT = "Recorded as sent";

/** Why Print / Record as sent are not offered on a trip that is on the road, done or cancelled. */
export const ORDER_LOCKED_TEXT = "The trip is on the road, done or cancelled — its transport order no longer changes";

/**
 * The pick-up PIN is made in Shipments (Warehouse → Pick-up) and shown there once; Shipments keeps
 * only its hash. So the user types it here to have it printed on the order; it is sent with the
 * print request only and never stored or logged (the log says "PIN printed").
 */
export const PIN_EXPLANATION = "Shown once in Shipments — type it to print it; it is not stored.";

/** The PIN as typed, without spaces; "" = no PIN on the order. */
export const pinDigits = (typed: string) => typed.replace(/\s/g, "");

/** Why the typed PIN cannot be printed, or null (an empty field prints no PIN). Same digits the warehouse gate checks. */
export function pinProblem(typed: string): string | null {
  const pin = pinDigits(typed);
  if (!pin) return null;
  if (!/^\d+$/.test(pin)) return "The PIN has digits only";
  if (pin.length < 4 || pin.length > 6) return "The PIN has 4 to 6 digits";
  return null;
}

/** What the request carries: the PIN, or null for none. Call only when pinProblem is null. */
export const pinValue = (typed: string): string | null => pinDigits(typed) || null;

export const LANGUAGE_OPTIONS: { value: TransportOrderLanguage; label: string }[] = [
  { value: "cs", label: "Czech" },
  { value: "en", label: "English" },
  { value: "both", label: "Czech and English" },
];

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Recipients typed as a list ("a@x.cz, b@y.cz" or one per line), trimmed, without repeats. */
export function parseRecipients(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const e = part.trim();
    if (e && !out.some((x) => x.toLowerCase() === e.toLowerCase())) out.push(e);
  }
  return out;
}

/** The addresses that are not e-mail addresses, for the error under the field. */
export const invalidRecipients = (list: readonly string[]) => list.filter((e) => !EMAIL.test(e));

/** The file name a downloaded order is saved under when the server gives none. */
/**
 * The mobile to save before the order is made (Owl Council 3, M7) - the server prints the saved one - or null to save
 * none. What was typed, when it is not the saved one; while the saved one could not be read (`loaded` false), what was
 * typed all the same, unless the box is empty: that would wipe a mobile nobody saw.
 */
export function mobileToSave(typed: string | null, saved: string, loaded: boolean): string | null {
  if (typed === null) return null;
  const mobile = typed.trim();
  if (!loaded) return mobile || null;
  return mobile !== saved.trim() ? mobile : null;
}

/** What the mobile box says under it. */
export function mobileHint(mobile: string, readFailed: boolean): string {
  if (mobile) return "Printed with your name and e-mail as our contact, so the haulier can reach you; kept for your next orders";
  if (readFailed) return "Your saved mobile could not be read just now: type it to have it printed and kept, or leave it empty to print the one saved before, if any";
  return "Without it the haulier gets only your name and e-mail";
}

export const orderFileName = (orderNumber: string) => `${orderNumber || "transport-order"}.pdf`;

/** The contact role of a supplier that takes the orders, as the supplier checks ask for it (supplierAttention.ts). */
export const DISPATCH_ROLE = "Dispatch / Operations";

type OrderContact = { email: string; role: string; isMain: boolean };

/**
 * What "To" starts with (T8): the haulier's Dispatch / Operations contacts in the Customer
 * Database, the main one first; with none, its main contact, else its first contact with an
 * e-mail (as the transport order prints it). "" when no contact has an e-mail. The user may change it.
 */
export function orderRecipientsOf(contacts: readonly OrderContact[]): string {
  const withEmail = contacts.filter((c) => c.email.trim());
  const dispatch = withEmail.filter((c) => c.role === DISPATCH_ROLE).sort((a, b) => Number(b.isMain) - Number(a.isMain));
  const picked = dispatch.length ? dispatch : [withEmail.find((c) => c.isMain) ?? withEmail[0]].filter((c): c is OrderContact => !!c);
  return parseRecipients(picked.map((c) => c.email).join(", ")).join(", ");
}

/**
 * Said beside the haulier's link shown after Record as sent (T8/E1): the server keeps only its
 * hash, so this is the one time it can be copied; recording the order as sent again replaces it.
 */
export const LINK_SHOWN_ONCE = "Shown once: copy it now. Record as sent again adds a new link; this one keeps working for the driver.";

/**
 * What the trip page says of one copy of an order sent: when, who, and the two fingerprints - of the PDF the
 * haulier received, the one to compare with the file it holds (Test Council S9-12), and of the copy kept without
 * the PIN and the link. A copy the documents store could not take says so (S9-13).
 */
export function orderCopyText(c: { at: string; by: string; sizeBytes: number; sha256: string; sentSha256: string | null; kept: boolean }): string {
  const who = `${businessDateTime(c.at)}${c.by ? ` · ${c.by}` : ""}`;
  const sent = c.sentSha256 ? ` · sent PDF SHA-256 ${c.sentSha256.slice(0, 12)}…` : "";
  if (!c.kept) return `${who}${sent} · the documents store did not answer when it was sent`;
  return `${who} · ${formatFileSize(c.sizeBytes)}${sent} · this copy SHA-256 ${c.sha256.slice(0, 12)}…`;
}

/**
 * The tick on "Record as sent again" (Test Council S9-Q4): the links sent before stay live so the driver's keeps
 * working, which also means one sent to the wrong person keeps showing the addresses, contacts and price.
 */
export const STOP_EARLIER_LINKS = {
  label: "The earlier link went to the wrong person — stop it",
  hint: "Leave empty normally: the links already sent keep working, so the driver's does. Ticked, only the new link works; send it to the driver again.",
};

/**
 * Once the server has recorded the send: the haulier's link is shown first - the server keeps only
 * its hash, so a download that fails after it must not lose it - then the PDF downloads. The send
 * stays recorded whatever the download does; false when the download failed.
 */
export function afterRecordedSend(showLink: () => void, download: () => void): boolean {
  showLink();
  try {
    download();
    return true;
  } catch {
    return false;
  }
}

/** What the dialog says when the send is recorded but its PDF did not download. */
export const pdfNotDownloadedText = (hasLink: boolean) =>
  `Recorded as sent; the PDF did not download — ${hasLink ? "copy the link below, or " : ""}Record as sent again for a new PDF`;

/**
 * The words of Record as sent… before it is pressed. The server e-mails the order when it can
 * (`emailConfigured`, the check that makes a send "recorded only" in the link view) and To has an
 * address; "E-mail sending is off" is said only when it really is (user council, step 6). null while
 * the settings are read: nothing is claimed either way.
 */
export function sendDialogText(
  emailConfigured: boolean | null,
  recipients: number,
  ftl: boolean,
  /** The haulier has a portal user who can log in (TripDetail.haulierUsesPortal): its order carries no link; null = not read */
  usesPortal: boolean | null = false,
): { banner: { message: string; description: string } | null; toHint: string; button: string } {
  const link = !ftl
    ? ""
    : usesPortal === null
      ? " Whether the haulier works in its portal could not be read: the PDF carries the haulier's link unless it does."
      : usesPortal
      ? " The haulier works in its portal: the PDF carries no link, and the haulier confirms the order and uploads the POD in the portal."
      : " The PDF carries the haulier's link to confirm the order and upload the POD, and the link is shown here once to copy; recording it as sent again renews the link.";
  if (emailConfigured === null) return { banner: null, toHint: "The haulier's addresses, recorded with the order", button: "Record as sent and download PDF" };
  if (!emailConfigured) {
    return {
      banner: {
        message: "E-mail sending is off in this app",
        description: `The order is recorded as sent — nothing is e-mailed — and its PDF downloads for you to send to the haulier.${link}`,
      },
      toHint: "The haulier's addresses, recorded with the order (not e-mailed)",
      button: "Record as sent and download PDF",
    };
  }
  if (!recipients) {
    return {
      banner: { message: "No address in To", description: `Without one the order is only recorded as sent — nothing is e-mailed — and its PDF downloads for you to send to the haulier.${link}` },
      toHint: "The haulier's addresses: the order is e-mailed to them",
      button: "Record as sent and download PDF",
    };
  }
  return { banner: null, toHint: "The haulier's addresses: the order is e-mailed to them with its PDF", button: "Send and download PDF" };
}

/** The haulier's link view: whether the order was e-mailed (with the link in it) or only recorded, and whether the PDF downloaded. */
export function linkViewText(orderNumber: string, recordedOnly: boolean, downloaded: boolean): { message: string; description: string } {
  const pdf = downloaded ? " — the PDF is downloaded" : "";
  if (!recordedOnly) {
    return {
      message: `${orderNumber} is e-mailed to the haulier${pdf}`,
      description: "The e-mail carries this link too. Through the link the haulier confirms the order and uploads the POD.",
    };
  }
  return {
    message: `${orderNumber} is recorded as sent${pdf}`,
    description: `Send ${downloaded ? "the PDF, or this link," : "this link"} to the haulier yourself: it was not e-mailed. Through the link the haulier confirms the order and uploads the POD.`,
  };
}

/**
 * Puts the text on the clipboard; false when there is no clipboard (a page not served over
 * https) or it refuses - the dialog then selects the link for the user to copy by hand.
 */
export async function copyText(text: string, clipboard: Pick<Clipboard, "writeText"> | undefined): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * What the trip says of our carrier conditions (Test Council S10-03): accepted on the link or in the
 * portal, with the version; or - once conditions are set and the confirmation was recorded by one of
 * us, by phone or mail - that they were not accepted there, so nobody takes the truck for covered by
 * an acceptance that does not exist. "" when there is nothing to say (no conditions, not confirmed).
 */
export function conditionsLine(
  trip: { conditionsAccepted: { version: number; by: string; at: string } | null; transportOrder: { confirmedAt: string | null; confirmedVia: "LINK" | "USER" | null } | null },
  conditionsVersion: number,
  formatAt: (iso: string) => string,
): string {
  const a = trip.conditionsAccepted;
  if (a) return `Version ${a.version} accepted by ${a.by} ${formatAt(a.at)}`;
  const order = trip.transportOrder;
  if (conditionsVersion > 0 && order?.confirmedAt && order.confirmedVia === "USER") {
    return "Not accepted on the link: the confirmation was recorded by a user. The conditions are printed at the end of the order the haulier holds.";
  }
  return "";
}
