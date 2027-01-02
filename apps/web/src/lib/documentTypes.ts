/**
 * Business document types used by the Documents and Customs tabs.
 * Mirrors DOC_TYPES / DOC_REQUIRED / DOC_OPTIONAL from the approved mockup.
 */
export const DOCUMENT_TYPES = [
  "Invoice",
  "Packing list",
  "Bill of Lading",
  // The carrier's bill for the whole box, kept apart from the shipment's own: it never goes out with the House BLs.
  "Master Bill of Lading",
  "Booking confirmation",
  "Customs document",
  "Import Instructions",
  "CMR / POD",
  "Carrier notice",
  "Insurance",
  "Certificate of origin",
  "MSDS",
  "Dangerous Goods Declaration",
  "Airfreight Charges",
  "Railfreight Charges",
  "Seafreight Charges",
  "Pre-carriage Charges",
  "On-carriage Charges",
  "Insurance Charges",
  "Other",
] as const;

/** The type of a Master B/L (or Master AWB): never a house's, so no download for a customer or an agent takes it. */
export const MASTER_BILL_TYPE = "Master Bill of Lading";

/** Whether a stored type is one of DOCUMENT_TYPES (legacy values and empty ones are not). */
export const isKnownDocumentType = (documentType: string) =>
  (DOCUMENT_TYPES as readonly string[]).includes(documentType);

/**
 * The name a type is shown under. Stored types stay as they are (the server reads "Invoice" for
 * the customs status); only the name on screen differs where the stored one is too short.
 */
const DOCUMENT_TYPE_LABELS: Record<string, string> = { Invoice: "Commercial Invoice" };
export const documentTypeLabel = (documentType: string) => DOCUMENT_TYPE_LABELS[documentType] ?? documentType;

/** Whether a document may be shown to a handling agent, as the server's rule (shipments lib/coLoadingAgentFile): not what others charge us, nor one with no type. */
export const mayShowToAgent = (documentType: string) => documentType !== "" && !documentType.endsWith("Charges");

/** Documents a shipment is expected to have; which of them one needs: app/shipments/_lib/requiredDocuments. */
export const REQUIRED_DOCUMENT_TYPES = [
  "Invoice",
  "Packing list",
  "Bill of Lading",
  "Booking confirmation",
  "Customs document",
  "CMR / POD",
] as const;

/** The safety paperwork a shipment of dangerous goods has to have as well. */
export const SAFETY_PAPERWORK_TYPES = ["MSDS", "Dangerous Goods Declaration"] as const;

/** "Co" that is a company's or Co-Loading's, not a certificate of origin: "Novak & Co BL 1.pdf", "ABC Co., Ltd BL 1.pdf". */
const COMPANY_CO = /(&|(^|[^a-z0-9])and)[^a-z0-9]*co([^a-z0-9]|$)|(^|[^a-z0-9])co[^a-z0-9]*((ltd|llc|inc|kg)([^a-z]|$)|load)/g;

// "Co" right after another word, as in "ABC Co. BL 1.pdf": a company's where the name is a B/L's or AWB's.
const NAMED_CO = /(?<![\p{L}\d])(?!cert)\p{L}+[^\p{L}\d]+co(?![\p{L}\d])/gu;

// A Master B/L or AWB by its name, unless it names the house's too - as the server tells one apart (shipments lib/shipmentDocsZip isMasterBill).
const MASTER_BILL_NAME = /(^|[^a-z0-9])m(bl|bol|awb)([^a-z]|$)|master[^a-z0-9]{0,3}(b[^a-z0-9]?l([^a-z]|$)|bol([^a-z]|$)|bill|awb|air.?way)/;
const HOUSE_BILL_NAME = /(^|[^a-z0-9])h(bl|bol|awb)([^a-z]|$)|(^|[^a-z])house/;

/**
 * Best-effort type guess from a file name, offered to the user as a
 * pre-filled suggestion; the side panel adds files with it and says so. A wrong one is put right in the
 * Documents tab until customs has judged the document.
 */
export function guessDocumentType(fileName: string): string {
  // A short word stands apart from letters and digits only: "_" parts it too (CMR_88.pdf, MBL_910.pdf: SHP-0891).
  // One code per letter: a Mac keeps "ů" as "u" and a ring of its own, and "původ" was not found in it.
  const n = fileName.normalize("NFC").toLowerCase();
  if (/((^|[^a-z])m?sds([^a-z]|$)|safety.?data.?sheet)/.test(n)) return "MSDS";
  if (/((^|[^a-z])dgd([^a-z]|$)|dangerous.?goods|(^|[^a-z])imo.?decl)/.test(n)) return "Dangerous Goods Declaration";
  const bill = MASTER_BILL_NAME.test(n) && !HOUSE_BILL_NAME.test(n) ? MASTER_BILL_TYPE : "Bill of Lading";
  // Not every word that starts so: an inventura or investice, and fakturace or fakturační údaje, are no invoice.
  if (/(^|[^a-z])(inv([^a-z]|$)|invoic|faktur([auy](?![a-zá-ž])|ou))/.test(n)) return "Invoice";
  if (/(packing|balic|pack.?list)/.test(n)) return "Packing list";
  // A booking, a declaration or a CMR often names the B/L it belongs to, whichever: it stays what it is.
  if (/(booking|rezervac)/.test(n)) return "Booking confirmation";
  if (/(customs|celni|celní|jsd|(^|[^a-z0-9])sad([^a-z0-9]|$))/.test(n)) return "Customs document";
  if (/((^|[^a-z0-9])cmr([^a-z0-9]|$)|(^|[^a-z0-9])pod([^a-z0-9]|$)|proof.?of.?delivery|dodac)/.test(n)) return "CMR / POD";
  if (/(bill.?of.?lading|(^|[^a-z0-9])bol([^a-z0-9]|$)|(^|[^a-z0-9])hbl([^a-z0-9]|$)|(^|[^a-z0-9])mbl([^a-z0-9]|$)|konosament)/.test(n)) return bill;
  if (/(insur|poji[sš]t)/.test(n)) return "Insurance";
  const names = n.replace(COMPANY_CO, " ");
  const billNamed = /(^|[^a-z0-9])(bl([^a-z0-9]|$)|[hm]?awb([^a-z]|$))/.test(n);
  // An original ("původní" in Czech) says nothing of the origin.
  if (/(origin(?![aá])|p[uů]vod(?!n)|(^|[^a-z0-9])co([^a-z0-9]|$))/.test(billNamed ? names.replace(NAMED_CO, " ") : names)) return "Certificate of origin";
  // Last, as another document's name often gives the B/L or AWB it belongs to ("SAD BL 123.pdf"). Air Waybills
  // are filed as Bills of Lading: they have no type of their own.
  if (billNamed) return bill;
  // "MBL123456.pdf": the number right after it makes it no word of those looked for above.
  if (bill === MASTER_BILL_TYPE) return bill;
  return "";
}

