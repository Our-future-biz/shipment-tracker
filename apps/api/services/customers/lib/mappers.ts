import { iso } from "../../../lib/db/serialize";
import type { ContactRecord } from "../schemas/contact.schema";
import type { CustomerAddressRecord } from "../schemas/customerAddress.schema";
import type { CustomerItemRow, CustomerRecord } from "../schemas/customer.schema";
import type { CustomerInvoiceRecord } from "../schemas/customerInvoice.schema";
import type { CustomerNoteRecord } from "../schemas/customerNote.schema";
import type { CustomerSiteRecord } from "../schemas/customerSite.schema";
import type { CustomerSupplierRatingRecord } from "../schemas/customerSupplierRating.schema";
import type { CustomerScreeningRecord } from "../schemas/customerScreening.schema";
import type { AddressItem, ContactItem, CustomerItem, CustomerSiteItem, DocumentItem, InvoiceItem, NoteItem, ScreeningEntry, SupplierRatingEntry, SupplierTerms } from "../interfaces/interfaces";
import { dateOutput } from "./dates";
import { customerLogoUrl } from "./logoUrl";

// Rows → API items: only the declared fields go out (no companyId, deletedAt, file bytes).

// A logo goes out as a link, never as its bytes. Its length tells a changed logo apart.
const logoLength = (r: CustomerItemRow | CustomerRecord) => ("logoLength" in r ? r.logoLength : (r.logoData ?? "").length);

export const toCustomerItem = (r: CustomerItemRow | CustomerRecord): CustomerItem => ({
  id: r.id,
  ico: r.ico,
  dic: r.dic,
  companyName: r.companyName,
  legalForm: r.legalForm,
  registeredAddress: r.registeredAddress,
  city: r.city,
  country: r.country,
  registrationDate: dateOutput(r.registrationDate),
  nace: r.nace,
  industry: r.industry,
  typicalCargo: r.typicalCargo,
  stability: r.stability,
  riskLevel: r.riskLevel,
  dataSource: r.dataSource,
  lastRegistryUpdate: r.lastRegistryUpdate,
  status: r.status,
  salesOwner: r.salesOwner,
  salesOwnerUserId: r.salesOwnerUserId,
  label: r.label,
  creditLimit: r.creditLimit,
  currency: r.currency,
  secondaryCurrencies: r.secondaryCurrencies,
  paymentTerms: r.paymentTerms,
  freightPaymentTerms: r.freightPaymentTerms,
  dutyPaymentTerms: r.dutyPaymentTerms,
  language: r.language,
  companyWebsite: r.companyWebsite,
  logoUrl: logoLength(r) > 0 ? customerLogoUrl(r.id, r.companyId, `${r.logoUpdatedAt}-${logoLength(r)}`) : "",
  logoSource: r.logoSource,
  logoUpdatedAt: r.logoUpdatedAt,
  totalRevenue: r.totalRevenue,
  totalProfit: r.totalProfit,
  totalShipments: r.totalShipments,
  lastActivityDate: dateOutput(r.lastActivityDate),
  roles: r.roles,
  supplierRating: r.supplierRating,
  supplierRatingReason: r.supplierRatingReason,
  supplierRatingBy: r.supplierRatingBy,
  supplierRatingAt: r.supplierRatingAt ? iso(r.supplierRatingAt) : null,
  // A screening whose result came off because the company was renamed or given another VAT number since
  // (Test Council S2-14) is still the last one on record: it was clear, and it is due again.
  screening: r.screenedAt
    ? {
        result: r.screeningResult || "clear",
        lists: r.screeningLists,
        note: r.screeningNote,
        by: r.screenedBy,
        at: iso(r.screenedAt),
        ...(r.screeningResult ? {} : { changedSince: true }),
      }
    : null,
  supplierTerms: toSupplierTerms(r),
  approvalStatus: r.approvalStatus,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const toSupplierTerms = (r: CustomerItemRow | CustomerRecord): SupplierTerms => ({
  paymentDays: r.supplierPaymentDays,
  currency: r.supplierCurrency,
  vatUnreliable: r.supplierVatUnreliable,
  bankAccountPublished: r.supplierBankAccountPublished,
  vatCheckedAt: dateOutput(r.supplierVatCheckedAt),
  bankAccounts: r.supplierBankAccounts,
  bankAccountsChangedAt: r.supplierBankAccountsChangedAt ? iso(r.supplierBankAccountsChangedAt) : null,
  bankAccountsChangedBy: r.supplierBankAccountsChangedBy,
  bankAccountsConfirmation: r.supplierBankAccountsConfirmation,
  bankAccountsConfirmedBy: r.supplierBankAccountsConfirmedBy,
});

export const toScreeningEntry = (r: CustomerScreeningRecord): ScreeningEntry => ({
  id: r.id,
  result: r.result,
  lists: r.lists,
  note: r.note,
  by: r.screenedBy,
  at: iso(r.createdAt),
});

export const toSupplierRatingEntry = (r: CustomerSupplierRatingRecord): SupplierRatingEntry => ({
  id: r.id,
  rating: r.rating,
  reason: r.reason,
  setBy: r.setBy,
  setAt: iso(r.createdAt),
});

export const toCustomerSiteItem = (r: CustomerSiteRecord): CustomerSiteItem => ({
  id: r.id,
  customerId: r.customerId,
  addressId: r.addressId,
  label: r.label,
  kind: r.kind,
  street: r.street,
  postcode: r.postcode,
  city: r.city,
  country: r.country,
  lat: r.lat,
  lng: r.lng,
  openingHours: r.openingHours,
  avizaceName: r.avizaceName,
  avizacePhone: r.avizacePhone,
  avizaceEmail: r.avizaceEmail,
  loadingNotes: r.loadingNotes,
  tailLiftNeeded: r.tailLiftNeeded,
  isDefault: r.isDefault,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const toContactItem = (r: ContactRecord): ContactItem => ({
  id: r.id,
  customerId: r.customerId,
  name: r.name,
  firstName: r.firstName,
  lastName: r.lastName,
  email: r.email,
  phone: r.phone,
  role: r.role,
  isMain: r.isMain,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const toNoteItem = (r: CustomerNoteRecord, evidence = false): NoteItem => ({
  id: r.id,
  customerId: r.customerId,
  type: r.type,
  content: r.content,
  author: r.author,
  colleagues: r.colleagues,
  evidence,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

/** Document metadata only: never the file bytes. */
export const toDocumentItem = (
  r: Omit<DocumentItem, "createdAt" | "updatedAt" | "validTo"> & { validTo: string | null; createdAt: Date; updatedAt: Date },
): DocumentItem => ({
  id: r.id,
  customerId: r.customerId,
  name: r.name,
  type: r.type,
  fileName: r.fileName,
  fileType: r.fileType,
  fileSize: r.fileSize,
  validTo: dateOutput(r.validTo),
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const toInvoiceItem = (r: CustomerInvoiceRecord): InvoiceItem => ({
  id: r.id,
  customerId: r.customerId,
  invoiceNumber: r.invoiceNumber,
  amount: r.amount,
  currency: r.currency,
  dueDate: dateOutput(r.dueDate),
  status: r.status,
  issuedAt: dateOutput(r.issuedAt),
  source: r.source,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

export const toAddressItem = (r: CustomerAddressRecord): AddressItem => ({
  id: r.id,
  customerId: r.customerId,
  types: r.types,
  label: r.label,
  street: r.street,
  city: r.city,
  postalCode: r.postalCode,
  country: r.country,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});