/** The suppliers' invoices for a shipment's transport and insurance: listed, never reviewed by customs. */
export const SUPPLIER_INVOICE_TYPES = [
  "Airfreight Charges",
  "Railfreight Charges",
  "Seafreight Charges",
  "Pre-carriage Charges",
  "On-carriage Charges",
  "Insurance Charges",
] as const;

/**
 * The Documents tab lists a shipment's files in four groups, by document type. Commercial
 * is only ever invoices and packing lists; a type that is in none of the groups (Other, or
 * not set yet) is listed with the shipping documents.
 */
export const DOCUMENT_GROUPS = [
  { title: "Commercial Documents", types: ["Invoice", "Packing list"] },
  { title: "Shipping Documents", types: ["Bill of Lading", MASTER_BILL_TYPE, "Booking confirmation", "CMR / POD", "Insurance"] },
  { title: "Customs Documents", types: ["Customs document", "Import Instructions", "Certificate of origin"] },
  { title: "Safety Paperwork", types: SAFETY_PAPERWORK_TYPES },
  { title: "Suppliers Invoice(s)", types: SUPPLIER_INVOICE_TYPES },
] as const;

/** The tables the Customs tab can show: all but the suppliers' invoices, which customs doesn't work with. */
export const CUSTOMS_TAB_GROUPS = DOCUMENT_GROUPS.filter((g) => g.title !== "Suppliers Invoice(s)");

/**
 * The tables the Customs tab shows for a shipment: Safety Paperwork (MSDS, Dangerous Goods Declaration)
 * only for dangerous goods, or once such a file is on the shipment - customs may need the MSDS to
 * classify the goods. `documentTypes`: the types of the shipment's files.
 */
export function customsTabGroups(dangerous: boolean, documentTypes: readonly string[]): (typeof DOCUMENT_GROUPS)[number][] {
  return CUSTOMS_TAB_GROUPS.filter(
    (g) => g.title !== "Safety Paperwork" || dangerous || documentTypes.some((type) => documentGroupOf(type) === g),
  );
}

const FALLBACK_DOCUMENT_GROUP = DOCUMENT_GROUPS[1];

export function documentGroupOf(documentType: string): (typeof DOCUMENT_GROUPS)[number] {
  return DOCUMENT_GROUPS.find((g) => (g.types as readonly string[]).includes(documentType)) ?? FALLBACK_DOCUMENT_GROUP;
}

/** The supplier invoice type for a cost charge code ("" when none fits). */
const SUPPLIER_INVOICE_BY_CHARGE: Record<string, (typeof SUPPLIER_INVOICE_TYPES)[number]> = {
  air_freight: "Airfreight Charges",
  rail_freight: "Railfreight Charges",
  ocean_freight: "Seafreight Charges",
  pickup: "Pre-carriage Charges",
  delivery: "On-carriage Charges",
  insurance: "Insurance Charges",
};

export const supplierInvoiceType = (chargeCode: string): string => SUPPLIER_INVOICE_BY_CHARGE[chargeCode] ?? "";

/** The commercial paperwork customs needs before it can start: an invoice and a packing list. */
export const CUSTOMS_DOCUMENT_TYPES: readonly string[] = ["Invoice", "Packing list"];

/**
 * Documents customs approves or declines: everything in the Commercial and the Customs
 * Documents tables. Shipping documents are only shown, never reviewed.
 */
export const isReviewedDocumentType = (documentType: string) =>
  ([...DOCUMENT_GROUPS[0].types, ...DOCUMENT_GROUPS[2].types] as string[]).includes(documentType);

/**
 * The document that stands for each type among a shipment's files. One customs declined does not:
 * the type counts as missing until a file that was not declined is there.
 */
export function receivedDocumentsByType<T extends { documentType: string; customsStatus: string }>(files: readonly T[]): Map<string, T> {
  const byType = new Map<string, T>();
  for (const file of files) {
    if (file.documentType && file.customsStatus !== "declined" && !byType.has(file.documentType)) byType.set(file.documentType, file);
  }
  return byType;
}

/** Customs review status of one document. */
export type CustomsReviewStatus = "" | "approved" | "declined";
