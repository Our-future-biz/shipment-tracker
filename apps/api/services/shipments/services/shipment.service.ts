import { APIError, ErrCode } from "encore.dev/api";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import type { Actor } from "../../../lib/rbac";
import { canManageSales, shipmentFromQuoteBlocked, shipmentFromQuoteRefusal, shipmentLinkRefusal } from "../../../lib/salesPolicy";
import { isSalesReference, plainSalesReference, sameSalesReference } from "../../../lib/salesReference";
import log from "encore.dev/log";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { followBoxesInTurn, recordedOfBoxes, type RecordedOfBoxes } from "./masterJobBoxFollow";
import { reopenTicksOfLeft, type TickedShipment } from "./masterJobFilingTicks";
import { deliverContainerRenames, renameContainersInTurn } from "./masterJobRenames.service";
import { coLoadingQuotedService } from "./coLoadingQuoted.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { quoteCoLoadingServiceId } from "../lib/coLoadingService";
import { auth, customers, invoicing, quotes, warehouse } from "~encore/clients";
import { asCompany } from "../../../lib/internalCall";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { Tx } from "../db/db";
import { shipmentRepository, ATTENTION_TILE, INVOICING_FILTERS_WITH_LATE_CHARGES, type NewShipmentData, type ShipmentReference } from "../repositories/shipment.repository";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { masterJobDocumentRepository } from "../repositories/masterJobDocument.repository";
import { BOOKING_TYPE } from "../lib/housePapers";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import { movedFreeTime } from "../lib/masterJobBoxes";
import { MASTER_JOB_EVENTS, containerChanges } from "../lib/masterJobHistory";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { shipmentRefCounterRepository } from "../repositories/shipmentRefCounter.repository";
import { containerRepository } from "../repositories/container.repository";
import { cargoItemRepository } from "../repositories/cargoItem.repository";
import { cargoDimensionRepository } from "../repositories/cargoDimension.repository";
import { commercialInvoiceRepository } from "../repositories/commercialInvoice.repository";
import { customsOfficeRequestRepository } from "../repositories/customsOfficeRequest.repository";
import { carrierCodeOf } from "../lib/carriers";
import { changedByOthers, changedRefusal, changedSince, shipmentMrn, tidyText } from "../lib/writtenValues";
import { FULL_LOAD, containersFromHouses, linkedHouseData, syncedShipmentData, withWholeVessel } from "../lib/masterJobSync";
import { CUSTOMS_CLEARED, EXCEPTIONS_CLOSED_BY, eventsFromChanges, heldFieldChanges, lastEventOf, ticksFromChanges, unticksFromChanges, type TrackingKind, type TrackingSource } from "../lib/trackingEvents";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import { invalidContainerNumber, invoiceValueByCurrency, isValidContainerNumber, matchContainerRows, normalizeContainerNumber, projectCargo, renumberedContainers, repeatedContainerNumber } from "../lib/cargoProjection";
import { CANCELLED_RELEASE, CANCELLED_STATUS, CANCEL_REASON_EMPTIED, emptiesCancelReason, listedName, actionStamp, actualDayRefusal, cancelReasonRefusal, isCancelledStatus, isCancelling, cfsDefault, cfsFollowingHub, exportBolDefaults, exportHouseBolDefault, isCreditApproval, isCreditApproved, listedChoice, numberFieldsRefusal, startingStateDefaults, startingStatusFor, statusForDirection } from "../lib/fieldDefaults";
import { USER_ID_COLUMNS, USER_ID_FIELDS, linkedUser, mayNameUser } from "../lib/userLinks";
import { quoteLinksService } from "./quoteLinks.service";
import { needsAttentionService } from "./needsAttention.service";
import type { LinkTarget, NamingShipment, ShipmentListFilters } from "../repositories/shipment.repository";
import type { NewShipmentRecord, ShipmentRecord } from "../schemas/shipment.schema";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import type { ContainerRecord } from "../schemas/container.schema";
import type { CargoItemRecord } from "../schemas/cargoItem.schema";
import type { CargoDimensionRecord } from "../schemas/cargoDimension.schema";
import type { CommercialInvoiceRecord } from "../schemas/commercialInvoice.schema";
import type {
  ContainerLine,
  CargoItemLine,
  CargoDimensionLine,
  CommercialInvoiceLine,
  CostImportOutcome,
  CustomerShipmentFacts,
  PeopleNormalizeResult,
  ReferenceNormalizeResult,
  QuotedSailingOutcome,
  QuoteLinkOutcome,
  QuoteShipments,
  QuoteSyncResult,
  ShipmentsNeedingAttention,
  ShipmentItem,
  ShipmentTileCounts,
  RemeasureAcceptance,
  CustomsPriority,
  PalletType,
  AdrPackingGroup,
  SearchShipmentsResponse,
  SearchContainersResponse,
  CarrierRelease,
  CustomerJob,
  JobDates,
} from "../interfaces/interfaces";
import { mainSearchNumber } from "../../../lib/mainSearch";
import { iso } from "../../../lib/db/serialize";
import { billOfLadingKey } from "../../../lib/billOfLading";
import { deliverShipmentPushes, oweBillingFollow, oweJobNumberPush, owePushes } from "./shipmentPush.service";
import { assertDeletableInTrucking, assertNoTruckingHold } from "./truckingHold.service";
import { isUuid } from "../../../lib/uuid";
import { checkHouseBlFigures } from "../lib/houseBlFigures";
import { publicFields } from "../lib/rows";
import { bookedDimensionsFromQuote } from "../lib/bookedDimensions";
import { jobFieldShown, jobPortText } from "../lib/jobPorts";
import { changesTaxDate } from "../lib/taxDate";
import { withOpenInvoice } from "../lib/openInvoices";
import { houseLoadTypeProblem, houseModeProblem, housesDirection, linkKindProblem, linkModeProblem, masterJobKind, masterJobMode, reviveModeProblem } from "../lib/masterJobKind";
import { customsOfficeForProcedure, customsOfficeLockRefusal, customsOfficeRefusal } from "../lib/customsOffice";
import {
  approvedByLockRefusal,
  BILLED_UNCHECKED,
  BILLED_WITHOUT_INVOICE,
  BL_DATES,
  BL_DATE_FIELDS,
  blDateRefusal,
  cancelInvoicedRefusal,
  CHARGES_UNCHECKED,
  INVOICED_STATUS_KEPT,
  INVOICED_STATUS_LOCKED,
  INVOICED_UNCHECKED,
  leavesInvoicedStatus,
  COSTS_CHECK_REFUSAL,
  creditCheckLockRefusal,
  customerRoleRefusal,
  DETAILS_REFUSAL,
  isInvoicingDepartment,
  SALES_REFERENCE_INVOICED,
  invoicedRefusal,
  isBilledStatus,
  isDetailsManager,
  isInvoicedStatus,
  isOpenToPerson,
  touchesDetails,
  warehouseDatesRefusal,
} from "../lib/shipmentEditRule";
import { dangerousFromAdr, normalizeCargoDimensions, normalizeStops } from "../lib/roadFreight";
import { goodsCompleted, type CargoLinesSave } from "../lib/coLoadingDangerousDetails";
import { detailRowChanges, type DetailRowLists } from "../lib/detailRowsAudit";
import { isConsigneeChange, partyContact, partyStop, stopKeys, type Party } from "../lib/partyAddress";
import { AGENT_CONTACT, CONSIGNEE_CONTACT, CUSTOMER_PIC, SHIPPER_CONTACT, linkContact, type ContactMode } from "../lib/contactLinks";
import { shipmentPartiesChanged } from "../topics";
import { deliverShipmentEvents } from "./shipmentEvents.service";
import { INVOICED_STATUS, bookingMakesFinal, jobNumberFor, referenceIsFinal } from "../lib/jobNumber";
import { jobNumberDigits } from "../../../lib/jobNumber";
import { companyUsers, matchUser, requireUserEmail, userEmailOf, type CompanyUser } from "../../../lib/companyUsers";
import { isPrepaymentTerms } from "../../../lib/paymentTerms";
import { assertMaxChars } from "../../../lib/textLength";
import { userNamesOf } from "../lib/userName";
import { PERSON_FIELDS, planPeopleNormalize, requireApprovedBy } from "../lib/people";
import { assertTimes, clearStaleTimes } from "../lib/dateTimes";
import { dropSharesOfLeftShipments } from "../lib/masterJobCosts";
import { heldForTerms, houseDocument, overrideLine, passOverride, prepaymentStop, setsWarehouseRelease, type PaymentCheck, type ReleaseKind, type ReleaseOverride } from "../lib/prepaymentStop";
import { RELEASE_REQUEST_FIELD, WHAT_OF_KIND, approvedReason, closedLine, passDecidedSince, unusedLine } from "../lib/releaseRequest";
import { shipmentReleaseOverrideRepository } from "../repositories/shipmentReleaseOverride.repository";
import { shipmentReleaseRequestRepository } from "../repositories/shipmentReleaseRequest.repository";
import {
  ALREADY_ACCEPTED,
  REMEASURE_ACCEPTED,
  REMEASURE_COSTS_CHECKED,
  alreadyAccepted,
  acceptedLinesOf,
  exactFiguresOf,
  parseRemeasuredLines,
  readFigures,
  roundedFigures,
  type CargoDetailsRead,
  type RemeasuredLine,
} from "../lib/remeasureAccept";
import { CARGO_LINES_CHANGED, CONTAINERS_CHANGED, INVOICES_CHANGED, sameCargoItems, sameCargoLines, sameCommercialInvoices, sameContainers } from "../lib/cargoLinesGuard";
import { keepsReleasedDay } from "../lib/gateReleasedDay";
import { PREPAYMENT_UNCHECKED_FIELD, PREPAYMENT_UNCHECKED_LINE } from "../lib/releaseUnchecked";
import { dimensionFiguresFilled } from "../lib/remeasureNotice";
import { shownCargo } from "../lib/remeasureMatch";

// The customers a write links to, by the field holding the link: read once, for the link check
// and for the party fill after it.
type LinkedCustomer = Awaited<ReturnType<typeof customers.customerGet>>["customer"];
type LinkedCustomers = Partial<Record<"customerId" | "shipperId" | "consigneeId" | "agentId" | "principalPartyId", LinkedCustomer>>;

// The contacts of the customers a write names, read at most once each per request: the party
// fill and the contact links share them.
type CustomerContacts = Awaited<ReturnType<typeof customers.contactList>>["data"];
type ContactsOnce = (customerId: string) => Promise<CustomerContacts>;
function contactsOnce(): ContactsOnce {
  const read = new Map<string, Promise<CustomerContacts>>();
  return (customerId) => {
    let contacts = read.get(customerId);
    if (!contacts) {
      contacts = customers.contactList({ customerId }).then((r) => r.data);
      read.set(customerId, contacts);
    }
    return contacts;
  };
}

/**
 * Links the contacts a write names to the Customer Database (lib/contactLinks linkContact): the
 * Customer's PIC (`picMode`: refused or left out when it is no contact of the customer) and the
 * Shipper / Consignee Contact (free text allowed). `pic: false` leaves the PIC for later.
 */
async function linkContacts(
  data: Record<string, unknown>,
  existing: ShipmentRecord | undefined,
  contactsOf: ContactsOnce,
  { picMode, pic = true }: { picMode: ContactMode; pic?: boolean },
): Promise<void> {
  await linkContact(data, existing, SHIPPER_CONTACT, contactsOf, "free");
  await linkContact(data, existing, CONSIGNEE_CONTACT, contactsOf, "free");
  await linkContact(data, existing, AGENT_CONTACT, contactsOf, "free");
  if (pic) await linkContact(data, existing, CUSTOMER_PIC, contactsOf, picMode);
}

// Extra detail rows accepted alongside the shipment's own fields on create/update.
export interface DetailRows {
  containers?: ContainerLine[];
  cargoItems?: CargoItemLine[];
  cargoDimensions?: CargoDimensionLine[];
  commercialInvoices?: CommercialInvoiceLine[];
}

// How a shipment is made from a sales quote, alongside its own fields on create.
interface FromQuote {
  /** The reference of the quote the shipment is created from. */
  fromQuoteNumber?: string;
  /** The version of the quote the values sent were read from: a quote changed since is refused. */
  expectedQuoteDataVersion?: number;
  /** Create it although a live shipment was already created from that quote. */
  allowSecondShipment?: boolean;
  /** The House B/L a document reading creates the shipment for: each House B/L once (createForHouseBol). */
  fromHouseBol?: string;
  /** The values were read off a document: a blank one is not written, and each read one gets its line in the history. */
  fromReading?: boolean;
}

/**
 * What a create writes: the shipment's own fields (a blank priority allowed), plus its detail rows.
 * The job number is always the company's next one, given out when the shipment is stored.
 */
export type ShipmentCreateData = Omit<NewShipmentRecord, "companyId" | "jobNumber" | "jobNumberFinal" | "customsPriority"> & BlankablePriority & DetailRows & FromQuote;

/** What a caller inside the backend writes in the turn that creates the shipment: both are stored, or neither. */
export interface CreateWithin {
  /** Before the job number is taken; a throw creates nothing. */
  before(tx: Tx): Promise<void>;
  /** With the shipment stored. */
  after(tx: Tx, created: ShipmentRecord): Promise<void>;
}

// What a create answers: the shipment, and for one made from a quote how each further step went.
export interface CreatedShipment {
  shipment: ShipmentItem;
  quoteLink?: QuoteLinkOutcome;
  costImport?: CostImportOutcome;
  quotedSailing?: QuotedSailingOutcome;
  /** Why containers or cargo lines were not saved although the shipment was created. */
  detailRowsError?: string;
}

// Why a step failed, as the answer of a create reports it: the sentence of whoever refused.
// Any other failure is in the log and not in the answer - a database error carries its whole
// statement and the values that went into it.
const reasonOf = (err: unknown): string => (err instanceof APIError ? err.message : "an unexpected error occurred");

/**
 * The fields of an update that change what a shipment is in its Co-Loading box: its cargo figures,
 * its status (a cancelled one is not counted), and whether it is dangerous goods (its own tick, or
 * a cargo line's UN number or class - Owl Council 2, C10). Its containers too: one taken off takes its cargo lines with it.
 */
const BOX_FIGURE_FIELDS = ["pcs", "totalWeightTons", "totalVolumeCbm", "cargoDimensions", "containers", "status", "dangerous"] as const;

/**
 * What an update may write: any of the shipment's own fields, plus its detail rows. Whether the
 * reference is final is not one of them: only Invoicing marks it (finalizeReference).
 */
export type ShipmentUpdateData = Partial<Omit<NewShipmentRecord, "customsPriority" | "jobNumberFinal">> & BlankablePriority & DetailRows;

/**
 * What an update was decided on, checked again on the shipment as its write turn finds it, before
 * anything is written: it throws to refuse the write, and then nothing of it is stored. For an
 * action that reads the shipment, decides and only then writes (releasing the House BoL, an
 * approved Customs Office): a write of the shipment made in between is seen here.
 */
export type StillHolds = (current: ShipmentRecord) => void;

/** What a release brings along to an update. */
export interface ReleaseExtras {
  /** The House BoL release's override, decided before the write (releaseHouseBol): recorded in its write turn. */
  houseBolOverride?: ReleaseOverride;
  /**
   * The app's own write of Warehouse Released (the gate's outbox, council round 4): the day is set only while the
   * shipment's day is empty or one of these (the days the gate's own releases wrote), checked in the write turn - a
   * day a person set in Shipments between the gate's read and this write stays. Left out, the day is written as sent.
   */
  warehouseReleasedReplaces?: readonly string[];
  /**
   * Lines of the shipment's history the write adds in its own turn (a hand-over, a Holiday Cover, a
   * release with the work not yet invoiced unchecked). An accepted remeasurement writes its own, in
   * its own turn (acceptRemeasurement).
   */
  history?: { field: string; oldValue: string | null; newValue: string | null }[];
  /**
   * The caller's own write, done in the shipment's write turn once its row is saved, so the two land
   * together or not at all (the cover job marking the Holiday Cover it sets). It throws to refuse the write.
   */
  alongside?: (tx: Tx) => Promise<void>;
  /**
   * The cargo dimension lines the page saving them started from (Cargo Details, mock test council
   * Y10): the write's lines are saved only while the shipment still holds these, else it is refused
   * (CARGO_LINES_CHANGED) - a page opened before a colleague's save would write its old lines back
   * over theirs. Left out, the lines are saved as sent.
   */
  expectedCargoDimensions?: CargoDimensionLine[];
  /** The same for the cargo description lines (mock test 5566): what the page saving them started from. */
  expectedCargoItems?: CargoItemLine[];
  /** The same for the commercial invoices: what their window was opened with. */
  expectedCommercialInvoices?: CommercialInvoiceLine[];
  /**
   * The containers the page saving them started from (Container Details): the write's containers are
   * saved only while the shipment still has these, else it is refused (CONTAINERS_CHANGED) - a page
   * opened before a colleague's save would write its old containers (their seals, Pieces, Gross
   * Weight and Volume) back over theirs. Left out, the containers are saved as sent.
   */
  expectedContainers?: ContainerLine[];
  /**
   * A container row this write takes away gives its cargo items and dimensions to the shipment (no
   * container) instead of taking them with it (ON DELETE CASCADE): the app's own take-off of a box's
   * containers - a Co-Loading roll, a removal, Short-shipped or Departed taking a house off the box's
   * Master Job - never deletes the house's cargo lines (Review R1-M3). Internal only: the PATCH
   * controller picks its extras by name.
   */
  keepCargoOfRemovedContainers?: boolean;
  /** The container (its id) that came in place of the ones taken away: their items and dimensions go onto it (lib/masterJobSync keptCargo). Internal only. */
  cargoOfRemovedTo?: string;
  /**
   * The values the user saw in the fields the write sends: field to value, "" for an empty one. Checked in the write
   * turn: one that holds another value by now refuses the write (code aborted, details { changed }), nothing stored.
   */
  expected?: Record<string, string>;
  /** The values were read off a document: a blank one is not written, so it never clears what is stored. */
  fromReading?: boolean;
  /**
   * The master job's own copy of its values onto the shipment, or its link to one (masterJob.service): the master
   * job has judged the shipment's Load Type and Freight Mode itself, under its lock. Internal only.
   */
  judgedByMasterJob?: boolean;
  /** Whether it has an open invoice, asked already for all the master job's shipments at once (openInvoicesAmong): not asked again. Internal only. */
  invoiced?: boolean;
  /** Whether it ever had an invoice, asked already in the same way (everInvoicedAmong). Internal only. */
  hadInvoice?: boolean;
}

/** Why a new shipment can't be made on this master job, with these on it; null when it can. */
function misfitOfNew(masterJob: MasterJobRecord, houses: readonly ShipmentRecord[], shipment: Pick<NewShipmentData, "loadType" | "freightMode" | "status">): string | null {
  const made = [{ jobNumber: "The new shipment", loadType: shipment.loadType ?? "", freightMode: shipment.freightMode ?? "", status: shipment.status ?? "" }];
  return linkKindProblem(masterJob, houses, made) ?? linkModeProblem(masterJob, houses, made);
}

/** An update worked out, ready to be written (prepareUpdate). */
export interface PreparedUpdate {
  /** Writes it, in the shipment's write turn. */
  write: (tx: Tx) => Promise<void>;
  /** Once committed: pushes, the customer's figures, the quote, the Co-Loading box. */
  finish: () => Promise<void>;
  /** The master job to hold through the write too, before the shipment (shipmentRepository.writeTurn). */
  masterJobId?: string;
}

// The dates whose recording closes exceptions, as the fact it is (lib/trackingEvents EXCEPTIONS_CLOSED_BY).
const CLOSING_DATES: Record<string, TrackingKind> = { actualDeparture: "departed", actualArrival: "arrived" };

/** The exceptions a date closed that nothing closes once it is taken back: a "Rolled" stays closed by the ATA after the ATD is cleared. */
function exceptionsLeftOpen(field: string, after: Record<string, unknown>): TrackingKind[] {
  const closedBy = (f: string) => (CLOSING_DATES[f] ? (EXCEPTIONS_CLOSED_BY[CLOSING_DATES[f]!] ?? []) : []);
  const held = Object.keys(CLOSING_DATES).filter((f) => f !== field && after[f]);
  return closedBy(field).filter((kind) => !held.some((f) => closedBy(f).includes(kind)));
}

/** Whether a write changes what its master job judges a shipment by: its Load Type, its Freight Mode, or a cancelled one going again. */
function kindChanges(existing: ShipmentRecord, data: Partial<NewShipmentRecord>): boolean {
  const differs = (key: "loadType" | "freightMode") => key in data && (data[key] ?? "").trim().toLowerCase() !== (existing[key] ?? "").trim().toLowerCase();
  const revived = isCancelledStatus(existing.status) && "status" in data && !isCancelledStatus(data.status);
  return differs("loadType") || differs("freightMode") || revived;
}

// The most open jobs of a customer one answer lists (Accounts Receivable's work not yet invoiced).
const MAX_OPEN_JOBS = 5000;

// Project table rows down to the API line shapes (drop internal
// shipmentId/companyId/timestamps; containers keep their id — cargo lines
// reference it and clients echo it back on updates).
function toContainerLine(row: ContainerRecord): ContainerLine {
  return {
    id: row.id,
    containerNumber: normalizeContainerNumber(row.containerNumber),
    sealNumber: row.sealNumber,
    type: row.type,
    teu: row.teu,
    packages: row.packages,
    packageType: row.packageType,
    grossWeight: row.grossWeight,
    volume: row.volume,
  };
}

function toCargoItemLine(row: CargoItemRecord): CargoItemLine {
  return {
    containerId: row.containerId,
    cargoDescription: row.cargoDescription,
    hsCode: row.hsCode,
    pieces: row.pieces,
    packageType: row.packageType,
    grossWeight: row.grossWeight,
    commercialInvoiceValue: row.commercialInvoiceValue,
    currency: row.currency,
  };
}

function toCargoDimensionLine(row: CargoDimensionRecord): CargoDimensionLine {
  return {
    containerId: row.containerId,
    pieces: row.pieces,
    lengthCm: row.lengthCm,
    widthCm: row.widthCm,
    heightCm: row.heightCm,
    dimensionUnit: row.dimensionUnit === "in" ? "in" : "cm",
    weightPerPcKg: row.weightPerPcKg,
    volumePerPcM3: row.volumePerPcM3,
    packageType: row.packageType,
    stackable: row.stackable,
    palletType: row.palletType as PalletType | null,
    adrUn: row.adrUn,
    adrClass: row.adrClass,
    adrPackingGroup: row.adrPackingGroup as AdrPackingGroup | null,
    adrLimitedQuantity: row.adrLimitedQuantity,
  };
}

function toCommercialInvoiceLine(row: CommercialInvoiceRecord): CommercialInvoiceLine {
  return { invoiceNumber: row.invoiceNumber, value: row.value, currency: row.currency };
}

function uniqueJoin(values: string[]): string {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))].join(", ");
}

// The shipment's own Commercial Invoice fields follow the invoice rows whenever they are
// saved: the numbers joined, the single value cleared (the rows carry the values now).
function legacyInvoiceFields(invoices: CommercialInvoiceLine[] | undefined) {
  if (invoices === undefined) return {};
  return { commercialInvoice: uniqueJoin(invoices.map((i) => i.invoiceNumber)), commercialInvoiceValue: null };
}

// Container and seal numbers live per-container; the shipment-level values are
// read-only aggregates of every container's value.
function aggregate(containers: ContainerLine[], field: "containerNumber" | "sealNumber"): string {
  return containers
    .map((c) => c[field])
    .filter((v) => v && v.trim().length > 0)
    .join(", ");
}

// Attach detail rows and the read-only projections to a shipment row. Colli, Type of
// packages, HS code and Cargo description: what the lines give wins over the value typed
// on the shipment, field by field; where the lines give nothing - a job with only a
// dimension line has no HS code or description to compute - the typed value still shows
// (user council O2 / E7, owner's answer Q2), so nothing typed on the job vanishes from the
// job page, the Customs tab or the Warehouse import once a line is saved.
function enrich(
  shipment: ShipmentRecord,
  containers: ContainerLine[],
  cargoItems: CargoItemLine[],
  cargoDimensions: CargoDimensionLine[],
  commercialInvoices: CommercialInvoiceLine[],
) {
  const ids = containers.map((c) => c.id);
  cargoItems = withOnlyContainer(cargoItems, ids);
  cargoDimensions = withOnlyContainer(cargoDimensions, ids);
  const p = projectCargo(containers, cargoItems, cargoDimensions);
  return {
    ...shipment,
    containers,
    cargoItems,
    cargoDimensions,
    commercialInvoices,
    // The invoice numbers and values come from the commercial invoice rows; the stored
    // single fields only show for shipments that have no rows.
    commercialInvoice: commercialInvoices.length
      ? uniqueJoin(commercialInvoices.map((i) => i.invoiceNumber))
      : shipment.commercialInvoice,
    // Null only until a shipment made from a quote before Booked Dimensions has them filled (getById).
    bookedDimensions: shipment.bookedDimensions ?? [],
    containerNumber: aggregate(containers, "containerNumber"),
    sealNumber: aggregate(containers, "sealNumber"),
    // With no lines the projection gives "" for each, so the typed value shows as before.
    pcs: p.pcs || shipment.pcs,
    typeOfPackages: p.typeOfPackages || shipment.typeOfPackages,
    hsCode: p.hsCode || shipment.hsCode,
    cargoDescription: p.cargoDescription || shipment.cargoDescription,
    civByCurrency: invoiceValueByCurrency(commercialInvoices),
    containerTypeSummary: p.containerTypeSummary,
    totalTeu: p.totalTeu,
    totalGrossWeightKg: p.totalGrossWeightKg,
    totalVolumeM3: p.totalVolumeM3,
  };
}

/** Of these shipments, those whose master job holds the booking confirmation: it was filed once, for all of them (Council Outlay 17, H5). Not one that was not in its box. */
async function bookedOnMasterJob(shipments: readonly { id: string; masterJobId: string | null }[], companyId: string): Promise<Set<string>> {
  const ids = [...new Set(shipments.flatMap((s) => (s.masterJobId ? [s.masterJobId] : [])))];
  const booked = await masterJobDocumentRepository.withType(ids, companyId, BOOKING_TYPE);
  const behind = await coLoadingSailingRepository.leftBehindOfEach([...booked], companyId);
  return new Set(shipments.filter((s) => s.masterJobId && booked.has(s.masterJobId) && !behind.get(s.masterJobId)?.has(s.id)).map((s) => s.id));
}

/** The types of a shipment's own documents, and the booking confirmation when its master job has it. */
const typesWith = (booked: boolean, documents: readonly { documentType: string }[]): string[] => {
  const types = documents.map((d) => d.documentType);
  return booked && !types.includes(BOOKING_TYPE) ? [...types, BOOKING_TYPE] : types;
};

/** What a master job is for the shipments likely to go on it: its own route, Load Type and Freight Mode, else the kind of those on it. */
async function linkTargetOf(masterJobId: string, companyId: string): Promise<LinkTarget | undefined> {
  const masterJob = isUuid(masterJobId) ? await masterJobRepository.getByIdForCompany(masterJobId, companyId) : null;
  if (!masterJob) return undefined;
  const houses = await shipmentRepository.findByMasterJobId(masterJobId, companyId);
  return {
    pol: masterJob.pol,
    pod: masterJob.pod,
    loadType: masterJobKind(masterJob, houses)?.loadType ?? "",
    freightMode: masterJobMode(masterJob.freightMode, houses),
    tradeDirection: masterJob.tradeDirection.trim() || housesDirection(houses),
  };
}

type EnrichedShipment = ReturnType<typeof enrich> & {
  masterJobMczNumber: string | null;
  masterJobRelease: CarrierRelease | null;
  licensePlate: string;
  documentTypes: string[];
  customsStatus: string;
  lastEvent: string;
};

// The Pick-up tab's License Plates, by shipment. A column of the grids: when Warehouse
// doesn't answer, the column stays empty rather than the whole list failing.
async function pickupPlates(shipmentIds: string[], companyId: string): Promise<Map<string, string>> {
  if (shipmentIds.length === 0) return new Map();
  try {
    const { jobs } = await warehouse._internalPickupPlates({ companyId, shipmentIds });
    return new Map(jobs.filter((j) => j.licensePlate).map((j) => [j.shipmentId, j.licensePlate]));
  } catch (err) {
    log.warn(err, "pick-up license plates not read");
    return new Map();
  }
}

/** How long the jobs with a late charge, once read, serve a company's next lists: one Invoicing queue load asks up to 7. */
export const LATE_CHARGE_IDS_KEPT_MS = 3_000;
/** The jobs invoicing names for To bill and All: a charge added after an invoice, and one to bill again after its credit. */
interface NamedToBill {
  lateChargeIds: readonly string[];
  creditedJobIds: readonly string[];
}
const lateChargeReads = new Map<string, { at: number; ids: Promise<NamedToBill | undefined> }>();

// The jobs with an open invoice and a charge on no invoice, that To bill and All take in (B4 / Q9). Read once for
// the company's lists of the next few seconds - the queue's view, its pages and its counts - so they agree, and the
// read is not repeated. When invoicing doesn't answer, the lists show what they did before Q9 (no late-charge job is
// added) rather than every Invoicing tab failing, as the Managers' money tiles do with their parts.
function lateChargeShipmentIds(companyId: string): Promise<NamedToBill | undefined> {
  const now = Date.now();
  const kept = lateChargeReads.get(companyId);
  if (kept && now - kept.at < LATE_CHARGE_IDS_KEPT_MS) return kept.ids;
  for (const [company, read] of lateChargeReads) if (now - read.at >= LATE_CHARGE_IDS_KEPT_MS) lateChargeReads.delete(company);
  const ids = invoicing
    ._internalLateChargeShipments(asCompany(companyId))
    .then((r): NamedToBill | undefined => ({ lateChargeIds: r.shipmentIds, creditedJobIds: r.creditedJobIds }))
    .catch((err: unknown) => {
      log.warn(err, "jobs with a charge added after their invoice not read; To bill and All list without them");
      return undefined;
    });
  lateChargeReads.set(companyId, { at: now, ids });
  return ids;
}

// The users' names by e-mail for a search in a person column (Handled By, Holiday Cover) or in all
// fields, which take those two in too (mock council S7-5); none for a search in other columns only.
// Users that can't be read leave the search to the e-mails, as before.
async function searchPeopleNamesFor(filters: Pick<ShipmentListFilters, "search" | "searchColumns">): Promise<Map<string, string> | undefined> {
  if (!filters.search?.trim()) return undefined;
  if (filters.searchColumns?.length && !filters.searchColumns.some((key) => Object.hasOwn(USER_ID_FIELDS, key))) return undefined;
  const users = await companyUsers().catch(() => [] as CompanyUser[]);
  const names = new Map<string, string>();
  for (const u of users) {
    const name = (u.displayName ?? "").trim();
    if (name && u.email.trim()) names.set(u.email.trim().toLowerCase(), name);
  }
  return names;
}

// The jobs a search finds by the number of their customs invoice, which Invoicing keeps: asked only for text with a
// figure in it, as such a number has. When Invoicing doesn't answer, or not in time, the search goes on
// without them: undefined, so that the answer can say so.
const CUSTOMS_INVOICE_SEARCH_MS = 1500;
async function customsInvoiceJobIds(companyId: string, search: string | undefined): Promise<string[] | undefined> {
  const q = search?.trim() ?? "";
  if (!/\d/.test(q)) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${CUSTOMS_INVOICE_SEARCH_MS} ms`)), CUSTOMS_INVOICE_SEARCH_MS);
  });
  try {
    return (await Promise.race([invoicing._internalCustomsInvoiceJobs({ q }, asCompany(companyId)), late])).shipmentIds;
  } catch (err) {
    log.warn(err, "customs invoice numbers not read; the search goes on without them");
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// The API shape of an enriched shipment: dates as ISO strings, no tenant/soft-delete columns.
// A sea job's POL, POD, Origin or Destination holding a carrier code saved before the pickers named it as its port reads
// "Shanghai (CNSHA)", not "Shanghai Hongqiao International Apt (CNSHA)": shown so, stored as it is
// (mock council S4-1). A sea job as the field defaults judge it: a Trucking job's stay as stored (lib/jobPorts).
function toShipmentItem(s: EnrichedShipment): ShipmentItem {
  const { createdAt, updatedAt, ...rest } = publicFields(s);
  const place = (text: string) => jobPortText(text, rest);
  return { ...rest, pol: place(rest.pol), pod: place(rest.pod), origin: place(rest.origin), destination: place(rest.destination), createdAt: iso(createdAt), updatedAt: iso(updatedAt) };
}

// Checked before anything is written, so a bad number never leaves a half-saved shipment. `stored`:
// the shipment's containers as they are - a number one already has is not asked again (n19).
function assertValidContainerNumbers(containers: ContainerLine[] | undefined, stored: readonly ContainerLine[] = []) {
  const bad = invalidContainerNumber(containers, stored);
  if (bad !== undefined) {
    throw APIError.invalidArgument(`Container number "${bad}" must be 4 letters followed by 7 digits (e.g. MSKU1234565)`);
  }
  const repeated = repeatedContainerNumber(containers, stored);
  if (repeated !== undefined) throw APIError.invalidArgument(`Container ${repeated} is listed twice`);
}

// Cargo lines may only point at containers of their own shipment. With exactly one
// container every line belongs to it (see withOnlyContainer), also one naming an id that
// is gone - e.g. sent from a screen opened before the only container was replaced, whose
// cargo moved to the new one. Otherwise a line naming another id (a container deleted
// meanwhile, whose cargo went with it; a foreign id) is dropped rather than coming back
// as shipment-level cargo - except a line naming `keptCargoOf`, the only container the
// same write removed: its cargo stays with the shipment, so the line becomes shipment-level.
function sanitizeContainerLinks<T extends { containerId?: string | null }>(lines: T[], validIds: Set<string>, keptCargoOf?: string): T[] {
  if (validIds.size === 1) {
    const [only] = validIds;
    return lines.map((l) => (l.containerId === only ? l : { ...l, containerId: only! }));
  }
  return lines.flatMap((l) => {
    if (!l.containerId || validIds.has(l.containerId)) return [l];
    return l.containerId === keptCargoOf ? [{ ...l, containerId: null }] : [];
  });
}

// A cargo line naming a client-made container id the stored container could not keep (another
// container already had it) names the id the container got instead.
function followRenamed<T extends { containerId?: string | null }>(lines: T[], renamed: Map<string, string>): T[] {
  if (!renamed.size) return lines;
  return lines.map((l) => {
    const id = l.containerId ? renamed.get(l.containerId) : undefined;
    return id ? { ...l, containerId: id } : l;
  });
}

const hasDetailRows = ({ containers, cargoItems, cargoDimensions, commercialInvoices }: DetailRows) =>
  containers !== undefined || cargoItems !== undefined || cargoDimensions !== undefined || commercialInvoices !== undefined;

// The one-container rule: when a shipment has exactly one container, every cargo line
// (dimensions and descriptions) belongs to it, also a line typed or imported before the
// container existed. Applied on every write and when a shipment is read, so Cargo
// Details, the grid's Dimensions dialog and the Matched check all see the same thing.
function withOnlyContainer<T extends { containerId?: string | null }>(lines: T[], containerIds: (string | undefined)[]): T[] {
  const only = containerIds.length === 1 ? containerIds[0] : undefined;
  return only ? lines.map((l) => (l.containerId ? l : { ...l, containerId: only })) : lines;
}

// Real `date` columns reject "" — the UI sends an empty string when a date cell is
// cleared, so coerce blanks to null. Same for the numeric money columns.
const DATE_FIELDS = new Set([
  "estimatedDeparture",
  "estimatedArrival",
  "actualDeparture",
  "actualArrival",
  "cargoReadinessDate",
  "pickupDate",
  "closingDate",
  "vgmClosing",
  "siClosing",
  "amsDeadline",
  "isfDeadline",
  "etaWarehouse",
  "warehouseReceivedDate",
  "warehouseReleasedDate",
  "plannedDeliveryDate",
  "actualDeliveryDate",
  "shipmentsDate",
  "equipmentDeliveryDate",
  "originalsReceivedDate",
  "telexReleaseReceivedDate",
  "deliveryOrderDate",
]);
/** "2027-04-05", a time after it or not; " BC" is how the database gives back a year mistyped before Christ, sent on unchanged. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?( BC)?$/;
const MONEY_FIELDS = new Set(["selling", "buying"]);
// How many of the newest changes of the fields in question tell whether all since the user's page are their own.
const OWN_CHANGES_READ = 100;
// What a new shipment starts with, whatever a document says: no line of a reading's history (recordReading).
const START_FIELDS = new Set(["personInCharge", "holidayCover", "department", "shipmentsDate", "customsStatus", "carrierCode", "createdBy", "jobNumberFinal", "masterJobId", "cancelReason"]);
// How many quotes one request may ask the shipments of: a page of the Quotes list at most.
const MAX_QUOTE_REFERENCES = 200;
// The most quote references a job number filter finds: a few letters of a job number match many shipments.
const MAX_REFERENCES_BY_JOB = 1000;
// The reference backfill asks Invoicing about this many shipments at a time, right before it
// renames them: the answer is the fresher for it (a job may be invoiced while the backfill runs).
const NORMALIZE_CHUNK = 50;
/** How many shipments one ask of _internalInvoicedShipments takes (its endpoint's limit). */
const INVOICED_ASK = 500;

// Requests may send "" for the customs priority; it is stored as Standard.
type BlankablePriority = { customsPriority?: CustomsPriority | "" };

function sanitizeTypedFields<T extends BlankablePriority>(
  data: T,
): Omit<T, "customsPriority"> & { customsPriority?: CustomsPriority } {
  const out: Record<string, unknown> = { ...data };
  assertTimes(out);
  // Total Weight, Total Volume and the Commercial Invoice Value: blank is none, any other text a number.
  const badNumber = numberFieldsRefusal(out);
  if (badNumber) throw APIError.invalidArgument(badNumber);
  for (const key of DATE_FIELDS) {
    const day = out[key];
    // Any other form ("05.04.2027") the database would read its own way, day and month swapped.
    if (typeof day === "string" && day.trim() && !(key in BL_DATES) && !(ISO_DAY.test(day.trim()) && isRealYmd(day.trim().slice(0, 10)))) throw APIError.invalidArgument(`"${day}" is not a date as YYYY-MM-DD`);
  }
  for (const key of Object.keys(out)) {
    if (out[key] !== "") continue;
    if (DATE_FIELDS.has(key)) out[key] = null;
    else if (MONEY_FIELDS.has(key)) out[key] = "0";
    // Customs Priority is never blank: a shipment is Standard until someone marks it Urgent.
    else if (key === "customsPriority") out[key] = "Standard";
  }
  return out as Omit<T, "customsPriority"> & { customsPriority?: CustomsPriority };
}

/**
 * A person's Status, Freight Mode and Invoicing Status, held to the lists (lib/fieldDefaults listedChoice); a Freight
 * Mode and an Invoicing Status are stored in the list's spelling. `existing`: the job as it is, none for one being created.
 * A status of another direction is refused, but not where this write sets the direction: it then moves to the new side (update, create).
 */
function assertListedChoices(
  data: { status?: string | null; freightMode?: string | null; invoicingStatus?: string | null; tradeDirection?: string | null; serviceName?: string | null },
  existing?: Pick<ShipmentRecord, "status" | "freightMode" | "invoicingStatus" | "tradeDirection" | "serviceName">,
): void {
  // The direction first: a status is judged by it below.
  for (const field of ["tradeDirection", "serviceName"] as const) {
    const sent = data[field];
    if (typeof sent !== "string") continue;
    const choice = listedName(field, sent, existing?.[field]);
    if ("refusal" in choice) throw APIError.invalidArgument(choice.refusal);
    data[field] = choice.value;
  }
  const keptDirection = existing && (data.tradeDirection === undefined || data.tradeDirection === existing.tradeDirection) ? existing.tradeDirection : undefined;
  for (const field of ["status", "freightMode", "invoicingStatus"] as const) {
    const sent = data[field];
    if (typeof sent !== "string") continue;
    const choice = listedChoice(field, sent, existing?.[field], keptDirection);
    if ("refusal" in choice) throw APIError.invalidArgument(choice.refusal);
    data[field] = choice.value;
  }
}

// The import's B/L in hand (D31): each a real day, stored trimmed - Postgres would refuse anything
// else with an error the user can't read - and never a day still to come (lib/shipmentEditRule
// blDateRefusal). `existing`: the job as it is, none for one being created.
function assertBlDates(data: Record<string, unknown>, existing?: Partial<Record<keyof typeof BL_DATES, string | null>>): void {
  const today = businessDay(new Date());
  for (const key of BL_DATE_FIELDS) {
    const value = data[key];
    if (typeof value !== "string") continue;
    const day = value.trim();
    if (day && !isRealYmd(day)) throw APIError.invalidArgument(`${BL_DATES[key]} must be a date as "YYYY-MM-DD"`);
    const future = blDateRefusal(BL_DATES[key], day, existing?.[key], today);
    if (future) throw APIError.invalidArgument(future);
    data[key] = day || null;
  }
}

/**
 * Why the write may not cancel the job (lib/fieldDefaults cancelReasonRefusal), checked before
 * anything else is asked; the reason is stored trimmed. `existing`: the job as it is, none for a
 * job being created - which, created already Cancelled Shipment, needs a reason as well.
 */
function assertCancelReason(data: Record<string, unknown>, existing?: Pick<ShipmentRecord, "status" | "cancelReason">): void {
  if (typeof data.cancelReason === "string") {
    data.cancelReason = data.cancelReason.trim();
    assertMaxChars(data.cancelReason as string, 1000, "The reason");
    if (emptiesCancelReason(existing, data.status as string | null | undefined, data.cancelReason)) throw APIError.invalidArgument(CANCEL_REASON_EMPTIED);
  }
  if (!("status" in data)) return;
  const refusal = cancelReasonRefusal(existing?.status ?? "", data.status as string | null | undefined, data.cancelReason);
  if (refusal) throw APIError.invalidArgument(refusal);
}

/**
 * The history line of a job created already cancelled: its reason, as an edit that cancels writes
 * it (field cancelReason). Null when it is not created cancelled, or nobody signed in creates it
 * (the line needs a user; no app write creates a cancelled job).
 */
function cancelLineOfNew(data: { status?: string | null; cancelReason?: string | null }, creatorUserId: string | undefined): { userId: string; reason: string } | null {
  const cancelled = (data.status ?? "").trim() === CANCELLED_STATUS;
  return cancelled && creatorUserId && data.cancelReason ? { userId: creatorUserId, reason: data.cancelReason } : null;
}

/** The MRN as it is stored, in the form customs issues it (lib/writtenValues shipmentMrn). `existing`: the job as it is. */
function assertMrn(data: { mrn?: string | null }, existing?: Pick<ShipmentRecord, "mrn">): void {
  if (typeof data.mrn !== "string") return;
  const mrn = shipmentMrn(data.mrn, existing?.mrn ?? "");
  if ("refusal" in mrn) throw APIError.invalidArgument(mrn.refusal);
  data.mrn = mrn.value;
}

/** A classified document of a shipment and its customs review ("" | approved | declined). */
type ShipmentDocument = { documentType: string; customsStatus: string };

/** The paperwork customs needs before it can start work on a shipment. */
const COMMERCIAL_PAPERWORK = ["Invoice", "Packing list"];
const WAITING_FOR_PAPERWORK = "Waiting For Commercial Paperwork";
const PAPERWORK_PENDING = "Paperwork Verification Pending";
const PAPERWORK_VERIFIED = "Paperwork Verified";
/** The steps after the paperwork, set by hand. */
const AFTER_VERIFIED = ["Under Customs Clearance", "Customs Cleared/Released"];

/** The documents that stand for their type: one customs declined does not, until it is replaced. */
const receivedDocuments = <T extends { customsStatus: string }>(documents: readonly T[]): T[] => documents.filter((d) => d.customsStatus !== "declined");

/**
 * Where the commercial paperwork stands: waiting until both an invoice and a packing list
 * are uploaded; verified once each has an approved document and none of them is still
 * waiting for review; pending in between. A declined document stays on record without
 * blocking and without counting: with nothing else of its type the shipment waits for a new
 * one. Only uploads count: a paper copy ticked as received by hand still has to be uploaded
 * to be reviewed.
 */
function paperworkStatus(documents: ShipmentDocument[]): string {
  const received = receivedDocuments(documents);
  const ofType = (type: string) => received.filter((d) => d.documentType === type);
  if (!COMMERCIAL_PAPERWORK.every((t) => ofType(t).length > 0)) return WAITING_FOR_PAPERWORK;
  const verified = COMMERCIAL_PAPERWORK.every((t) => {
    const docs = ofType(t);
    return docs.some((d) => d.customsStatus === "approved") && !docs.some((d) => !d.customsStatus);
  });
  return verified ? PAPERWORK_VERIFIED : PAPERWORK_PENDING;
}

const CUSTOMS_PRIORITIES = ["Standard", "Urgent"];
const CUSTOMS_DEADLINE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

/** A "YYYY-MM-DD HH:mm" wall time that is a real date and time. */
function isCustomsDeadline(value: string): boolean {
  const m = CUSTOMS_DEADLINE.exec(value);
  if (!m) return false;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60;
}

/**
 * Checks the customs priority and deadline a write leaves behind (`after` reads the value
 * the shipment will have) and clears the deadline of a Standard shipment.
 */
function normalizeCustomsPriority(data: Record<string, unknown>, after: (key: string) => string): void {
  if (!("customsPriority" in data) && !("customsDeadline" in data)) return;
  const priority = after("customsPriority") || "Standard";
  if (!CUSTOMS_PRIORITIES.includes(priority)) {
    throw APIError.invalidArgument(`customsPriority must be one of: ${CUSTOMS_PRIORITIES.join(", ")}`);
  }
  if (priority === "Standard") {
    data.customsDeadline = "";
    return;
  }
  const deadline = after("customsDeadline") ?? "";
  // Without one the shipment would be Urgent and never among the urgent ones of the next 24 hours.
  if (!deadline) throw APIError.invalidArgument("An Urgent shipment needs its customs deadline");
  if (!isCustomsDeadline(deadline)) {
    throw APIError.invalidArgument('customsDeadline must be a date and time as "YYYY-MM-DD HH:mm"');
  }
}

/**
 * The customs status a shipment shows. It follows the paperwork up to "Paperwork Verified";
 * a later step that was set by hand shows only while the paperwork stays verified.
 */
function customsStatusFor(stored: string, documents: ShipmentDocument[]): string {
  const paperwork = paperworkStatus(documents);
  return paperwork === PAPERWORK_VERIFIED && AFTER_VERIFIED.includes(stored) ? stored : paperwork;
}

// Refuses a quote no shipment may be linked to yet: one that is not Won. Named by the status it
// is shown with, so an expired quote is refused as Expired, not as the Quoted it is stored as.
function assertLinkable(quote: { quoteNumber: string; effectiveStatus: string }): void {
  const refusal = shipmentLinkRefusal(quote.effectiveStatus);
  if (refusal) throw APIError.failedPrecondition(`${quote.quoteNumber} - ${refusal}`);
}

// The company's users, read at most once per request and only when something needs them.
type UsersOnce = () => Promise<CompanyUser[]>;
function usersOnce(): UsersOnce {
  let users: Promise<CompanyUser[]> | undefined;
  return () => (users ??= companyUsers());
}

// A sales quote read for the shipment created from it.
type SourceQuote = Awaited<ReturnType<typeof quotes.salesQuoteGet>>["quote"];

// What a sales quote says about its owner.
// The quote a Sales Number names, as far as a shipment write needs it; `quoteNumber` is its reference
// as it is now (with the letters of its Freight Mode, lib/salesReference).
type QuoteOwner = { ownerUserId?: string | null; ownerName: string; quoteNumber?: string };

/**
 * The users with the superadmin who creates the shipment: working as another company they are no user of
 * it, yet the job they create names them (Handled By), as its Created By does (mock test 0413).
 */
function withSuperadmin(users: UsersOnce, userId: string): UsersOnce {
  let all: Promise<CompanyUser[]> | undefined;
  const read = async () => {
    const own = await users();
    if (own.some((u) => u.id === userId)) return own;
    const email = await userEmailOf(userId);
    return email ? [...own, { id: userId, email, displayName: "", role: "superadmin" }] : own;
  };
  return () => (all ??= read());
}

/**
 * A person a write names is a user of the company, stored by their lower-cased e-mail, or nobody
 * (""); anything else is refused, naming the field. A value the shipment already holds passes as
 * it is, so an old record whose person is no user yet can still be saved. Approved By may also be
 * the stamp a credit approval leaves ("<e-mail> — <when>").
 */
async function checkPeople(data: Record<string, unknown>, users: UsersOnce, existing?: ShipmentRecord): Promise<void> {
  const stored: Record<string, unknown> | undefined = existing;
  const fields: [string, string | null][] = [...Object.entries(PERSON_FIELDS), ["approvedBy", null]];
  for (const [key, label] of fields) {
    const value = data[key];
    if (typeof value !== "string") continue;
    const current = stored ? String(stored[key] ?? "") : null;
    if (current !== null && value.trim() === current.trim()) data[key] = current;
    else if (!value.trim()) data[key] = "";
    else data[key] = label ? requireUserEmail(value, label, await users()) : requireApprovedBy(value, await users());
  }
}

/**
 * The users Handled By and Holiday Cover name, by id (lib/userLinks), set in the same write as the
 * e-mails, after checkPeople: a new e-mail is a user's (checkPeople refused anything else, with the
 * users read), so it takes that user's id - nobody takes none. A value the shipment already holds
 * keeps the id it has; without one, an e-mail gets the id of the user it names when the users can be
 * read (a write that could not read them is not refused for it - the daily backfill fills it). An id
 * sent by a caller is never taken: only this sets them.
 */
async function linkUsers(data: Record<string, unknown>, users: UsersOnce, existing?: ShipmentRecord): Promise<void> {
  for (const column of USER_ID_COLUMNS) delete data[column];
  const stored: Record<string, unknown> | undefined = existing;
  for (const [field, idField] of Object.entries(USER_ID_FIELDS)) {
    const value = data[field];
    if (typeof value !== "string") continue;
    if (!stored || value !== stored[field]) {
      data[idField] = value.trim() ? (linkedUser(value, await users())?.id ?? null) : null;
      continue;
    }
    if (stored[idField] || !mayNameUser(value)) continue;
    try {
      const id = linkedUser(value, await users())?.id;
      if (id) data[idField] = id;
    } catch (err) {
      log.warn(err, "the user of a person field was not linked: the users could not be read", { field });
    }
  }
}

/**
 * The contact person a quote names becomes the Customer's PIC of the shipment made from it - by
 * the contact's id when the quote keeps it - unless the request names another (or nobody).
 */
/** The Service Name of the open Co-Loading service a Sea LCL quote names; "" for none, a closed one, one of another mode by now or one the company does not have. */
async function quoteServiceName(quoteData: unknown, companyId: string): Promise<string> {
  const serviceId = quoteCoLoadingServiceId(quoteData);
  if (!serviceId) return "";
  try {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    return service.closedAt === null && service.mode === "sea_lcl" ? service.serviceName.trim() : "";
  } catch (err) {
    if (err instanceof APIError && err.code === ErrCode.NotFound) return "";
    throw err;
  }
}

function customerPicFromQuote(data: Record<string, unknown>, quoteData: unknown): void {
  const quote = (quoteData && typeof quoteData === "object" ? quoteData : {}) as Record<string, unknown>;
  const quoteName = typeof quote.customerContact === "string" ? quote.customerContact : "";
  const quoteId = typeof quote.customerContactId === "string" ? quote.customerContactId : "";
  if ("customerPicContactId" in data) return;
  const sent = data.customerPic;
  if (sent === undefined) {
    if (quoteName) data.customerPic = quoteName;
  } else if (typeof sent !== "string" || sent.trim().toLowerCase() !== quoteName.trim().toLowerCase()) {
    return;
  }
  if (quoteId) data.customerPicContactId = quoteId;
}

// The statuses of a quote that has not gone out to the customer (a shipment makes it Won). Not
// Expired: that is a quote that was sent, its validity over since - it passed the gate when sent.
const UNSENT_FOR_SHIPMENT: readonly string[] = ["draft", "ready_to_send", "revised"];

class ShipmentService {
  // The customer's stored rollups (totalRevenue/totalProfit/totalShipments/
  // lastActivityDate) live in the customers service, which cannot query this
  // database — so every shipment mutation that touches a linked customer
  // recomputes them here and pushes them over. Failures are logged, not thrown: a
  // stale rollup must not fail the shipment write itself.
  private async recalcCustomerRollups(customerId: string | null | undefined, companyId: string): Promise<void> {
    if (!customerId) return;
    try {
      const rollups = await shipmentRepository.customerRollups(customerId, companyId);
      await customers.customerRollupsUpdate({ id: customerId, ...rollups });
    } catch (err) {
      // The customer may have been deleted since; nothing to sync then.
      log.warn(err, "customer rollups not synced", { customerId });
    }
  }

  // Who did something, as a stamp records it: the user's e-mail - people are recorded by it,
  // never by a display name. Looked up by id, else found in the company's users list. Users live
  // in the auth service, which this database cannot join against; an unresolvable user must not
  // fail the write - the stamp just records the time without who.
  private async actorOf(userId: string): Promise<string> {
    const email = await userEmailOf(userId).catch(() => "");
    if (email) return email;
    try {
      return (await companyUsers()).find((u) => u.id === userId)?.email ?? "";
    } catch (err) {
      log.warn(err, "acting user not resolved", { userId });
      return "";
    }
  }

  // The sales person a shipment takes from its quote: the e-mail of the user who owns the quote.
  // A quote whose owner is no user record (an old one, owned by a typed name) gives the one user
  // that name fits. Empty when the owner is nobody, no user of the company now, or can't be told:
  // a name that is no user is never copied.
  private async quoteOwnerEmail(quote: QuoteOwner, users: UsersOnce): Promise<string> {
    if (quote.ownerUserId) return userEmailOf(quote.ownerUserId).catch(() => "");
    if (!quote.ownerName.trim()) return "";
    try {
      return matchUser(quote.ownerName, await users())?.email ?? "";
    } catch (err) {
      log.warn(err, "quote owner not matched to a user");
      return "";
    }
  }

  // The quote a Sales Number names, checked before a shipment is linked to it: its owner, null
  // when the number names no quote - free-text sales numbers are allowed. A quote that is not
  // Won is refused. A quote reference that could not be checked refuses the
  // write as well: it would link the quote unchecked.
  private async linkableQuoteOwner(quoteNumber: string, allowUnfinished = false): Promise<QuoteOwner | null> {
    let quote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      if (isSalesReference(quoteNumber) && !allowUnfinished) throw err;
      log.warn(err, "quote sales owner not resolved", { quoteNumber });
      return null;
    }
    if (!allowUnfinished) assertLinkable(quote);
    return quote;
  }

  // Persist the detail rows of a shipment just created, in its write turn (see writeDetailRows).
  // The cancel reason of a job created cancelled, as a line in its history (cancelLineOfNew).
  private async recordCancelLine(companyId: string, shipmentId: string, line: { userId: string; reason: string }, tx?: Tx): Promise<void> {
    await shipmentAuditRepository.create({ companyId, shipmentId, userId: line.userId, field: "cancelReason", oldValue: null, newValue: line.reason }, tx);
  }

  private async syncDetailRows(shipmentId: string, companyId: string, rows: DetailRows): Promise<void> {
    if (!hasDetailRows(rows)) return;
    await shipmentRepository.writeTurn(shipmentId, companyId, (tx) => this.writeDetailRows(tx, shipmentId, companyId, rows));
  }

  // Write the shipment's detail rows in `tx`, a transaction that holds the shipment's write
  // turn (shipmentRepository.writeTurn): a failed write leaves them as they were, and two
  // writes never interleave. Containers first — cargo lines are validated against the
  // resulting container ids. `keepCargoOfRemoved`, `cargoOfRemovedTo`: see ReleaseExtras keepCargoOfRemovedContainers.
  private async writeDetailRows(tx: Tx, shipmentId: string, companyId: string, rows: DetailRows, keepCargoOfRemoved = false, cargoOfRemovedTo?: string): Promise<void> {
    const { containers, cargoItems, cargoDimensions, commercialInvoices } = rows;
    let removedOnly: string | undefined;
    let renamed = new Map<string, string>();
    if (containers !== undefined) {
      // With one container all cargo belongs to it, so it is the shipment's cargo: removing
      // or replacing that only container keeps the lines (they move to the new container, or
      // become shipment-level with none left). With two or more, a removed container's own
      // cargo goes with it (ON DELETE CASCADE) - unless the write keeps it: then the cargo of
      // every row the sync removes becomes shipment-level first (Review R1-M3). Whether the sync
      // removes a row is decided by the same matching the sync itself does.
      const stored = await containerRepository.listByShipmentId(shipmentId, companyId, tx);
      const before = stored.map((c) => c.id);
      const claimed = new Set(matchContainerRows(before, containers).flatMap((m) => (m.id ? [m.id] : [])));
      const only = before.length === 1 ? before[0] : undefined;
      if (only && !claimed.has(only)) removedOnly = only;
      const removed = removedOnly || keepCargoOfRemoved ? before.filter((id) => !claimed.has(id)) : [];
      const [items, dimensions] = removed.length
        ? [await cargoItemRepository.detachFromContainers(shipmentId, companyId, removed, tx), await cargoDimensionRepository.detachFromContainers(shipmentId, companyId, removed, tx)]
        : [[], []];
      renamed = await containerRepository.syncForShipment(shipmentId, companyId, containers, tx);
      if (cargoOfRemovedTo && removed.length) {
        const into = renamed.get(cargoOfRemovedTo) ?? cargoOfRemovedTo;
        await cargoItemRepository.attachToContainer(shipmentId, companyId, items, into, tx);
        await cargoDimensionRepository.attachToContainer(shipmentId, companyId, dimensions, into, tx);
      }
      const renumbered = renumberedContainers(stored, containers);
      if (renumbered.size > 0) await shipmentTrackingEventRepository.renumberContainers(shipmentId, companyId, renumbered, tx);
    }
    if (containers !== undefined || cargoItems !== undefined || cargoDimensions !== undefined) {
      const containerIds = new Set((await containerRepository.listByShipmentId(shipmentId, companyId, tx)).map((c) => c.id));
      const linked = <T extends { containerId?: string | null }>(lines: T[]) => sanitizeContainerLinks(followRenamed(lines, renamed), containerIds, removedOnly);
      if (cargoItems !== undefined) {
        await cargoItemRepository.replaceForShipment(shipmentId, companyId, linked(cargoItems), tx);
      }
      if (cargoDimensions !== undefined) {
        await cargoDimensionRepository.replaceForShipment(shipmentId, companyId, linked(cargoDimensions), tx);
      }
      // Lines that stayed without a container (e.g. the first container was just added)
      // move to it when it is the only one.
      if (containerIds.size === 1) {
        const [only] = containerIds;
        await cargoItemRepository.assignLooseToContainer(shipmentId, companyId, only!, tx);
        await cargoDimensionRepository.assignLooseToContainer(shipmentId, companyId, only!, tx);
      }
    }
    if (commercialInvoices !== undefined) {
      await commercialInvoiceRepository.replaceForShipment(shipmentId, companyId, commercialInvoices, tx);
    }
  }

  // The shipment's detail rows as its API shows them, read in `tx`: what the audit log compares.
  private async detailRowLists(tx: Tx, shipmentId: string, companyId: string): Promise<DetailRowLists> {
    return {
      containers: (await containerRepository.listByShipmentId(shipmentId, companyId, tx)).map(toContainerLine),
      cargoItems: (await cargoItemRepository.listByShipmentId(shipmentId, companyId, tx)).map(toCargoItemLine),
      cargoDimensions: (await cargoDimensionRepository.listByShipmentId(shipmentId, companyId, tx)).map(toCargoDimensionLine),
      commercialInvoices: (await commercialInvoiceRepository.listByShipmentId(shipmentId, companyId, tx)).map(toCommercialInvoiceLine),
    };
  }

  async list(
    companyId: string,
    filters: ShipmentListFilters,
    /** The instant tile=attention is judged on, for a caller that names it (tests); now, without it. */
    now?: Date,
  ): Promise<{ pagination: { total: number; offset: number; limit: number }; data: ShipmentItem[]; lateChargesNotRead?: boolean; customsInvoicesNotRead?: boolean }> {
    // The Overview tile "Needs Attention" opens the jobs of the URGENT card: the rule names them
    // once for this page of the list (lib/needsAttention), and the query filters by their ids.
    const attentionIds = filters.tile === ATTENTION_TILE ? await needsAttentionService.urgentIds(companyId, now) : undefined;
    // Invoicing → To bill (and All) also list every job with an open invoice and a charge on no invoice, whatever its
    // status (User Council B4, owner's answer Q9): invoicing names them, the query takes them in by their ids.
    const withLateCharges = !!filters.invoicing && INVOICING_FILTERS_WITH_LATE_CHARGES.includes(filters.invoicing);
    const named = withLateCharges ? await lateChargeShipmentIds(companyId) : undefined;
    // Invoicing did not answer: the list goes on without those jobs, and says so (mock council S5-2: they dropped
    // from To bill with only a log line), so the queue can warn above itself.
    const lateChargesNotRead = withLateCharges && named === undefined;
    // A search in Handled By or Holiday Cover finds the name the grid shows too, not only the stored e-mail (mock council S7-5).
    // A job is found by its customs invoice's number too, whichever columns are searched: no column shows it (CU30 #113).
    const [searchPeopleNames, foundIds] = await Promise.all([
      searchPeopleNamesFor(filters),
      customsInvoiceJobIds(companyId, filters.search),
    ]);
    const likelyFor = filters.likelyFirst && filters.notOnMasterJob ? await linkTargetOf(filters.notOnMasterJob, companyId) : undefined;
    const result = await shipmentRepository.listFiltered(companyId, { ...filters, likelyFor, attentionIds, lateChargeIds: named?.lateChargeIds, creditedJobIds: named?.creditedJobIds, searchPeopleNames, foundIds });

    // The MCZ numbers of the page's master jobs, read in one query.
    const masterJobIds = [...new Set(result.data.flatMap((s) => (s.masterJobId ? [s.masterJobId] : [])))];
    const mczMap = await masterJobRepository.mczNumbersByIds(masterJobIds, companyId);
    const releases = masterJobIds.length > 0 ? await masterJobRepository.carrierReleases(masterJobIds, companyId) : new Map<string, CarrierRelease>();

    // Enrich with detail rows (one query per table for the whole page, grouped by shipment)
    const shipmentIds = result.data.map((s) => s.id);
    const groupByShipment = <R extends { shipmentId: string }, L>(rows: R[], toLine: (r: R) => L) => {
      const map = new Map<string, L[]>();
      for (const row of rows) {
        const list = map.get(row.shipmentId) ?? [];
        list.push(toLine(row));
        map.set(row.shipmentId, list);
      }
      return map;
    };
    const containersByShipment = groupByShipment(await containerRepository.listByShipmentIds(shipmentIds, companyId), toContainerLine);
    const itemsByShipment = groupByShipment(await cargoItemRepository.listByShipmentIds(shipmentIds, companyId), toCargoItemLine);
    const dimensionsByShipment = groupByShipment(await cargoDimensionRepository.listByShipmentIds(shipmentIds, companyId), toCargoDimensionLine);
    const invoicesByShipment = groupByShipment(await commercialInvoiceRepository.listByShipmentIds(shipmentIds, companyId), toCommercialInvoiceLine);
    const platesByShipment = await pickupPlates(shipmentIds, companyId);

    // Document types per shipment — the Customs screen shows a tick when the
    // required document is present.
    const docRows = await shipmentAttachmentRepository.documentTypesByShipmentIds(shipmentIds, companyId);
    const docsByShipment = new Map<string, ShipmentDocument[]>();
    for (const r of docRows) {
      if (!r.documentType) continue;
      const list = docsByShipment.get(r.shipmentId) ?? [];
      list.push(r);
      docsByShipment.set(r.shipmentId, list);
    }

    const booked = await bookedOnMasterJob(result.data, companyId);
    const latestEvents = await shipmentTrackingEventRepository.latestPerShipment(shipmentIds, companyId);

    // The Co-Loading sailing each job of the page is on, read in one query (Council Outlay 14, A1).
    const sailingByShipment = await coLoadingSailingService.sailingsOfShipments(shipmentIds, companyId);
    // The shipments on no sailing are what Link shipments offers: their parties' sanctions screening comes with them
    // (Test Council S2-Q2), so the picker asks nothing more per search. No other list carries it.
    const screening = filters.sailing === "none" && shipmentIds.length > 0 ? await coLoadingSailingService.partiesScreeningOf(shipmentIds, companyId) : null;

    const enriched = result.data.map((s) => ({
      ...toShipmentItem({
        ...enrich(
          s,
          containersByShipment.get(s.id) ?? [],
          itemsByShipment.get(s.id) ?? [],
          dimensionsByShipment.get(s.id) ?? [],
          invoicesByShipment.get(s.id) ?? [],
        ),
        masterJobMczNumber: s.masterJobId ? mczMap.get(s.masterJobId) || null : null,
        masterJobRelease: s.masterJobId ? (releases.get(s.masterJobId) ?? null) : null,
        licensePlate: platesByShipment.get(s.id) ?? "",
        documentTypes: typesWith(booked.has(s.id), receivedDocuments(docsByShipment.get(s.id) ?? [])),
        customsStatus: customsStatusFor(s.customsStatus, docsByShipment.get(s.id) ?? []),
        lastEvent: lastEventOf(s, latestEvents.get(s.id) ?? null),
      }),
      sailing: sailingByShipment.get(s.id) ?? null,
      ...(screening ? { screening: screening.byShipment.get(s.id) ?? { read: screening.read, parties: [], unscreened: 0, hits: 0 } } : {}),
    }));

    return {
      pagination: { total: result.total, offset: filters.offset, limit: filters.limit },
      data: enriched,
      ...(lateChargesNotRead ? { lateChargesNotRead: true } : {}),
      ...(foundIds ? {} : { customsInvoicesNotRead: true }),
    };
  }

  /** The main search (the top bar): the newest live shipments the Shipments search finds, and how many in all. */
  async searchMain(companyId: string, search: string, limit: number): Promise<SearchShipmentsResponse> {
    const foundIds = await customsInvoiceJobIds(companyId, search);
    const { rows, total } = await shipmentRepository.searchMain(companyId, search, limit, foundIds);
    return {
      items: rows.map((r) => ({
        id: r.id,
        jobNumber: r.jobNumber,
        customer: r.customer ?? "",
        customerId: r.customerId ?? null,
        // An old carrier code's place text, as a sea job shows it (mock test S21-041; lib/jobPorts); stored as it is.
        pol: jobPortText(r.pol, r),
        pod: jobPortText(r.pod, r),
        status: r.status ?? "",
        tradeDirection: r.tradeDirection ?? "",
        freightMode: r.freightMode ?? "",
        etd: r.etd ?? null,
        eta: r.eta ?? null,
      })),
      total,
      ...(foundIds ? {} : { customsInvoicesNotRead: true }),
    };
  }

  /**
   * The main search in containers: those of the company's live jobs whose number holds what was
   * typed (lib/mainSearch, mainSearchNumber), with the job and its master job; nothing for text
   * that can't be part of a container number.
   */
  async searchContainers(companyId: string, q: string, limit: number): Promise<SearchContainersResponse> {
    const text = mainSearchNumber(q);
    if (!text) return { items: [], total: 0 };
    const { rows, total } = await containerRepository.searchMain(companyId, text, limit);
    return {
      items: rows.map((r) => ({
        id: r.id,
        containerNumber: r.containerNumber,
        type: r.type,
        shipmentId: r.shipmentId,
        jobNumber: r.jobNumber,
        masterJobId: r.masterJobId ?? null,
        mczNumber: r.mczNumber ?? null,
      })),
      total,
    };
  }

  // The Overview tiles' counts. "Needs Attention" is the number of jobs on the URGENT card, from
  // the same rule as the card and as the list the tile opens (lib/needsAttention): one more read
  // of that rule beside the counting query, both at once.
  // `now` is for a caller that names its instant (tests); without it the rule's answer is shared
  // with whoever asked for the company's cards a moment ago (needsAttention.service).
  async tileCounts(companyId: string, now?: Date): Promise<ShipmentTileCounts> {
    const [counts, attention] = await Promise.all([shipmentRepository.tileCounts(companyId), needsAttentionService.urgentIds(companyId, now)]);
    return { ...counts, attention: attention.length };
  }

  // Active shipments with something due, split by how soon, in working days as on Shipments →
  // Managers: URGENT (`within24h`) is today or the next working day, plus every cut-off missed or
  // overdue; ATTENTION (`within48h`) the two working days after. A shipment with dates in both
  // windows is listed in both, each time with just that window's dates.
  async needsAttention(companyId: string, now?: Date): Promise<ShipmentsNeedingAttention> {
    return needsAttentionService.lists(companyId, now);
  }

  /** Whether this is a live shipment of the company. What is not an id is none, and is kept from SQL. */
  async isLive(id: string, companyId: string): Promise<boolean> {
    return isUuid(id) && !!(await shipmentRepository.getByIdForCompany(id, companyId));
  }

  /** Refuses work on a shipment that isn't a live shipment of the company (child rows hang off it). */
  async requireLive(id: string, companyId: string): Promise<void> {
    if (!(await this.isLive(id, companyId))) throw APIError.notFound("Shipment not found");
  }

  // What a change of the shipment is worth on the Tracking tab, in its write turn, whoever wrote it:
  // an actual date set, corrected or cleared sets aside the facts of the old day and confirms what
  // a source proposed of the new one; the fact as an event (once: one standing for that day is it);
  // the exceptions it closes; the ticks it makes true or untrue. An MRN corrected on the day it was issued, or cleared
  // and typed anew, is a fact of its own: the event of the first one names a number that no longer holds.
  // The turn's lock on the shipment keeps two writes of it from both finding no event and both adding one.
  private async writeTrackingFacts(tx: Tx, existing: ShipmentRecord, changes: Partial<NewShipmentRecord>, userId: string, byPerson: boolean, origin?: TrackingSource): Promise<void> {
    const { companyId, id: shipmentId } = existing;
    const after: Record<string, unknown> = { ...existing, ...changes };
    for (const { field, value } of heldFieldChanges(existing, changes)) {
      await shipmentTrackingEventRepository.supersede(shipmentId, companyId, field, value, userId, tx);
      if (value) await shipmentTrackingEventRepository.settle(shipmentId, companyId, field, value, userId, tx);
      // Taken back: the exceptions it closed are open again, but for those another date of the shipment still closes. So
      // are those a date taken back earlier had closed, held closed until now by this one (an ATD cleared before the ATA).
      else await shipmentRepository.reopenExceptionsClosedBy(tx, shipmentId, companyId, Object.keys(CLOSING_DATES).filter((f) => !after[f]), exceptionsLeftOpen(field, after));
    }
    for (const fact of eventsFromChanges(existing, changes, { byPerson, origin, today: businessDay(new Date()) })) {
      const same = await shipmentTrackingEventRepository.findSameDay(shipmentId, companyId, fact.kind, fact.occurredOn, tx);
      const anotherMrn = fact.kind === "mrn_issued" && same?.note !== fact.note;
      // So is a second release on the day of the first (taken back in between): it has its own person and time.
      // Of two saves of one release at the same moment the later finds the shipment released already.
      const releasedAgain = fact.kind === "customs_released" && !!same && (await shipmentRepository.getInTurn(tx, shipmentId, companyId))?.customsStatus !== CUSTOMS_CLEARED;
      if (!same || anotherMrn || releasedAgain) {
        await shipmentTrackingEventRepository.add({ ...fact, companyId, shipmentId, recordedById: userId }, tx);
      }
      const closes = EXCEPTIONS_CLOSED_BY[fact.kind];
      if (closes) await shipmentTrackingEventRepository.resolveOpen(shipmentId, companyId, closes, userId, tx);
    }
    for (const taskKey of ticksFromChanges(existing, changes, changes.tradeDirection ?? existing.tradeDirection)) {
      await shipmentTaskRepository.upsert(shipmentId, companyId, taskKey, true, userId, tx);
    }
    for (const taskKey of unticksFromChanges(existing, changes)) await shipmentTaskRepository.reopen(shipmentId, companyId, taskKey, tx);
  }

  /** The customs status the shipment shows, which follows its paperwork. */
  async customsStatusOf(shipment: { id: string; customsStatus: string }, companyId: string): Promise<string> {
    return (await this.customsStatusesOf([shipment], companyId)).get(shipment.id)!;
  }

  /** The customs status each of these shipments shows, by id: their paperwork read in one query. */
  async customsStatusesOf(shipments: readonly { id: string; customsStatus: string }[], companyId: string): Promise<Map<string, string>> {
    const documents = await shipmentAttachmentRepository.documentTypesByShipmentIds(shipments.map((s) => s.id), companyId);
    return new Map(shipments.map((s) => [s.id, customsStatusFor(s.customsStatus, documents.filter((d) => d.shipmentId === s.id && d.documentType))]));
  }

  /** A live shipment of the company; not found otherwise. */
  async get(id: string, companyId: string): Promise<ShipmentItem> {
    const shipment = await this.getById(id, companyId);
    if (!shipment) throw APIError.notFound("Shipment not found");
    return shipment;
  }

  /**
   * A live shipment of the company, as its page shows it; null when there is none. `fillBookedDimensions`
   * false: the Booked Dimensions of a shipment that has none stored yet are not read from its quote (shown as
   * none) - the customer's tracking page, read with no login of the company's, asks the quotes service nothing
   * (review of system-23).
   */
  async getById(id: string, companyId: string, { fillBookedDimensions = true }: { fillBookedDimensions?: boolean } = {}): Promise<ShipmentItem | null> {
    const shipment = await shipmentRepository.getByIdForCompany(id, companyId);
    if (!shipment) return null;
    if (shipment.bookedDimensions === null && fillBookedDimensions) await this.fillBookedDimensions(shipment, companyId);
    let masterJobMczNumber: string | null = null;
    let masterJobRelease: CarrierRelease | null = null;
    if (shipment.masterJobId) {
      const mj = await masterJobRepository.getByIdForCompany(shipment.masterJobId, companyId);
      if (mj) {
        masterJobMczNumber = mj.mczNumber;
        masterJobRelease = {
          originalsReceivedDate: mj.originalsReceivedDate ?? null,
          telexReleaseReceivedDate: mj.telexReleaseReceivedDate ?? null,
          deliveryOrderDate: mj.deliveryOrderDate ?? null,
        };
      }
    }
    const containers = (await containerRepository.listByShipmentId(id, companyId)).map(toContainerLine);
    const cargoItems = (await cargoItemRepository.listByShipmentId(id, companyId)).map(toCargoItemLine);
    const cargoDimensions = (await cargoDimensionRepository.listByShipmentId(id, companyId)).map(toCargoDimensionLine);
    const commercialInvoices = (await commercialInvoiceRepository.listByShipmentId(id, companyId)).map(toCommercialInvoiceLine);
    const documents = await this.documentsOf(id, companyId);
    const plates = await pickupPlates([id], companyId);
    return toShipmentItem({
      ...enrich(shipment, containers, cargoItems, cargoDimensions, commercialInvoices),
      masterJobMczNumber,
      masterJobRelease,
      licensePlate: plates.get(id) ?? "",
      documentTypes: typesWith((await bookedOnMasterJob([shipment], companyId)).has(id), receivedDocuments(documents)),
      customsStatus: customsStatusFor(shipment.customsStatus, documents),
      lastEvent: lastEventOf(shipment, (await shipmentTrackingEventRepository.latestPerShipment([id], companyId)).get(id) ?? null),
    });
  }

  /**
   * Booked Dimensions of a shipment made from a quote before there were any (stored null): its quote's
   * package lines, read from the quote once and kept - none when the quote is gone. The quote is read for
   * the shipment's own company (asCompany), whatever login came with the request (review of system-23):
   * with the caller's, a user of another company - opening this company's tracking link with their own
   * login, or any call for another company - had their own quote of that reference booked into it for
   * good, or none. A quote that can't be read now (the quotes service down) leaves it null, to be tried on
   * a later read.
   */
  private async fillBookedDimensions(shipment: ShipmentRecord, companyId: string): Promise<void> {
    let lines: CargoDimensionLine[] = [];
    const reference = shipment.salesNumber.trim();
    if (shipment.createdFromQuote && reference) {
      try {
        const { quote } = await quotes._internalSalesQuoteData({ quoteNumber: reference }, asCompany(companyId));
        if (quote) lines = bookedDimensionsFromQuote(quote.data);
      } catch (err) {
        log.warn(err, "the booked dimensions of a shipment could not be read from its quote", { companyId, shipmentId: shipment.id, reference });
        return;
      }
    }
    await shipmentRepository.setBookedDimensionsOnce(shipment.id, companyId, lines);
    shipment.bookedDimensions = lines;
  }

  /**
   * Customer links (customer, shipper, consignee, principal party) point at customers of the
   * caller's company: an unknown id is refused and a blank one unlinks (the name stays as free
   * text). A linked party stores the customer's current name, whatever text came with the id, so
   * name and id never disagree; later renames reach it through the customer-changed event.
   * `byPerson`: a person picks the shipment's Customer, and gets only a company with the Customer
   * role (customerRoleRefusal); the link the shipment has already is kept.
   */
  private async resolveCustomerLinks(data: Partial<NewShipmentRecord>, byPerson: boolean, existing?: ShipmentRecord): Promise<LinkedCustomers> {
    const links = [
      ["customerId", "customer", "customer"],
      ["shipperId", "shipper", "shipper"],
      ["consigneeId", "consignee", "consignee"],
      ["agentId", "agent", "agent"],
      ["principalPartyId", "principalParty", "principal party"],
    ] as const;
    const linked: LinkedCustomers = {};
    await Promise.all(
      links.map(async ([key, nameKey, label]) => {
        if (!(key in data)) return;
        const id = data[key];
        if (!id) {
          data[key] = null;
          return;
        }
        try {
          const { customer } = await customers.customerGet({ id });
          const refused = key === "customerId" && byPerson && id !== existing?.customerId ? customerRoleRefusal(customer) : null;
          if (refused) throw APIError.invalidArgument(refused);
          linked[key] = customer;
          data[nameKey] = customer.companyName;
        } catch (err) {
          if (err instanceof APIError && err.code === ErrCode.NotFound) {
            throw APIError.invalidArgument(`Unknown ${label}`);
          }
          throw err;
        }
      }),
    );
    return linked;
  }

  /**
   * A shipper or consignee newly picked from the Customer Database fills its stop - the
   * shipper's pick-up, the consignee's delivery - from that customer's Pickup / Delivery
   * address, else its registered one, and its Contact (Customer Service, else Logistics
   * Manager, else anyone) by name and id. A write that sends the stop or the contact itself keeps
   * that part, as does a customer with no address or no contact.
   */
  private async fillPartyStops(data: Partial<NewShipmentRecord>, linked: LinkedCustomers, contactsOf: ContactsOnce, existing?: ShipmentRecord): Promise<void> {
    const parties = [
      ["shipper", "shipperId", "shipperContact", "shipperContactId"],
      ["consignee", "consigneeId", "consigneeContact", "consigneeContactId"],
    ] as const satisfies readonly (readonly [Party, keyof ShipmentRecord, keyof ShipmentRecord, keyof ShipmentRecord])[];
    const written: Record<string, unknown> = data;
    const sent = (key: string) => !!String(written[key] ?? "").trim();
    // The Delivery Phone and Delivery Notes belonged to the consignee picked before, whatever comes
    // next: a consignee with no address, one typed as free text (unlinked), or none (mock council
    // S3-6). Left, the Trucking order would pair them with the new consignee's Contact. A write that
    // sends them itself keeps them. They go with the consignee, not its record (isConsigneeChange,
    // Shipments review): "Alfa s.r.o." linked to its own record keeps its phone from the Import
    // Instructions. Nor are they part of the stop the new consignee's address fills below, so one sent
    // with the new consignee does not keep its address from being filled.
    if (existing && isConsigneeChange(data, existing)) {
      if (!("deliveryPhone" in data) && existing.deliveryPhone) written.deliveryPhone = "";
      if (!("deliveryNotes" in data) && existing.deliveryNotes) written.deliveryNotes = "";
    }
    await Promise.all(
      parties.map(async ([party, idKey, contactKey, contactIdKey]) => {
        const id = data[idKey];
        const customer = linked[idKey];
        if (!id || !customer || id === existing?.[idKey]) return;
        const keys = stopKeys(party);
        const fillStop = !Object.values(keys).some(sent);
        const fillContact = !sent(contactKey) && !sent(contactIdKey);
        if (!fillStop && !fillContact) return;
        const [{ data: addresses }, contacts] = await Promise.all([
          fillStop ? customers.addressList({ customerId: id }) : { data: [] },
          fillContact ? contactsOf(id) : [],
        ]);
        const stop = fillStop ? partyStop(party, customer, addresses) : null;
        if (stop) for (const field of Object.keys(keys) as (keyof typeof keys)[]) written[keys[field]] = stop[field];
        const contact = partyContact(contacts);
        if (contact) {
          written[contactKey] = contact.name.trim();
          written[contactIdKey] = contact.id;
        }
      }),
    );
    await this.fillAgentContact(written, linked, contactsOf, existing);
  }

  /**
   * An Agent newly picked from the Customer Database brings its main contact as the Agent's
   * Contact (Martin, 2026-11-10). With no main contact, the previous agent's contact is taken away:
   * it belongs to another company. A write that sends the Agent's Contact itself keeps it.
   */
  private async fillAgentContact(written: Record<string, unknown>, linked: LinkedCustomers, contactsOf: ContactsOnce, existing?: ShipmentRecord): Promise<void> {
    const id = written.agentId as string | null | undefined;
    if (!id || !linked.agentId || id === existing?.agentId) return;
    if (String(written.agentPic ?? "").trim() || String(written.agentPicContactId ?? "").trim()) return;
    const main = (await contactsOf(id)).find((c) => c.isMain);
    written.agentPic = main ? main.name.trim() : "";
    written.agentPicContactId = main ? main.id : null;
  }

  // Tells the services that copied the shipment's Customer / Customer's PIC (the warehouse gate
  // record, …) that either changed. The shipment is saved by then, so a failure is logged and the
  // copy stays as it was until the next change.
  private async tellParties(companyId: string, shipment: ShipmentRecord): Promise<void> {
    try {
      await shipmentPartiesChanged.publish({ companyId, shipmentId: shipment.id, customer: shipment.customer, customerPic: shipment.customerPic });
    } catch (err) {
      log.warn(err, "shipment parties change not published", { companyId, shipmentId: shipment.id });
    }
  }

  /** The classified documents uploaded to one shipment, with their customs review. */
  private async documentsOf(id: string, companyId: string): Promise<ShipmentDocument[]> {
    const rows = await shipmentAttachmentRepository.documentTypesByShipmentIds([id], companyId);
    return rows.filter((r) => r.documentType);
  }

  // Tells the quote a Sales Number names which shipments carry that number now. Called after a
  // shipment write that changed it; such a write must not fail because the quote could not be
  // told, so a failure is logged and the company marked - the next reconcile repairs the link.
  private async tellQuote(companyId: string, salesNumber: string): Promise<void> {
    try {
      await quoteLinksService.syncReference(companyId, salesNumber);
    } catch (err) {
      log.warn(err, "the quote of a shipment could not be told about it", { companyId, salesNumber });
      quoteLinksService.markDirty(companyId);
    }
  }

  /**
   * The quote a shipment is created from, read once: refused when none may be created from it, or when
   * it is no longer the version the request's values were read from (`expectedDataVersion`) - its cost
   * lines are copied as stored, and would not fit the containers and totals of an older version.
   */
  private async quoteForShipment(quoteNumber: string, expectedDataVersion?: number): Promise<SourceQuote> {
    let quote: SourceQuote;
    try {
      ({ quote } = await quotes.salesQuoteGet({ quoteNumber }));
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) throw APIError.invalidArgument(`quote ${quoteNumber} not found`);
      throw err;
    }
    // An open or expired quote is made Won by the shipment created from it (below); a Lost or
    // Replaced one would stay as it is, so none is made from it.
    const refusal = shipmentFromQuoteRefusal(quote.effectiveStatus);
    if (refusal) throw APIError.failedPrecondition(`${quote.quoteNumber} - ${refusal}`);
    // A quote that never went out becomes Won by this shipment without passing the send gate: it
    // has to pass it here - a margin below its floor approved, heavy pieces approved (Council Outlay 6 D11).
    // The gate's sentence speaks of sending; here it is the shipment that waits.
    if (UNSENT_FOR_SHIPMENT.includes(quote.effectiveStatus) && quote.sendBlocked) {
      throw APIError.failedPrecondition(`${quote.quoteNumber} - ${shipmentFromQuoteBlocked(quote.sendBlocked)}`);
    }
    // The revision of a Won quote stays Won while its prices are changed, so no send gate saw them:
    // below its floor it waits for the approval its e-mail and its costs wait for (invoicing copyFromQuote).
    const wonRevision = typeof quote.data === "object" && quote.data !== null && "wonRevisionOf" in quote.data;
    if (wonRevision && quote.roadMargin?.needsApproval) {
      throw APIError.failedPrecondition(`${quote.quoteNumber} - ${shipmentFromQuoteBlocked(quote.sendBlocked ?? "its margin is below the floor and not approved")}`);
    }
    if (expectedDataVersion !== undefined && expectedDataVersion !== quote.dataVersion) {
      throw APIError.aborted(`${quote.quoteNumber} was changed since you picked it`);
    }
    return quote;
  }

  // A shipment made from a sales quote: it carries the quote as its Sales Number, the quote
  // becomes Won and its cost lines arrive in Costs Breakdown. Three databases, no transaction
  // across them - so the order is shipment, then quote, then costs, and once the shipment
  // exists nothing fails the request any more: each further step is tried on its own and the
  // answer says which one did not work, so it can be done again by itself.
  private async createFromQuote(
    companyId: string,
    quote: SourceQuote,
    allowSecond: boolean,
    shipmentData: NewShipmentData,
    rows: DetailRows,
    users: UsersOnce,
    contactsOf: ContactsOnce,
    creator: { userID: string; companyID: string; role: string },
    cancelLine: { userId: string; reason: string } | null = null,
  ): Promise<CreatedShipment> {
    customerPicFromQuote(shipmentData, quote.data);
    await linkContact(shipmentData, undefined, CUSTOMER_PIC, contactsOf, "lenient");
    const reference = quote.quoteNumber;
    // Whoever owns the quote sold the shipment - unless the request names somebody itself.
    if (!(shipmentData.salesPerson ?? "").trim()) {
      const owner = await this.quoteOwnerEmail(quote, users);
      if (owner) shipmentData.salesPerson = owner;
    }

    // A Sea LCL quote that names a Co-Loading service books the shipment onto that service's waiting list from the start
    // (Owl Council 2, L2): its Service Name is set here, not left to a screen that may not have read the services yet. A
    // Service Name the request gives stays; a closed service, or one the company does not have, gives none.
    if (!String(shipmentData.serviceName ?? "").trim()) {
      const serviceName = await quoteServiceName(quote.data, companyId);
      if (serviceName) shipmentData.serviceName = serviceName;
    }

    // The quote's package lines, booked with the shipment as the quote has them: never edited after.
    shipmentData.bookedDimensions = bookedDimensionsFromQuote(quote.data);
    const made = await shipmentRepository.createFromQuote(companyId, reference, shipmentData, allowSecond);
    if ("existing" in made) {
      const { id, jobNumber } = made.existing;
      throw APIError.alreadyExists(`shipment ${jobNumber} was already created from quote ${reference}`).withDetails({ shipmentId: id, jobNumber });
    }
    const shipment = made.created;
    // The shipment exists by now: like its cargo lines, a history line that can't be written is logged, not thrown.
    if (cancelLine) {
      try {
        await this.recordCancelLine(companyId, shipment.id, cancelLine);
      } catch (err) {
        log.warn(err, "the cancel reason of a shipment created from a quote was not written to its history", { companyId, shipmentId: shipment.id });
      }
    }

    let detailRowsError: string | undefined;
    try {
      await this.syncDetailRows(shipment.id, companyId, rows);
    } catch (err) {
      log.warn(err, "the cargo lines of a shipment created from a quote were not saved", { companyId, shipmentId: shipment.id });
      detailRowsError = reasonOf(err);
    }
    await this.recalcCustomerRollups(shipment.customerId, companyId);

    let quoteLink: QuoteLinkOutcome;
    try {
      const synced = await quoteLinksService.syncReference(companyId, reference, { wonByShipmentId: shipment.id });
      quoteLink = synced?.found
        ? { linked: synced.shipmentId !== null, becameWon: synced.becameWon, quoteStatus: synced.status, note: synced.note ?? undefined }
        : { linked: false, becameWon: false, quoteStatus: null, error: `quote ${reference} could not be linked` };
    } catch (err) {
      log.warn(err, "the quote a shipment was created from could not be told about it", { companyId, shipmentId: shipment.id, reference });
      quoteLinksService.markDirty(companyId);
      quoteLink = { linked: false, becameWon: false, quoteStatus: null, error: reasonOf(err) };
    }

    let costImport: CostImportOutcome;
    try {
      costImport = await invoicing.invoicingImportQuote({ shipmentId: shipment.id, quoteNumber: reference, target: "both" });
    } catch (err) {
      log.warn(err, "the costs of a quote were not copied to the shipment created from it", { companyId, shipmentId: shipment.id, reference });
      costImport = { buying: 0, selling: 0, error: reasonOf(err) };
    }

    // Last, with its cargo saved: a quote that named its Co-Loading sailing has it put on it, or kept waiting with why.
    const quotedSailing = (await coLoadingQuotedService.put(shipment, quote, creator)) ?? undefined;

    return { shipment: (await this.getById(shipment.id, companyId))!, quoteLink, costImport, detailRowsError, quotedSailing };
  }

  /**
   * `creatorUserId` is the signed-in user creating the shipment: Created By is then stamped
   * here from that user. Without it (a caller inside the backend, e.g. Trucking's road jobs)
   * the caller's own createdBy is kept. `allowUnfinishedQuote`: the Sales Number may name a quote
   * that is not Won - Trucking's road jobs, made for an order as it comes.
   */
  async create(
    companyId: string,
    data: ShipmentCreateData,
    creatorUserId?: string,
    { allowUnfinishedQuote = false, creatorRole, within }: { allowUnfinishedQuote?: boolean; creatorRole?: string; within?: CreateWithin } = {},
  ): Promise<CreatedShipment> {
    const { containers, cargoItems, cargoDimensions: sentDimensions, commercialInvoices, fromQuoteNumber, expectedQuoteDataVersion, allowSecondShipment, fromHouseBol, fromReading = false, masterJobId, ...sent } = data;
    const rest = tidyText(sent, {}, fromReading);
    const houseBol = (fromHouseBol ?? "").trim();
    if (houseBol && fromQuoteNumber?.trim()) throw APIError.invalidArgument("A shipment is created from a quote or from a House B/L, not from both");
    if (masterJobId && fromQuoteNumber?.trim()) throw APIError.invalidArgument("A shipment created from a quote is put on a master job afterwards");
    if (houseBol && !billOfLadingKey(houseBol)) throw APIError.invalidArgument("The House B/L number has no letters or digits");
    // The reading's House B/L is the shipment's House BoL Number from the start: the check below finds it.
    if (houseBol) rest.houseBolNumber = houseBol;
    const badOffice = customsOfficeRefusal(rest.customsOffice);
    if (badOffice) throw APIError.invalidArgument(badOffice);
    // A new shipment has no charges yet, so none of them is invoiced.
    if (isInvoicedStatus(rest.invoicingStatus)) throw APIError.failedPrecondition(invoicedRefusal({ invoiced: 0, total: 0 })!);
    assertValidContainerNumbers(containers);
    const cargoDimensions = normalizeCargoDimensions(sentDimensions);
    const shipmentData = sanitizeTypedFields({ ...rest, ...legacyInvoiceFields(commercialInvoices) });
    // A person creates with a Status and a Freight Mode of the lists, as they update; the app's own create is not held to them.
    if (creatorRole !== undefined) {
      assertListedChoices(shipmentData);
      // A new job has no invoice, so nobody makes it Billed.
      if (isBilledStatus(shipmentData.status)) throw APIError.failedPrecondition(BILLED_WITHOUT_INVOICE);
    }
    shipmentData.carrierCode = carrierCodeOf(shipmentData.shippingLine);
    assertCancelReason(shipmentData);
    assertBlDates(shipmentData);
    const future = creatorRole === undefined ? null : actualDayRefusal(shipmentData, {}, businessDay(new Date()));
    if (future) throw APIError.invalidArgument(future);
    assertMrn(shipmentData);
    // Made on a master job: it takes its values, as a shipment linked to it does.
    const masterJob = masterJobId ? await this.masterJobForNew(masterJobId, companyId, shipmentData) : null;
    const fromMasterJob = masterJob ? linkedHouseData(withWholeVessel(syncedShipmentData(masterJob), masterJob, shipmentData), shipmentData) : {};
    clearStaleTimes(fromMasterJob, shipmentData, true);
    const read = fromReading ? { ...shipmentData } : null;
    if (masterJob) Object.assign(shipmentData, fromMasterJob, { masterJobId: masterJob.id, carrierCode: carrierCodeOf(masterJob.shippingLine || shipmentData.shippingLine) });
    const users = creatorRole === "superadmin" && creatorUserId ? withSuperadmin(usersOnce(), creatorUserId) : usersOnce();
    await checkPeople(shipmentData, users);
    await linkUsers(shipmentData, users);
    // Who created it, by e-mail ("" when nobody can tell); when is the row's createdAt ("Created on").
    if (creatorUserId) shipmentData.createdBy = (await this.actorOf(creatorUserId)).trim();
    // Created with the credit check approved by a user: the approval is theirs, as on an update.
    if (creatorUserId && creatorRole !== undefined && !isDetailsManager(creatorRole) && isCreditApproved(shipmentData.creditCheck)) {
      shipmentData.approvedBy = actionStamp(await this.actorOf(creatorUserId), new Date());
    }
    Object.assign(shipmentData, normalizeStops(shipmentData));
    // A new shipment has no paperwork yet, so its customs status starts where the paperwork does.
    delete shipmentData.customsStatus;
    // Created booked (a copy, a reading), its reference goes out with the booking: final from the start (mock council R13).
    if ((shipmentData.bookingNumber ?? "").trim()) (shipmentData as { jobNumberFinal?: boolean }).jobNumberFinal = true;
    // The starting status belongs to the shipment's Trade Direction.
    // One created with none starts where its direction does, as when the direction is set later (update).
    const directionStatus = (shipmentData.status ?? "").trim()
      ? statusForDirection(shipmentData.status, shipmentData.tradeDirection)
      : startingStatusFor(shipmentData.tradeDirection);
    if (directionStatus) shipmentData.status = directionStatus;
    const stored: Record<string, unknown> = shipmentData;
    normalizeCustomsPriority(stored, (key) => stored[key] as string);
    const fromQuote = fromQuoteNumber?.trim();
    const cancelLine = cancelLineOfNew(shipmentData, creatorUserId);
    // A person's create holds its Customer to the Customer role; one from a quote takes the quote's
    // customer, and the app's own (a Trucking road job) the customer it was asked for.
    // The quote is asked first: its refusal says why its customer can't be used (declined by a manager), which
    // the customer's own look-up can't.
    const sourceQuote = fromQuote ? await this.quoteForShipment(fromQuote, expectedQuoteDataVersion) : null;
    const linked = await this.resolveCustomerLinks(shipmentData, creatorRole !== undefined && !fromQuote);
    const contactsOf = contactsOnce();
    await this.fillPartyStops(shipmentData, linked, contactsOf);
    // On create a Customer's PIC that is no contact of the customer is left out, not refused. One
    // made from a quote is settled once the quote is read (it may name the contact).
    await linkContacts(shipmentData, undefined, contactsOf, { picMode: "lenient", pic: !fromQuote });
    Object.assign(
      shipmentData,
      (masterJob ? exportHouseBolDefault : exportBolDefaults)(
        shipmentData.tradeDirection ?? "",
        { houseBolType: shipmentData.houseBolType ?? "", masterBolType: shipmentData.masterBolType ?? "" },
        { freightMode: shipmentData.freightMode, department: shipmentData.department },
      ),
      startingStateDefaults({
        freightMode: shipmentData.freightMode,
        tradeDirection: shipmentData.tradeDirection,
        department: shipmentData.department,
        creditCheck: shipmentData.creditCheck,
        vgm: shipmentData.vgm,
        bookingConfirmation: shipmentData.bookingConfirmation,
        invoicingStatus: shipmentData.invoicingStatus,
        shippingInstructions: shipmentData.shippingInstructions,
        insurance: shipmentData.insurance,
        ams: shipmentData.ams,
        isf: shipmentData.isf,
        bolDraft: shipmentData.bolDraft,
      }),
      cfsDefault(shipmentData.hub, shipmentData.cfs),
      dangerousFromAdr(cargoDimensions, shipmentData.dangerous),
      customsOfficeForProcedure(shipmentData.customsProcedure, shipmentData.customsOffice),
    );

    if (sourceQuote) {
      return this.createFromQuote(companyId, sourceQuote, allowSecondShipment === true, shipmentData, { containers, cargoItems, cargoDimensions, commercialInvoices }, users, contactsOf, { userID: creatorUserId ?? "", companyID: companyId, role: creatorRole ?? "" }, cancelLine);
    }

    // The Sales Number is stored trimmed: it is what a quote finds its shipments by.
    const salesNumber = (shipmentData.salesNumber ?? "").trim();
    if ("salesNumber" in shipmentData) shipmentData.salesNumber = salesNumber;
    // A shipment created against a quote inherits that quote's sales owner.
    if (salesNumber) {
      const quote = await this.linkableQuoteOwner(salesNumber, allowUnfinishedQuote);
      // A quote's number typed from before its letters changed is kept as the quote's number now.
      if (quote?.quoteNumber && sameSalesReference(quote.quoteNumber, salesNumber)) shipmentData.salesNumber = quote.quoteNumber;
      const owner = quote && !(shipmentData.salesPerson ?? "").trim() ? await this.quoteOwnerEmail(quote, users) : "";
      if (owner) shipmentData.salesPerson = owner;
    }
    // The shipment and its containers and cargo lines are one transaction: a line that can't be
    // written leaves no shipment behind, so the request fails as a whole and a retry can't make a
    // second one. (One made from a quote reports such a failure instead - see createFromQuote.)
    const rows: DetailRows = { containers, cargoItems, cargoDimensions, commercialInvoices };
    // The history line of a job created cancelled lands with it, in the same transaction - and, for a job created
    // with its customer, what Invoicing owes it: billing in the customer's default currency (sent after the commit).
    let billingOwed = false;
    const alongside =
      hasDetailRows(rows) || cancelLine || shipmentData.customerId || masterJob || read || within
        ? async (tx: Tx, created: ShipmentRecord) => {
            if (hasDetailRows(rows)) await this.writeDetailRows(tx, created.id, companyId, rows);
            if (read && creatorUserId) await this.recordReading(tx, created, read, fromMasterJob, creatorUserId, hasDetailRows(rows));
            if (cancelLine) await this.recordCancelLine(companyId, created.id, cancelLine, tx);
            if (masterJob) {
              const line = { field: MASTER_JOB_EVENTS.shipmentOn, subject: created.jobNumber, oldValue: null, newValue: null };
              await masterJobHistoryRepository.add(tx, { companyId, masterJobId: masterJob.id, userId: creatorUserId ?? null }, [line]);
            }
            billingOwed = await oweBillingFollow(tx, { companyId, shipmentId: created.id, userId: creatorUserId ?? "", role: creatorRole }, null, created.customerId);
            await within?.after(tx, created);
          }
        : undefined;
    // Held before the shipment's number is taken: a save of a large master job would else have every create of the company wait.
    const onMasterJob = masterJob
      ? async (tx: Tx) => {
          // The master job as its values were taken: changed or deleted meanwhile, nothing is created.
          const now = await masterJobRepository.lockLive(tx, masterJob.id, companyId, { alone: true });
          if (!now || now.updatedAt.getTime() !== masterJob.updatedAt.getTime()) {
            throw APIError.aborted(`${masterJob.mczNumber} was ${now ? "changed" : "deleted"} meanwhile, so the shipment was not created: ${now ? "try again" : "choose another master job"}`);
          }
          // The shipments on it too, under its lock: of two made or linked at once the second sees the first (MJ30-1462).
          const misfit = misfitOfNew(now, await shipmentRepository.findByMasterJobId(now.id, companyId, tx), shipmentData);
          if (misfit) throw APIError.failedPrecondition(misfit);
        }
      : within?.before;
    let shipment: ShipmentRecord;
    if (houseBol) {
      // A reading sent again (or twice at once) finds the shipment it made: a House B/L is one shipment.
      const made = await shipmentRepository.createForHouseBol(companyId, houseBol, shipmentData, alongside, onMasterJob);
      if ("existing" in made) {
        const { id, jobNumber } = made.existing;
        throw APIError.alreadyExists(`House B/L ${houseBol} is already on shipment ${jobNumber}, so it is not created again`).withDetails({ shipmentId: id, jobNumber });
      }
      shipment = made.created;
    } else {
      shipment = await shipmentRepository.createWithJobNumber(companyId, shipmentData, alongside, onMasterJob);
    }
    await this.recalcCustomerRollups(shipment.customerId, companyId);
    // Billed in its customer's default currency from the start: sent now, retried by the push outbox's cron. Never throws.
    if (billingOwed) await deliverShipmentPushes(shipment.id);
    // A quote number typed as Sales Number links that quote to the shipment, without marking it Won.
    await this.tellQuote(companyId, salesNumber);
    return { shipment: (await this.getById(shipment.id, companyId))! };
  }

  // The master job a new shipment is made on, held to the rules of linking one (masterJob.service assertKindFits):
  // its filling and its freight mode. Asked before the shipment exists, so a refusal uses no job number.
  private async masterJobForNew(masterJobId: string, companyId: string, shipment: Pick<NewShipmentData, "loadType" | "freightMode" | "status">): Promise<MasterJobRecord> {
    const masterJob = isUuid(masterJobId) ? await masterJobRepository.getByIdForCompany(masterJobId, companyId) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    const problem = misfitOfNew(masterJob, await shipmentRepository.findByMasterJobId(masterJob.id, companyId), shipment);
    if (problem) throw APIError.failedPrecondition(problem);
    return masterJob;
  }

  // A shipment made from a document has the history and the tracking facts an edit writing the read values
  // would leave: a line for each value read (and each one its master job gave it), its rows, and an ATD,
  // ATA or MRN as the fact it is. What every new shipment starts with is not told.
  private async recordReading(tx: Tx, created: ShipmentRecord, read: Record<string, unknown>, fromMasterJob: Record<string, unknown>, userId: string, withRows: boolean): Promise<void> {
    const { id: shipmentId, companyId } = created;
    const audit = (field: string, oldValue: string | null, newValue: string) => shipmentAuditRepository.create({ companyId, shipmentId, userId, field, oldValue, newValue }, tx);
    const stored = created as unknown as Record<string, unknown>;
    const told = [...new Set([...Object.keys(read), ...Object.keys(fromMasterJob), "status"])].filter((key) => !START_FIELDS.has(key) && !USER_ID_COLUMNS.has(key) && stored[key] != null && stored[key] !== "");
    for (const key of told) await audit(key, DATE_FIELDS.has(key) ? null : "", String(stored[key]));
    if (withRows) {
      const none: DetailRowLists = { containers: [], cargoItems: [], cargoDimensions: [], commercialInvoices: [] };
      for (const change of detailRowChanges(none, await this.detailRowLists(tx, shipmentId, companyId))) await audit(change.field, change.oldValue, change.newValue);
    }
    // What came from the master job is its fact, the rest the reader's (as the two writes of an edit and a link).
    const blank = { ...stored, ...Object.fromEntries(told.map((key) => [key, ""])) } as unknown as ShipmentRecord;
    const of = (keys: string[]) => Object.fromEntries(keys.filter((key) => told.includes(key)).map((key) => [key, stored[key]])) as Partial<NewShipmentRecord>;
    await this.writeTrackingFacts(tx, blank, of(Object.keys(read).filter((key) => !(key in fromMasterJob))), userId, true);
    if (Object.keys(fromMasterJob).length > 0) await this.writeTrackingFacts(tx, blank, of(Object.keys(fromMasterJob)), userId, false, "master_job");
  }

  // The CZ job number the next shipment of this company would get (a per-company sequence over
  // all rows incl. archived, so a reference is never reused within the company). Only a preview:
  // the number is taken when the shipment is stored, so a parallel create may get this one first.
  // It has no letters: a new job's Load Type is not known yet (lib/jobNumber).
  async nextJobNumber(companyId: string): Promise<string> {
    return shipmentRefCounterRepository.peek(companyId, "CZ");
  }

  // At user level only the Person in Charge and the Holiday Cover change a shipment's details
  // (lib/shipmentEditRule). An e-mail that can't be looked up is refused rather than guessed.
  private async assertMayChangeDetails(shipment: { personInCharge: string; holidayCover: string }, userId: string, role: string): Promise<void> {
    if (!(await this.mayChangeDetails(shipment, userId, role))) throw APIError.permissionDenied(DETAILS_REFUSAL);
  }

  /** Whether this person may change the shipment's details (lib/shipmentEditRule). `emailOf`: their e-mail, for a caller that asks about many shipments and looks it up once. */
  async mayChangeDetails(shipment: { personInCharge: string; holidayCover: string }, userId: string, role: string, emailOf: () => Promise<string> = () => userEmailOf(userId)): Promise<boolean> {
    return isDetailsManager(role) || isOpenToPerson(shipment, "") || isOpenToPerson(shipment, await emailOf().catch(() => ""));
  }

  /** For the actions that aren't a field edit but change the shipment: its master job, releasing its BoL. */
  async requireDetailsEditor(id: string, actor: { companyID: string; userID: string; role: string }): Promise<void> {
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const shipment = await shipmentRepository.getByIdForCompany(id, actor.companyID);
    if (shipment) await this.assertMayChangeDetails(shipment, actor.userID, actor.role);
  }

  // `role`: of the person editing, whose edit is held to what their role may change. Left out by
  // the app's own writes (a master job's sync, an approved request). `origin`: where the write comes
  // from, when the fields alone don't say, for the tracking events it causes. `stillHolds`: what the
  // write was decided on, checked again in the write turn (StillHolds). `extras`: what a release brings
  // along (ReleaseExtras).
  async update(
    id: string,
    companyId: string,
    sent: ShipmentUpdateData,
    userId: string,
    role?: string,
    origin?: TrackingSource,
    stillHolds?: StillHolds,
    extras: ReleaseExtras = {},
  ): Promise<ShipmentItem> {
    const { write, finish, masterJobId } = await this.prepareUpdate(id, companyId, sent, userId, role, origin, stillHolds, extras);
    await (masterJobId ? shipmentRepository.writeTurn(id, companyId, write, masterJobId) : shipmentRepository.writeTurn(id, companyId, write));
    await finish();
    return (await this.getById(id, companyId))!;
  }

  /**
   * An update (its arguments) checked and worked out, but not written: `write` does it in the shipment's write turn,
   * reading and writing on `tx` alone, and `finish` tells the rest of the app once that is committed. A master job's
   * save writes all its shipments in its own one transaction this way (masterJobRepository.turn).
   */
  async prepareUpdate(
    id: string,
    companyId: string,
    sent: ShipmentUpdateData,
    userId: string,
    role?: string,
    origin?: TrackingSource,
    stillHolds?: StillHolds,
    extras: ReleaseExtras = {},
  ): Promise<PreparedUpdate> {
    const existing = await shipmentRepository.getByIdForCompany(id, companyId);
    if (!existing) throw APIError.notFound("Shipment not found");
    const data = tidyText(sent, existing, extras.fromReading);
    const locked = role === undefined ? null : (customsOfficeLockRefusal(existing, data, role) ?? creditCheckLockRefusal(existing, data, role) ?? approvedByLockRefusal(existing, data, role));
    if (locked) throw APIError.permissionDenied(locked);
    const badOffice = customsOfficeRefusal(data.customsOffice, existing.customsOffice);
    if (badOffice) throw APIError.invalidArgument(badOffice);
    assertMaxChars(data.deliveryPhone, 50, "The Delivery Phone");
    assertMaxChars(data.deliveryNotes, 500, "The Delivery Notes text");
    if (role !== undefined && touchesDetails(data)) await this.assertMayChangeDetails(existing, userId, role);
    // Invoiced only once all the charges are, whoever asks (the app's own follow-up of an invoice too).
    if (isInvoicedStatus(data.invoicingStatus) && !isInvoicedStatus(existing.invoicingStatus)) {
      const refusal = invoicedRefusal(await invoicing._internalChargeCount({ shipmentId: id }));
      if (refusal) throw APIError.failedPrecondition(refusal);
    }

    const { containers, cargoItems, cargoDimensions: sentDimensions, commercialInvoices, ...rest } = data;
    // A number a container already has is not asked again (n19): the containers are read only for a
    // write that sends a number which is no container number, or one listed twice.
    const oddNumber = !!containers?.some((c) => !isValidContainerNumber(c.containerNumber)) || repeatedContainerNumber(containers, []) !== undefined;
    assertValidContainerNumbers(containers, oddNumber ? (await containerRepository.listByShipmentId(id, companyId)).map(toContainerLine) : []);
    const cargoDimensions = normalizeCargoDimensions(sentDimensions);
    const shipmentData: Partial<NewShipmentRecord> = sanitizeTypedFields({ ...rest, ...legacyInvoiceFields(commercialInvoices) });
    // A person sets a Status and a Freight Mode of the lists; a value kept from before them is saved again as it is.
    if (role !== undefined) {
      assertListedChoices(shipmentData, existing);
      await this.assertMayBeBilled(id, existing, shipmentData);
    }
    assertCancelReason(shipmentData, existing);
    // A person's cancel of an invoiced job is a manager's, and so is taking Invoicing Status off
    // Invoiced while an invoice is open; with all the charges invoiced it is nobody's (lib/shipmentEditRule).
    if (role !== undefined && !isDetailsManager(role)) await this.assertInvoicedJobRules(id, role, existing, shipmentData);
    if (role !== undefined && leavesInvoicedStatus(existing.invoicingStatus, shipmentData)) await this.assertMayLeaveInvoiced(id, role);
    assertBlDates(shipmentData, existing);
    assertMrn(shipmentData, existing);
    // A person's: the app's own writes bring days judged where they were recorded.
    const future = role === undefined ? null : actualDayRefusal(shipmentData, existing, businessDay(new Date()));
    if (future) throw APIError.invalidArgument(future);
    // Whether it still belongs on its master job. A master job's own save, or a link to it, has judged that itself.
    const changesKind = !extras.judgedByMasterJob && kindChanges(existing, shipmentData);
    if (changesKind) {
      await this.assertLoadTypeFitsMasterJob(existing, shipmentData);
      await this.assertModeFitsMasterJob(existing, shipmentData);
    }
    // Only the warehouse writes the two dates, at its gate (its outbox is an app write, no role): a person's change is refused.
    if (role !== undefined) {
      const byWarehouse = warehouseDatesRefusal(existing, shipmentData);
      if (byWarehouse) throw APIError.failedPrecondition(byWarehouse);
      // A day sent back as it is stored is no change: it is not written, so no padded form or suffix reaches the column,
      // the history or the Tracking facts.
      delete shipmentData.warehouseReceivedDate;
      delete shipmentData.warehouseReleasedDate;
    }
    if (shipmentData.shippingLine !== undefined) shipmentData.carrierCode = carrierCodeOf(shipmentData.shippingLine);
    clearStaleTimes(shipmentData, existing, extras.judgedByMasterJob);
    const users = usersOnce();
    await checkPeople(shipmentData, users, existing);
    await linkUsers(shipmentData, users, existing);
    Object.assign(shipmentData, normalizeStops(shipmentData, existing));

    // Up to "Paperwork Verified" the customs status follows the paperwork; only the steps
    // after it are set by hand, and only once the paperwork is approved.
    // A write of the status the shipment already shows changes nothing; any other value
    // that is not one of those manual steps is refused rather than silently dropped.
    let shownCustomsStatus = existing.customsStatus;
    let documents: ShipmentDocument[] = [];
    if ("customsStatus" in shipmentData) {
      documents = await this.documentsOf(id, companyId);
      const wanted = shipmentData.customsStatus ?? "";
      shownCustomsStatus = customsStatusFor(existing.customsStatus, documents);
      if (wanted === shownCustomsStatus) {
        delete shipmentData.customsStatus;
      } else if (paperworkStatus(documents) !== PAPERWORK_VERIFIED) {
        throw APIError.failedPrecondition("The customs status follows the paperwork until the invoice and packing list are approved");
      } else if (![PAPERWORK_VERIFIED, ...AFTER_VERIFIED].includes(wanted)) {
        throw APIError.invalidArgument(`customsStatus can only be set to: ${[PAPERWORK_VERIFIED, ...AFTER_VERIFIED].join(", ")}`);
      }
    }
    // A person's edit (role given) links the Customer only to a company with the Customer role.
    const linked = await this.resolveCustomerLinks(shipmentData, role !== undefined, existing);
    const contactsOf = contactsOnce();
    await this.fillPartyStops(shipmentData, linked, contactsOf, existing);
    // An edit naming a Customer's PIC that is no contact of the customer is refused.
    await linkContacts(shipmentData, existing, contactsOf, { picMode: "strict" });

    // ATA / ATD is the tax date; once the job is invoiced it is final (owner decision,
    // 14 Oct 2026) — correct it by crediting the invoice first. A trade-direction switch
    // that changes which of the two is the tax date counts too.
    if (changesTaxDate(existing, shipmentData) && (extras.invoiced ?? (await this.isInvoiced(id)))) {
      throw APIError.failedPrecondition("The tax date (ATA / ATD, or a road job's delivery) and the trade direction can't change once the job is invoiced — credit the invoice first");
    }

    // Seed the export BoL types against the values this update leaves behind, so
    // switching a shipment to Export fills them in — and so an export shipment
    // that never had them (e.g. created before this rule) picks them up. Added
    // before the audit loop below, so the change is recorded like any other.
    const written: Record<string, unknown> = shipmentData;
    const before: Record<string, unknown> = existing;
    const after = (key: string) => (key in written ? written[key] : before[key]) as string;
    normalizeCustomsPriority(written, after);
    // A Trade Direction change carries the shipment status over to the new direction.
    if ("tradeDirection" in shipmentData && after("tradeDirection") !== existing.tradeDirection) {
      const moved = after("status").trim() ? statusForDirection(after("status"), after("tradeDirection")) : startingStatusFor(after("tradeDirection"));
      if (moved) shipmentData.status = moved;
    }
    // On a master job its type of the Master B/L is the master job's, none too: no default of the shipment's own (MJ30-0959).
    const ownMasterBol = !existing.masterJobId && !extras.judgedByMasterJob;
    Object.assign(shipmentData, cfsFollowingHub(existing, shipmentData));
    Object.assign(
      shipmentData,
      (ownMasterBol ? exportBolDefaults : exportHouseBolDefault)(
        after("tradeDirection"),
        { houseBolType: after("houseBolType"), masterBolType: after("masterBolType") },
        { freightMode: after("freightMode"), department: after("department") },
      ),
      startingStateDefaults({
        freightMode: after("freightMode"),
        tradeDirection: after("tradeDirection"),
        department: after("department"),
        creditCheck: after("creditCheck"),
        vgm: after("vgm"),
        bookingConfirmation: after("bookingConfirmation"),
        invoicingStatus: after("invoicingStatus"),
        shippingInstructions: after("shippingInstructions"),
        insurance: after("insurance"),
        ams: after("ams"),
        isf: after("isf"),
        bolDraft: after("bolDraft"),
      }),
      cfsDefault(after("hub"), after("cfs")),
      dangerousFromAdr(cargoDimensions, after("dangerous")),
      customsOfficeForProcedure(after("customsProcedure"), after("customsOffice")),
    );
    // Trucking does not follow a job's cancel or a new customer: refused while it has a consignment of the job in work.
    await assertNoTruckingHold(companyId, id, existing, shipmentData);

    // The Internal Reference's letters follow the Freight Mode and Load Type, the number kept
    // (CZFCL00000023 → CZLCL00000023) - until the reference is final: invoice numbers carry it
    // (owner decision, 3 Nov 2026), and so does a booking (Q33, 20 Nov 2026). Invoicing is asked
    // here, before the write turn, about a job it invoiced before the shipment kept its own flag;
    // the letters are worked out in the turn, from the row as this write leaves it (followLetters).
    // The write that gives the job its first Booking Number still names it by the Freight Mode and
    // Load Type it saves along: the booking goes out with that reference.
    const booksNow = !existing.bookingNumber.trim() && (shipmentData.bookingNumber ?? "").trim() !== "";
    const lettersMayFollow =
      ("freightMode" in shipmentData || "loadType" in shipmentData) &&
      jobNumberDigits(existing.jobNumber) !== null &&
      !referenceIsFinal(existing) &&
      !(extras.hadInvoice ?? (await this.hasHadInvoice(id)));

    // Approving the credit check records who did it and when. A manager's explicit approvedBy in
    // the same request wins - the stamp only fills the field the approval would leave untouched. A
    // user's approval is always their own: once Green, Approved By is locked to them
    // (approvedByLockRefusal), so it can't name someone else.
    const userApproves = role !== undefined && !isDetailsManager(role);
    if (isCreditApproval(shipmentData.creditCheck, existing.creditCheck) && (userApproves || !("approvedBy" in shipmentData))) {
      shipmentData.approvedBy = actionStamp(await this.actorOf(userId), new Date());
    }

    // Assigning a quote number hands the shipment to whoever sold it: the
    // quote's sales owner becomes the shipment's sales person. Only on a real
    // change, and never over a salesPerson set in the same request.
    // The Sales Number is stored trimmed: it is what a quote finds its shipments by.
    if (typeof shipmentData.salesNumber === "string") shipmentData.salesNumber = shipmentData.salesNumber.trim();
    const previousSalesNumber = existing.salesNumber.trim();
    // The quote it already names, written with other letters (from before a change of its Freight
    // Mode, lib/salesReference), is no change.
    if (
      typeof shipmentData.salesNumber === "string" &&
      isSalesReference(shipmentData.salesNumber) &&
      sameSalesReference(shipmentData.salesNumber, previousSalesNumber)
    ) {
      shipmentData.salesNumber = previousSalesNumber;
    }
    const nextSalesNumber = shipmentData.salesNumber;
    const salesNumberChanged = nextSalesNumber !== undefined && nextSalesNumber !== previousSalesNumber;
    // Invoiced: marked so (by hand too), or with an issued invoice not credited, whatever the status says.
    if (salesNumberChanged && (existing.invoicingStatus === INVOICED_STATUS || (await this.isInvoiced(id)))) throw APIError.failedPrecondition(SALES_REFERENCE_INVOICED);
    if (salesNumberChanged && nextSalesNumber) {
      const quote = await this.linkableQuoteOwner(nextSalesNumber);
      // Kept as the quote's number now, whatever letters it was typed with.
      if (quote?.quoteNumber && sameSalesReference(quote.quoteNumber, nextSalesNumber)) shipmentData.salesNumber = quote.quoteNumber;
      const owner = quote && !("salesPerson" in shipmentData) ? await this.quoteOwnerEmail(quote, users) : "";
      if (owner) shipmentData.salesPerson = owner;
    }

    // One write turn (shipmentRepository.writeTurn): the audit entries of the changed fields
    // and detail-row lists, the detail rows and the shipment row land together or not at all.
    const rows: DetailRows = { containers, cargoItems, cargoDimensions, commercialInvoices };
    // A person's write - an edit, or the master job's values a person saved - owes Trucking and the
    // gate the fields they keep (lib/shipmentPush); the app's own writes (theirs) owe nothing.
    const byPerson = role !== undefined || origin === "master_job";

    const overrideBy = extras.houseBolOverride ? await this.actorOf(userId) : "";

    // A waiting request to change the Customs Office this write overtakes ends with it: named after who writes.
    const movesOffice = !!existing.customsOffice && ["customsOffice", "customsProcedure"].some((key) => key in written && written[key] !== before[key]);
    const officeChangedBy = movesOffice ? ((await userNamesOf([userId])).get(userId) ?? "") : "";

    let pushesOwed = false;
    // The numbers of the containers it had, when a person's save of its own page changed them; the master job's own saves see to it themselves.
    let hadBoxes: ContainerLine[] | undefined;
    // Those whose number this write corrects, old to new.
    let renumbered: ReadonlyMap<string, string> = new Map();
    let recordedBefore: RecordedOfBoxes | undefined;
    let renamesOwed = false;
    // Its Load Type is chosen once, so it is read before the turn.
    const onFullLoad = containers !== undefined && role !== undefined && !!existing.masterJobId && (await masterJobRepository.getByIdForCompany(existing.masterJobId, companyId))?.loadType === FULL_LOAD;
    // What its master job recorded of its containers follows them (masterJobBoxFollow); also onto one that counts again.
    const followBoxes = async (tx: Tx, row: ShipmentRecord): Promise<void> => {
      const revived = isCancelledStatus(existing.status) && !isCancelledStatus(row.status);
      if (!row.masterJobId || (!hadBoxes && !revived)) return;
      const had = hadBoxes ?? (await containerRepository.listByShipmentId(id, companyId, tx));
      await followBoxesInTurn(tx, row.masterJobId, companyId, new Map([[id, had.map((c) => c.containerNumber)]]), userId, { joining: revived, corrected: renumbered, was: recordedBefore });
      // Only on the master job this turn holds: one it was moved to meanwhile was not judged.
      if (hadBoxes && onFullLoad && row.masterJobId === existing.masterJobId) renamesOwed = await this.recordContainersOfFullLoad(tx, row, row.masterJobId, hadBoxes, renumbered, { userId, role });
    };
    // The cargo lines before and after, when this write filled in the UN number and class of dangerous goods (cargoChanged).
    let detailsFilled: CargoLinesSave | undefined;
    const inTurn = async (tx: Tx): Promise<ShipmentRecord | null> => {
      // Its Load Type or Freight Mode, judged above against the master job it was on and that one's shipments: again
      // under the locks, as another shipment may have been put on it - or this one on another - meanwhile (MJ30-1462).
      if (changesKind) {
        const current = await shipmentRepository.getInTurn(tx, id, companyId);
        if (!current) throw APIError.notFound("Shipment not found");
        if (current.masterJobId !== existing.masterJobId) throw APIError.aborted(changedRefusal(existing.jobNumber));
        await this.assertLoadTypeFitsMasterJob(current, shipmentData, tx);
        await this.assertModeFitsMasterJob(current, shipmentData, tx);
      }
      if (stillHolds) {
        const current = await shipmentRepository.getInTurn(tx, id, companyId);
        if (!current) throw APIError.notFound("Shipment not found");
        stillHolds(current);
      }
      // A value the user saw (a document's review) and somebody changed since: refused, not written over it.
      if (extras.expected) {
        const current = await shipmentRepository.getInTurn(tx, id, companyId);
        if (!current) throw APIError.notFound("Shipment not found");
        const rows = await this.detailRowLists(tx, id, companyId);
        const shown: Record<string, unknown> = enrich(current, rows.containers, rows.cargoItems, rows.cargoDimensions, rows.commercialInvoices);
        // The user saw the status the paperwork gives, not the one stored. That one moves by itself with the
        // documents, so a page still showing an earlier one is no reason to refuse; a step set by hand is.
        if ("customsStatus" in data) {
          const now = customsStatusFor(current.customsStatus, documents);
          const saw = extras.expected.customsStatus ?? "";
          shown.customsStatus = AFTER_VERIFIED.includes(now) || AFTER_VERIFIED.includes(saw) ? now : saw;
        }
        const shownAs = (field: string, value: string) => jobFieldShown(field, value, current);
        let changed = changedSince(extras.expected, { ...data, ...shipmentData }, shown, shownAs);
        // A person's own earlier save is no "meanwhile"; what a document was compared with is held to whoever changed it.
        if (changed.length > 0 && role !== undefined && !extras.fromReading) {
          const history = await shipmentAuditRepository.listByShipmentId(id, companyId, changed.map((c) => c.field), OWN_CHANGES_READ, tx);
          changed = changedByOthers(changed, extras.expected, history, userId, shownAs);
        }
        if (changed.length > 0) throw APIError.aborted(changedRefusal(existing.jobNumber)).withDetails({ changed });
      }
      // The gate's day goes only over an empty day or one the gate wrote itself: a person's day set meanwhile stays
      // (the rest of the write - the plate - still goes). Checked here, under the shipment's write lock.
      if (role === undefined && extras.warehouseReleasedReplaces && (shipmentData.warehouseReleasedDate ?? "").trim()) {
        const current = await shipmentRepository.getInTurn(tx, id, companyId);
        if (!keepsReleasedDay(current?.warehouseReleasedDate, extras.warehouseReleasedReplaces)) delete shipmentData.warehouseReleasedDate;
      }
      // Cargo Details' lines saved from a page that started from other lines than the shipment holds
      // now (a colleague's save in between): refused, not written over them.
      if (extras.expectedCargoDimensions && cargoDimensions !== undefined) {
        const now = await this.cargoDetailsOf(id, companyId, tx);
        if (!sameCargoLines(extras.expectedCargoDimensions, now.lines, now.containers.length)) throw APIError.aborted(CARGO_LINES_CHANGED);
      }
      if (extras.expectedCargoItems && cargoItems !== undefined) {
        const now = (await cargoItemRepository.listByShipmentId(id, companyId, tx)).map(toCargoItemLine);
        const boxes = await containerRepository.listByShipmentId(id, companyId, tx);
        if (!sameCargoItems(extras.expectedCargoItems, now, boxes.length)) throw APIError.aborted(CARGO_LINES_CHANGED);
      }
      if (extras.expectedCommercialInvoices && commercialInvoices !== undefined) {
        const now = (await commercialInvoiceRepository.listByShipmentId(id, companyId, tx)).map(toCommercialInvoiceLine);
        if (!sameCommercialInvoices(extras.expectedCommercialInvoices, now)) throw APIError.aborted(INVOICES_CHANGED);
      }
      // Container Details' list saved from a page that started from other containers (a colleague's
      // figures or seal): refused, not written over them.
      if (extras.expectedContainers && containers !== undefined) {
        const now = (await containerRepository.listByShipmentId(id, companyId, tx)).map(toContainerLine);
        if (!sameContainers(extras.expectedContainers, now)) throw APIError.aborted(CONTAINERS_CHANGED);
      }
      const audit = (field: string, oldValue: string | null, newValue: string | null) =>
        shipmentAuditRepository.create({ companyId, shipmentId: id, userId, field, oldValue, newValue }, tx);
      for (const [key, newValue] of Object.entries(shipmentData)) {
        // The users' ids follow the e-mails beside them, whose change is the line in the history.
        if (USER_ID_COLUMNS.has(key)) continue;
        // The customs status as the card showed it: what the paperwork gives is not stored.
        const oldValue = key === "customsStatus" ? shownCustomsStatus : before[key];
        if (oldValue !== newValue) await audit(key, oldValue != null ? String(oldValue) : null, newValue != null ? String(newValue) : null);
      }
      if (hasDetailRows(rows)) {
        const listsBefore = await this.detailRowLists(tx, id, companyId);
        if (containers !== undefined && role !== undefined) {
          const list = existing.masterJobId && !onFullLoad ? await masterJobContainerRepository.listByMasterJobId(existing.masterJobId, companyId, tx) : null;
          recordedBefore = await recordedOfBoxes(tx, [id], companyId, list);
        }
        await this.writeDetailRows(tx, id, companyId, rows, extras.keepCargoOfRemovedContainers === true, extras.cargoOfRemovedTo);
        if (recordedBefore) {
          for (const { from, to, clear } of movedFreeTime(recordedBefore.rows, await containerRepository.listByShipmentId(id, companyId, tx))) {
            const { freeTimeDays, freeTimeFrom, lastFreeDay } = from;
            await containerRepository.setFreeTime(id, companyId, [to], { freeTimeDays, freeTimeFrom, lastFreeDay }, tx);
            if (clear) await containerRepository.setFreeTime(id, companyId, [clear], { freeTimeDays: null, freeTimeFrom: "discharge", lastFreeDay: null }, tx);
          }
        }
        const listsAfter = await this.detailRowLists(tx, id, companyId);
        for (const change of detailRowChanges(listsBefore, listsAfter)) {
          await audit(change.field, change.oldValue, change.newValue);
        }
        if (containers !== undefined && role !== undefined) {
          hadBoxes = listsBefore.containers;
          renumbered = renumberedContainers(hadBoxes.map((c) => ({ id: c.id!, containerNumber: c.containerNumber })), containers);
        }
        const cargoLines = { before: listsBefore.cargoDimensions, after: listsAfter.cargoDimensions };
        if (goodsCompleted(cargoLines).length > 0) detailsFilled = cargoLines;
      }
      await this.writeTrackingFacts(tx, existing, shipmentData, userId, role !== undefined, origin);
      if (Object.keys(shipmentData).length === 0) {
        const current = hadBoxes && (await shipmentRepository.getInTurn(tx, id, companyId));
        if (current) await followBoxes(tx, current);
        return null;
      }
      const saved = await shipmentRepository.updateForCompany(id, companyId, shipmentData, tx);
      if (saved) await followBoxes(tx, saved);
      if (saved && movesOffice) await customsOfficeRequestRepository.closeOvertaken(saved, { id: userId, name: officeChangedBy }, tx);
      if (saved && extras.houseBolOverride) await this.recordOverride(tx, saved, "house_bol", extras.houseBolOverride, userId, overrideBy);
      // A request to a manager still waiting for a release this write makes - by whoever, the app too - has
      // nothing left to ask, and an approval of it nobody used must not let a later release through (a Warehouse
      // Released cleared and set again): both closed in the same turn (lib/releaseRequest), with a line saying
      // so. The approval this very release used was marked used above, and stays that.
      if (saved) {
        const released: ReleaseKind[] = [];
        if ((shipmentData.houseBolRelease ?? "").trim() && !(existing.houseBolRelease ?? "").trim()) released.push("house_bol");
        if (setsWarehouseRelease(existing, shipmentData)) released.push("warehouse_released");
        for (const kind of released) {
          const closed = await shipmentReleaseRequestRepository.closeUnused(tx, companyId, id, WHAT_OF_KIND[kind], new Date());
          if (closed.waiting) await audit(RELEASE_REQUEST_FIELD, null, closedLine(WHAT_OF_KIND[kind]));
          if (closed.approved) await audit(RELEASE_REQUEST_FIELD, null, unusedLine(WHAT_OF_KIND[kind]));
        }
      }
      for (const h of extras.history ?? []) await audit(h.field, h.oldValue, h.newValue);
      if (saved && extras.alongside) await extras.alongside(tx);
      if (saved) pushesOwed = await owePushes(tx, { companyId, shipmentId: id, userId, role }, existing, saved, Object.keys(shipmentData), byPerson);
      // A new customer owes Invoicing its billing currency, whoever's write it was (started, or followed while nothing is priced).
      if (saved && (await oweBillingFollow(tx, { companyId, shipmentId: id, userId, role }, existing.customerId, saved.customerId))) pushesOwed = true;
      const named = saved && lettersMayFollow ? await this.followLetters(tx, companyId, userId, saved, booksNow, role) : saved;
      // A rename owes Trucking's consignments the new number (renameInTurn): sent with the rest after the commit.
      if (saved && named && named.jobNumber !== saved.jobNumber) pushesOwed = true;
      // Booked, the reference is final for good: a Booking Number cleared later keeps it (mock council R13).
      if (named && bookingMakesFinal(existing, named)) {
        await shipmentRepository.markJobNumberFinal(tx, id, companyId);
        return { ...named, jobNumberFinal: true };
      }
      return named;
    };

    let updated: ShipmentRecord | null = null;
    const finish = async (): Promise<void> => {
      // Sent after the commit; what can't go now is retried by the push outbox's cron. Never throws.
      if (pushesOwed) await deliverShipmentPushes(id);
      if (renamesOwed) await deliverContainerRenames(existing.masterJobId!);
      // Recalc for the new customer, and for the old one when the link moved.
      const newCustomerId = "customerId" in shipmentData ? shipmentData.customerId : existing.customerId;
      await this.recalcCustomerRollups(newCustomerId, companyId);
      if (existing.customerId && existing.customerId !== newCustomerId) {
        await this.recalcCustomerRollups(existing.customerId, companyId);
      }
      if (updated && (updated.customer !== existing.customer || updated.customerPic !== existing.customerPic)) {
        await this.tellParties(companyId, updated);
      }
      // The quote shows its shipment's reference (a changed Sales Number tells it below). Trucking's
      // consignments follow it through the push outbox (renameInTurn); the warehouse keeps the reference it copied.
      if (updated && updated.jobNumber !== existing.jobNumber && !salesNumberChanged) {
        await this.tellQuote(companyId, updated.salesNumber.trim());
      }
      // A changed Sales Number takes the shipment from one quote and gives it to another: both
      // are told, the new one without being marked Won.
      if (salesNumberChanged) {
        await this.tellQuote(companyId, nextSalesNumber ?? "");
        await this.tellQuote(companyId, previousSalesNumber);
      }

      const countsAgain = isCancelledStatus(existing.status) && !!updated && !isCancelledStatus(updated.status);
      // Its cargo, or whether it counts, was changed: a Co-Loading box that this takes over its limit is told about (Council Outlay 14, C4),
      // and so is a shipment that turned dangerous goods after it was linked (Owl Council 2, C10). Never throws.
      if (BOX_FIGURE_FIELDS.some((field) => field in data)) await coLoadingSailingService.cargoChanged(id, companyId, userId, ...((detailsFilled ? [countsAgain, detailsFilled] : countsAgain ? [true] : []) as [boolean?, CargoLinesSave?]));
    };
    return {
      write: async (tx) => {
        updated = await inTurn(tx);
      },
      finish,
      // Held for a corrected number too: whether another shipment has the old one, and the order the corrections are sent in.
      masterJobId: changesKind || onFullLoad ? (existing.masterJobId ?? undefined) : undefined,
    };
  }

  // The letters of the reference as the row in the write turn reads after the write: its Freight
  // Mode and Load Type as they are now, an edit of the other one saved meanwhile included - unless
  // the row says the reference is final (Invoicing took it, or a booking was saved, while the edit
  // was on its way). `booksNow`: this very write gave the first Booking Number, which doesn't stop it.
  private async followLetters(tx: Tx, companyId: string, userId: string, row: ShipmentRecord, booksNow: boolean, role?: string): Promise<ShipmentRecord> {
    if (referenceIsFinal(booksNow ? { ...row, bookingNumber: "" } : row)) return row;
    const next = jobNumberFor(row.jobNumber, row.freightMode, row.loadType);
    if (next === row.jobNumber) return row;
    return (await this.renameInTurn(tx, companyId, userId, row, next, role)) ?? row;
  }

  // Renames the reference inside the shipment's write turn, with a line in its history. Trucking's
  // consignments of the job are owed the new number in the same turn (they print it on labels,
  // the transport order and the CMR); the caller sends what is owed after the commit.
  private async renameInTurn(
    tx: Tx,
    companyId: string,
    userId: string,
    row: Pick<ShipmentReference, "id" | "jobNumber" | "freightMode" | "loadType">,
    next: string,
    role?: string,
  ): Promise<ShipmentRecord | null> {
    const renamed = await shipmentRepository.renameJobNumber(tx, companyId, row, next);
    if (renamed) {
      await shipmentAuditRepository.create({ companyId, shipmentId: row.id, userId, field: "jobNumber", oldValue: row.jobNumber, newValue: next }, tx);
      await oweJobNumberPush(tx, { companyId, shipmentId: row.id, userId, role }, row.jobNumber, renamed.jobNumber);
    }
    return renamed;
  }

  /**
   * Invoicing is about to make an invoice number of the shipment's Internal Reference: from now on
   * the reference is final. Marked under the shipment's write turn, so an edit of its Freight Mode
   * or Load Type either renamed it before (and the number carries the new letters) or finds it
   * final; the reference is given back as it is now, for the number. A job whose invoice then
   * fails stays final all the same - its reference only stops following its letters.
   */
  async finalizeReference(id: string, companyId: string): Promise<string> {
    // What is not an id names no shipment, and is kept from SQL.
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const jobNumber = await shipmentRepository.writeTurn(id, companyId, (tx) => shipmentRepository.markJobNumberFinal(tx, id, companyId));
    if (jobNumber === null) throw APIError.notFound("Shipment not found");
    return jobNumber;
  }

  // What the company's shipments say about its customers, for the pipeline of the sales service:
  // for each customer its first shipment - what "ordered" means there - its newest, and how many.
  /** The live shipments that name a quote reference in their Sales Number, the oldest first. */
  /** Of the given ids, the live shipments of this customer (bad ids are simply not theirs). */
  async idsOfCustomer(companyId: string, customerId: string, ids: string[]): Promise<string[]> {
    if (!isUuid(customerId)) return [];
    return shipmentRepository.idsOfCustomer(companyId, customerId, ids.filter(isUuid));
  }

  /** How many live shipments the customer has: what is not an id names no customer. */
  async countOfCustomer(companyId: string, customerId: string): Promise<number> {
    return isUuid(customerId) ? shipmentRepository.countOfCustomer(companyId, customerId) : 0;
  }

  /** How many live shipments name the company as a party beside their Customer, and as what, as the shipment's page words it. */
  async partyUseOf(companyId: string, customerId: string): Promise<{ count: number; roles: string[] }> {
    if (!isUuid(customerId)) return { count: 0, roles: [] };
    const use = await shipmentRepository.partyUseOf(companyId, customerId);
    const roles = [use.shipper && "Shipper", use.consignee && "Consignee", use.agent && "Agent", use.principalParty && "Principal Party"];
    return { count: use.count, roles: roles.filter((r) => typeof r === "string") };
  }

  /** The quote references of the live shipments whose job number contains the text (the Quotes list's Shipment filter). */
  async quoteReferencesByJobNumber(companyId: string, text: string): Promise<string[]> {
    return shipmentRepository.salesNumbersByJobNumber(companyId, text, MAX_REFERENCES_BY_JOB);
  }

  async shipmentsNamingQuote(companyId: string, reference: string): Promise<{ id: string; jobNumber: string }[]> {
    return shipmentRepository.liveBySalesNumber(companyId, reference.trim());
  }

  /**
   * A Won quote was revised: the live shipments that name `from` in their Sales Number name its
   * revision `to` instead, each with a line in its history, and both quotes are told (the one
   * gives the shipments up, the other takes them). Returns the job numbers moved, and those that
   * stay with `from` because they are invoiced.
   */
  async moveQuoteReference(companyId: string, userId: string, from: string, to: string): Promise<{ moved: string[]; invoiced: string[] }> {
    const previous = from.trim();
    const next = to.trim();
    if (!previous || !next || previous === next) return { moved: [], invoiced: [] };
    // An invoiced shipment stays with the offer it was invoiced from: marked so, or with an issued invoice not credited.
    const naming: NamingShipment[] = [];
    const invoiced: NamingShipment[] = [];
    for (const shipment of await shipmentRepository.liveBySalesNumber(companyId, previous)) {
      const stays = shipment.invoicingStatus === INVOICED_STATUS || (await this.isInvoiced(shipment.id));
      (stays ? invoiced : naming).push(shipment);
    }
    // Each in the shipment's write turn, and only while it still names the quote: a Sales Number
    // a user changed meanwhile stays. The history line goes with the move, in the same transaction.
    const moved: NamingShipment[] = [];
    for (const shipment of naming) {
      const done = await shipmentRepository.writeTurn(shipment.id, companyId, async (tx) => {
        if (!(await shipmentRepository.moveSalesNumber(tx, shipment.id, companyId, previous, next))) return false;
        await shipmentAuditRepository.create({ companyId, shipmentId: shipment.id, userId, field: "salesNumber", oldValue: previous, newValue: next }, tx);
        return true;
      });
      if (done) moved.push(shipment);
    }
    // The revision starts with the quote's link: told too when a shipment stayed behind, or it would show one that is not its own.
    if (moved.length > 0 || invoiced.length > 0) {
      await this.tellQuote(companyId, next);
      await this.tellQuote(companyId, previous);
    }
    return { moved: moved.map((shipment) => shipment.jobNumber), invoiced: invoiced.map((shipment) => shipment.jobNumber) };
  }

  /**
   * The live shipments that name each of `references` as their Sales Number, the oldest first:
   * what the Quotes list counts and lists per quote. Every reference asked for is answered, one
   * no shipment names with none.
   */
  async shipmentsNamingQuotes(companyId: string, references: string[]): Promise<QuoteShipments[]> {
    // Counted as sent, before any of them is looked at.
    if (references.length > MAX_QUOTE_REFERENCES) throw APIError.invalidArgument(`At most ${MAX_QUOTE_REFERENCES} quotes at once`);
    const wanted = [...new Set(references.map((reference) => reference.trim()).filter(Boolean))];
    // Grouped without the letters of a quote's Freight Mode (lib/salesReference): a shipment whose copy
    // is from before the quote's letters changed is still one of that quote's.
    const byQuote = new Map(wanted.map((reference): [string, QuoteShipments["shipments"]] => [plainSalesReference(reference), []]));
    for (const { reference, ...shipment } of await shipmentRepository.liveBySalesNumbers(companyId, wanted)) {
      byQuote.get(plainSalesReference(reference))?.push(shipment);
    }
    return wanted.map((reference) => ({ reference, shipments: byQuote.get(plainSalesReference(reference)) ?? [] }));
  }

  async customerFacts(companyId: string): Promise<{ customers: CustomerShipmentFacts[]; shipmentsWithoutCustomer: number }> {
    const facts = await shipmentRepository.customerFacts(companyId);
    return {
      customers: facts.customers.map((customer) => ({
        ...customer,
        firstShipmentAt: iso(customer.firstShipmentAt),
        lastShipmentAt: iso(customer.lastShipmentAt),
      })),
      shipmentsWithoutCustomer: facts.shipmentsWithoutCustomer,
    };
  }

  // Tells the quote the shipment names about it once more, and passes on what the quote
  // answers or why it could not be asked: the retry after a create that could not tell the
  // quote (`markWon`: the shipment was created from it), and "Link now" on a shipment whose
  // quote does not know it - which the shipment's page first tries by itself (`automatic`).
  /**
   * markWon - "the shipment was created from the quote, make it Won" - is taken only when that is
   * a fact: the server created this shipment from its Sales Number quote, or a sales manager says
   * so. Anyone else gets the link alone, so nobody can decide a colleague's quote by naming it.
   */
  async linkQuote(id: string, actor: Actor, markWon: boolean, automatic = false): Promise<QuoteSyncResult> {
    const companyId = actor.companyID;
    // What is not an id names no shipment, and is kept from SQL.
    const existing = isUuid(id) ? await shipmentRepository.getByIdForCompany(id, companyId) : null;
    if (!existing) throw APIError.notFound("Shipment not found");
    const won = markWon && (existing.createdFromQuote || canManageSales(actor.role));
    const synced = await quoteLinksService.syncReference(companyId, existing.salesNumber.trim(), {
      ...(won && { wonByShipmentId: id }),
      // Won is always somebody's: only the repair of a link is recorded as the system's.
      ...(automatic && !won && { automatic }),
    });
    if (!synced) throw APIError.failedPrecondition("the Sales Reference of this shipment is not the reference of a sales quote");
    return synced;
  }

  // Soft-delete: the row and all its details are kept (only deletedAt is set) so the
  // job reference can never be reused. Recorded in the audit log as a change. Its details
  // drop out of every read with it (they are only reached through a live shipment), and
  // other services are told so they can retire what they keep for it.
  /**
   * Whether the job has an issued, not credited invoice. The company comes from the
   * caller's auth, which Encore passes along on the service call.
   */
  async isInvoiced(id: string): Promise<boolean> {
    const { count } = await invoicing.openInvoiceCount({ shipmentId: id });
    return count > 0;
  }

  /** Of these jobs, those isInvoiced says yes to, in one ask. */
  async openInvoicesAmong(ids: readonly string[], companyId: string): Promise<Set<string>> {
    return new Set(await withOpenInvoice(companyId, ids));
  }

  /**
   * A user's write on an invoiced job (lib/shipmentEditRule): a cancel is a manager's when the job
   * reads Invoiced before the write or after it, or has an open invoice (K22, mock test council n35).
   * Invoicing is asked only when the statuses don't say it; when it can't be asked, the write is
   * refused (n36) rather than failing as an error.
   */
  private async assertInvoicedJobRules(id: string, role: string, existing: ShipmentRecord, data: Partial<NewShipmentRecord>): Promise<void> {
    if (!isCancelling(existing.status, data.status)) return;
    let marked = isInvoicedStatus(existing.invoicingStatus) || ("invoicingStatus" in data && isInvoicedStatus(data.invoicingStatus));
    if (!marked) {
      try {
        marked = await this.isInvoiced(id);
      } catch (err) {
        log.warn(err, "whether the job is invoiced could not be checked", { shipmentId: id });
        throw APIError.failedPrecondition(INVOICED_UNCHECKED);
      }
    }
    const refusal = cancelInvoicedRefusal(role, marked);
    if (refusal) throw APIError.permissionDenied(refusal);
  }

  /**
   * A person's write that takes Invoicing Status off Invoiced: refused to everybody while all the charges are on open
   * invoices (owner's decision, 29 Dec 2026) - nothing would set it back, and the job would read as not billed. With only
   * some of them invoiced it is a manager's while an invoice is open - else a user would move it to Not Invoiced first
   * and then cancel (n35). When Invoicing can't be asked, the write is refused, to try again.
   */
  private async assertMayLeaveInvoiced(id: string, role: string): Promise<void> {
    let allInvoiced: boolean;
    let open: boolean;
    try {
      allInvoiced = invoicedRefusal(await invoicing._internalChargeCount({ shipmentId: id })) === null;
      open = allInvoiced || (!isDetailsManager(role) && (await this.isInvoiced(id)));
    } catch (err) {
      log.warn(err, "whether all charges of the job are invoiced could not be checked", { shipmentId: id });
      throw APIError.failedPrecondition(CHARGES_UNCHECKED);
    }
    if (allInvoiced) throw APIError.failedPrecondition(INVOICED_STATUS_KEPT);
    if (open) throw APIError.permissionDenied(INVOICED_STATUS_LOCKED);
  }

  /**
   * A person's write of "Billed" (owner's decision, 23 Dec 2026): only while the job has an open invoice - billed by
   * hand without one, it left the Invoicing queue unbilled. A status sent back as it is, or carried to the other
   * direction, is no change. When Invoicing can't be asked, the write is refused, to try again.
   */
  private async assertMayBeBilled(id: string, existing: ShipmentRecord, data: Partial<NewShipmentRecord>): Promise<void> {
    if (!isBilledStatus(data.status) || isBilledStatus(existing.status)) return;
    let open: boolean;
    try {
      open = await this.isInvoiced(id);
    } catch (err) {
      log.warn(err, "whether the job is invoiced could not be checked", { shipmentId: id });
      throw APIError.failedPrecondition(BILLED_UNCHECKED);
    }
    if (!open) throw APIError.failedPrecondition(BILLED_WITHOUT_INVOICE);
  }

  /** Whether an invoice was ever issued for the job, a credited one too: its Internal Reference is then final. */
  async hasHadInvoice(id: string): Promise<boolean> {
    return (await this.everInvoicedAmong([id])).size > 0;
  }

  /** Of these shipments, those an invoice was ever issued for (hasHadInvoice): one ask for as many as the endpoint takes. */
  async everInvoicedAmong(ids: readonly string[]): Promise<Set<string>> {
    const had = new Set<string>();
    for (let i = 0; i < ids.length; i += INVOICED_ASK) {
      const { shipmentIds } = await invoicing._internalInvoicedShipments({ shipmentIds: ids.slice(i, i + INVOICED_ASK) });
      for (const id of shipmentIds) had.add(id);
    }
    return had;
  }

  /**
   * A Full Load master job's containers are its shipments' own: what a person changes of them on the shipment's page is in
   * its History too, and a number corrected there (`renumbered`, old to new) is corrected wherever the master job names
   * the container - unless another shipment still has the old one: then it is that one's. Whether Invoicing is owed it.
   */
  private async recordContainersOfFullLoad(
    tx: Tx,
    { id, companyId }: ShipmentRecord,
    masterJobId: string,
    had: readonly ContainerLine[],
    renumbered: ReadonlyMap<string, string>,
    by: { userId: string; role?: string },
  ): Promise<boolean> {
    const houses = await shipmentRepository.findByMasterJobId(masterJobId, companyId, tx);
    const rows = await containerRepository.listByShipmentIds(houses.map((h) => h.id), companyId, tx);
    const before = [...rows.filter((r) => r.shipmentId !== id), ...had.map((c) => ({ shipmentId: id, containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type }))];
    const jobNumbers = new Map(houses.map((h) => [h.id, h.jobNumber]));
    const [was, now] = [containersFromHouses(before), containersFromHouses(rows)];
    const others = new Set(rows.filter((r) => r.shipmentId !== id).map((r) => normalizeContainerNumber(r.containerNumber)));
    const renamed = new Map([...renumbered].filter(([from]) => !others.has(from)).map(([from, to]) => [to, from]));
    // One corrected into a container the master job had already is no line of its own: that one's shipments change, and the old one goes.
    const oneLine = new Map([...renamed].filter(([to]) => renumbered.has(to) || !was.some((c) => c.containerNumber === to)));
    await masterJobHistoryRepository.add(tx, { companyId, masterJobId, userId: by.userId }, containerChanges(was, now, oneLine, jobNumbers));
    return renameContainersInTurn(tx, { id: masterJobId, companyId }, renamed, by);
  }

  async softDelete(id: string, companyId: string, userId?: string, role?: string): Promise<void> {
    const existing = await shipmentRepository.getByIdForCompany(id, companyId);
    if (!existing) throw APIError.notFound("Shipment not found");
    await assertDeletableInTrucking(companyId, id);
    // A supplier invoice marked paid keeps its lines as paid (Finance → Accounts Payable): the job's costs can't go.
    const { invoiceNumbers: paid, approvedNumbers: approved } = await invoicing._internalPaidSupplierInvoices({ shipmentId: id });
    if (paid.length) {
      throw APIError.failedPrecondition(
        `This shipment's costs are on supplier invoices marked paid (${paid.join(", ")}): take the payment back on Finance → Accounts Payable first`,
      );
    }
    // Nor those of one a manager approved: it would be paid for costs that are gone.
    if (approved.length) {
      throw APIError.failedPrecondition(
        `This shipment's costs are on approved supplier invoices (${approved.join(", ")}): take the approval back on Finance → Accounts Payable first`,
      );
    }

    // The invoice check, the history line, the delete and the shipment-deleted event it owes are
    // one write turn. Invoicing takes the same turn right before it numbers an invoice of the job
    // (finalizeReference), so an invoice can't be started while the delete looks: Invoicing then
    // waits, finds the shipment gone and issues nothing. (One whose number Invoicing took just
    // before the turn and has not stored yet is not seen - Invoicing's own write, not ours.)
    // Invoicing is asked with the transaction open - the one remote call that has to be inside it
    // for that; the pool ends a transaction left waiting too long (lib/db/pool), so it is bounded.
    // The event is published once the delete is committed, and retried by the event outbox cron
    // when that fails, so the services that keep rows for the shipment always hear of it.
    const deleted = await shipmentRepository.writeTurn(id, companyId, async (tx) => {
      // As it is now: of two deletes at once the second writes nothing, and one moved meanwhile is said on the master job it is on.
      const now = await shipmentRepository.getInTurn(tx, id, companyId);
      if (!now) return null;
      // Its invoices would stay open in the queue and the customer's balance with no job.
      if (await this.isInvoiced(id)) {
        throw APIError.failedPrecondition("An invoiced shipment can't be deleted — credit its invoices first");
      }
      if (userId) {
        await shipmentAuditRepository.create(
          { companyId, shipmentId: id, userId, field: "deletedAt", oldValue: null, newValue: new Date().toISOString() },
          tx,
        );
      }
      if (now.masterJobId) {
        await masterJobHistoryRepository.add(tx, { companyId, masterJobId: now.masterJobId, userId: userId ?? null }, [{ field: MASTER_JOB_EVENTS.shipmentDeleted, subject: now.jobNumber, oldValue: null, newValue: null }]);
      }
      return (await shipmentRepository.softDeleteWithEvent(id, companyId, { userId: userId ?? "", role: role ?? "" }, tx)) ? now : null;
    });
    if (!deleted) throw APIError.notFound("Shipment not found");
    await deliverShipmentEvents(id);
    // It leaves the Co-Loading box it was in, and the sailing's history says why (Council Outlay 12, D13).
    try {
      await coLoadingSailingService.shipmentDeleted(id, companyId, userId);
    } catch (err) {
      log.warn(err, "a deleted shipment's Co-Loading link could not be taken off", { shipmentId: id });
    }
    await this.recalcCustomerRollups(existing.customerId, companyId);
    // The quote the shipment named loses it - and with its last shipment a Won it owed to one.
    await this.tellQuote(companyId, existing.salesNumber.trim());
    // It carries nothing of its master job any more; the others keep theirs until the split is processed.
    if (deleted.masterJobId) await dropSharesOfLeftShipments([deleted.masterJobId]);
  }

  // Release the house bill of lading, recording who released it and when. A release is a one-off
  // act: once stamped, the record stands - a second release is refused rather than rewriting who
  // did it. Checked again in the shipment's write turn, so of two releases at the same moment the
  // second finds the first one's stamp.
  // `person`: the person releasing (the endpoint), whose release is held to the prepayment stop
  // (lib/prepaymentStop) - a manager's reason lets an unpaid prepayment job through, recorded with the release.
  async releaseHouseBol(id: string, companyId: string, userId: string, person?: { role: string; paymentOverrideReason?: string }): Promise<ShipmentItem> {
    const existing = await shipmentRepository.getByIdForCompany(id, companyId);
    if (!existing) throw APIError.notFound("Shipment not found");
    const notReleasedYet: StillHolds = ({ houseBolRelease, status, freightMode }) => {
      if (houseBolRelease.trim()) throw APIError.failedPrecondition(`The ${houseDocument(freightMode)} was already released (${houseBolRelease.trim()})`);
      // A cancelled job releases nothing: checked here too, in the write's turn, for a cancel landing meanwhile (SHP-2326).
      if (isCancelledStatus(status)) throw APIError.failedPrecondition(CANCELLED_RELEASE);
    };
    notReleasedYet(existing);
    assertMaxChars(person?.paymentOverrideReason, 500, "The reason");
    const gate = person ? await this.releaseGate(existing, "house_bol", person.role, person.paymentOverrideReason) : null;
    const houseBolOverride = gate?.override ?? null;

    const stamp = actionStamp(await this.actorOf(userId), new Date());
    return this.update(id, companyId, { houseBolRelease: stamp }, userId, undefined, undefined, notReleasedYet, {
      ...(houseBolOverride ? { houseBolOverride } : {}),
      ...(gate?.uninvoicedUnchecked ? { history: [{ field: PREPAYMENT_UNCHECKED_FIELD, oldValue: null, newValue: PREPAYMENT_UNCHECKED_LINE }] } : {}),
    });
  }

  /**
   * Accepts the warehouse's remeasurement (lib/remeasureAccept): only recorded, since 22 Nov (owner's
   * answer) - a line in the history holding the figures before and after and the lines accepted;
   * Cargo Details' lines, Pcs, Total Weight, Total Volume and the container stay as they are.
   * `expected`: the remeasured lines as the page showed them - lines the warehouse changed meanwhile
   * are not accepted unseen.
   */
  async acceptRemeasurement(id: string, actor: { companyID: string; userID: string; role: string }, expected: string): Promise<ShipmentItem> {
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const existing = await shipmentRepository.getByIdForCompany(id, actor.companyID);
    if (!existing) throw APIError.notFound("Shipment not found");
    await this.assertMayChangeDetails(existing, actor.userID, actor.role);
    const { remeasureRows: saved } = await warehouse._internalJobSection({ companyId: actor.companyID, shipmentId: id });
    if (saved !== expected) {
      throw APIError.aborted("The warehouse changed the remeasured lines meanwhile — they are shown again; check them and accept again");
    }
    let remeasured: RemeasuredLine[];
    try {
      remeasured = parseRemeasuredLines(saved);
    } catch (e) {
      throw APIError.failedPrecondition(e instanceof Error ? e.message : "The remeasured lines cannot be read");
    }
    // Recorded only (owner's answer 22 Nov): Cargo Details' lines, the shipment's Colli, Total Weight and Total
    // Volume and its container stay as they are. The same lines twice (a stale page, a second person) would
    // record a second acceptance and bring back a Costs note already checked (council finding m8): asked
    // here for a quick answer, and again in the write turn below.
    const lastAccepted = async () => (await shipmentAuditRepository.listByShipmentId(id, actor.companyID, [REMEASURE_ACCEPTED], 1))[0]?.newValue ?? null;
    if (alreadyAccepted(saved, await lastAccepted())) throw APIError.failedPrecondition(ALREADY_ACCEPTED);
    // What the shipment holds: its cargo lines' totals, a figure they lack from its typed totals - its Pcs as
    // it shows (a container's first), as Inform Operations and Cargo Details compare it - against the
    // remeasured figures: the history entry the Remeasured by Warehouse tile, Alerts, Shipments → Managers
    // and Costs Breakdown read.
    const read = await this.cargoDetailsOf(id, actor.companyID);
    const items = (await cargoItemRepository.listByShipmentId(id, actor.companyID)).map(toCargoItemLine);
    const before = dimensionFiguresFilled(shownCargo(existing, { containers: read.containers, items, dimensions: [...read.lines] }));
    const after = roundedFigures(exactFiguresOf(remeasured));
    await shipmentRepository.writeTurn(id, actor.companyID, async (tx) => {
      // A delete that had the turn first: no acceptance is recorded on a deleted job (review of system-23).
      if (!(await shipmentRepository.getInTurn(tx, id, actor.companyID))) throw APIError.notFound("Shipment not found");
      // Another Accept of these lines that had its turn before this one: that they were accepted is what to say.
      if (alreadyAccepted(saved, await lastAccepted())) throw APIError.failedPrecondition(ALREADY_ACCEPTED);
      await shipmentAuditRepository.create(
        { companyId: actor.companyID, shipmentId: id, userId: actor.userID, field: REMEASURE_ACCEPTED, oldValue: JSON.stringify(before), newValue: JSON.stringify({ ...after, lines: saved }) },
        tx,
      );
    });
    return (await this.getById(id, actor.companyID))!;
  }

  /**
   * Document Reading's House B/L figures on the shipment (C4). `expected`: the figures as the caller read
   * them - figures saved meanwhile are not written over. An empty value clears them. Who may change the
   * shipment's details; one history line per change.
   */
  async setHouseBlFigures(id: string, actor: { companyID: string; userID: string; role: string }, value: string, expected: string): Promise<string> {
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const existing = await shipmentRepository.getByIdForCompany(id, actor.companyID);
    if (!existing) throw APIError.notFound("Shipment not found");
    await this.assertMayChangeDetails(existing, actor.userID, actor.role);
    checkHouseBlFigures(value);
    await shipmentRepository.writeTurn(id, actor.companyID, async (tx) => {
      const current = await shipmentRepository.getInTurn(tx, id, actor.companyID);
      if (!current) throw APIError.notFound("Shipment not found");
      if (current.houseBlFigures !== expected) {
        throw APIError.aborted("Changed meanwhile: Bill Of Lading details — someone else saved this. Reload to see the latest and save again.");
      }
      if (current.houseBlFigures === value) return;
      await shipmentRepository.setHouseBlFiguresInTurn(tx, id, actor.companyID, value);
      await shipmentAuditRepository.create(
        { companyId: actor.companyID, shipmentId: id, userId: actor.userID, field: "houseBlFigures", oldValue: current.houseBlFigures || null, newValue: value || null },
        tx,
      );
    });
    return value;
  }

  // The shipment's containers and cargo dimension lines as Cargo Details shows them (getById), read
  // in `tx` when given: what an acceptance's figures before are worked out on, and what a save of
  // Cargo Details' lines is held to in its write turn (expectedCargoDimensions).
  private async cargoDetailsOf(id: string, companyId: string, tx?: Tx): Promise<CargoDetailsRead> {
    const containers = (await containerRepository.listByShipmentId(id, companyId, tx)).map(toContainerLine);
    const lines = (await cargoDimensionRepository.listByShipmentId(id, companyId, tx)).map(toCargoDimensionLine);
    return { containers, lines: withOnlyContainer(lines, containers.map((c) => c.id)) };
  }

  /**
   * Who may mark Costs Breakdown's quantities checked after an acceptance (council finding m9,
   * K6): who may change the shipment's details - Handled By, Holiday Cover, a manager - and
   * Invoicing, who bills the quantities. The app has no Invoicing role: an Invoicing user is one
   * whose department (Settings → Users) is Invoicing's (lib/shipmentEditRule isInvoicingDepartment).
   */
  private async mayCheckRemeasureCosts(shipment: { personInCharge: string; holidayCover: string }, actor: { userID: string; role: string }): Promise<boolean> {
    return (await this.mayChangeDetails(shipment, actor.userID, actor.role)) || (await this.inInvoicingDepartment(actor.userID));
  }

  // Whether the user sits in an Invoicing department; not, when auth can't be asked.
  private async inInvoicingDepartment(userId: string): Promise<boolean> {
    try {
      const { users } = await auth.usersList();
      const departmentId = users.find((u) => u.id === userId)?.departmentId;
      if (!departmentId) return false;
      const { departments } = await auth.departmentList();
      return isInvoicingDepartment(departments.find((d) => d.id === departmentId)?.name);
    } catch (err) {
      log.warn(err, "the user's department could not be read");
      return false;
    }
  }

  /**
   * The shipment's last accepted remeasurement: when, by whom, the figures before and after, whether
   * the job has an open invoice, and when Costs Breakdown's quantities were last marked checked
   * after it. Null when none was accepted. `viewer`: who reads it, told whether they may mark the
   * quantities checked (none: not).
   */
  async remeasureAcceptance(id: string, companyId: string, viewer?: { userID: string; role: string }): Promise<RemeasureAcceptance | null> {
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const existing = await shipmentRepository.getByIdForCompany(id, companyId);
    if (!existing) throw APIError.notFound("Shipment not found");
    const [accepted] = await shipmentAuditRepository.listByShipmentId(id, companyId, [REMEASURE_ACCEPTED], 1);
    if (!accepted) return null;
    const [checked] = await shipmentAuditRepository.listByShipmentId(id, companyId, [REMEASURE_COSTS_CHECKED], 1);
    // A check names the acceptance it was made for (its new value, markRemeasureCostsChecked), so
    // one made for an earlier acceptance never counts for a later one, whenever it was written.
    const costsChecked = checked && checked.newValue === iso(accepted.changedAt) ? checked : null;
    const names = await userNamesOf([accepted.userId, costsChecked?.userId]);
    return {
      acceptedAt: iso(accepted.changedAt)!,
      acceptedBy: names.get(accepted.userId) ?? "",
      before: readFigures(accepted.oldValue),
      after: readFigures(accepted.newValue),
      lines: acceptedLinesOf(accepted.newValue),
      freightMode: existing.freightMode,
      loadType: existing.loadType,
      // Invoicing down says nothing about the acceptance (mock test council n18): read as not
      // invoiced rather than failing - after an Accept that was saved, "Not accepted" would be said.
      invoiced: await this.isInvoiced(id).catch((err: unknown) => {
        log.warn(err, "whether the job is invoiced could not be read for its remeasurement", { shipmentId: id });
        return false;
      }),
      costsCheckedAt: costsChecked ? iso(costsChecked.changedAt)! : null,
      costsCheckedBy: costsChecked ? (names.get(costsChecked.userId) ?? "") : null,
      mayCheckCosts: viewer ? await this.mayCheckRemeasureCosts(existing, viewer) : false,
    };
  }

  /**
   * Costs Breakdown: the quantities were checked after the last accepted remeasurement. `acceptedAt`: the
   * acceptance the page shows (its acceptedAt) - a page left open while a newer remeasurement was accepted
   * would else put away the warning of one nobody looked at (mock test S20-079). Left out (an older page),
   * the newest is taken.
   */
  async markRemeasureCostsChecked(id: string, actor: { companyID: string; userID: string; role: string }, acceptedAt?: string): Promise<RemeasureAcceptance | null> {
    if (!isUuid(id)) throw APIError.notFound("Shipment not found");
    const existing = await shipmentRepository.getByIdForCompany(id, actor.companyID);
    if (!existing) throw APIError.notFound("Shipment not found");
    if (!(await this.mayCheckRemeasureCosts(existing, actor))) throw APIError.permissionDenied(COSTS_CHECK_REFUSAL);
    const [accepted] = await shipmentAuditRepository.listByShipmentId(id, actor.companyID, [REMEASURE_ACCEPTED], 1);
    if (!accepted) throw APIError.failedPrecondition("No remeasurement was accepted on this shipment");
    const newest = iso(accepted.changedAt);
    if (acceptedAt !== undefined && acceptedAt !== newest && Date.parse(acceptedAt) !== Date.parse(newest ?? "")) {
      throw APIError.failedPrecondition("A newer remeasurement was accepted: reload to see it");
    }
    await shipmentAuditRepository.create({ companyId: actor.companyID, shipmentId: id, userId: actor.userID, field: REMEASURE_COSTS_CHECKED, oldValue: null, newValue: iso(accepted.changedAt) });
    return this.remeasureAcceptance(id, actor.companyID, actor);
  }

  // Invoicing's word on whether the job is paid, for the prepayment stop; null when it can't be asked. It
  // also says when the work not yet invoiced could not be held against the customer's terms
  // (prepaymentUninvoicedUnchecked): the release then goes through, with a line saying so (releaseGate).
  private async paymentCheck(shipmentId: string): Promise<(PaymentCheck & { prepaymentUninvoicedUnchecked?: boolean }) | null> {
    try {
      return await invoicing._internalReleaseCheck({ shipmentId });
    } catch (err) {
      log.warn(err, "whether the job is paid not checked for its release", { shipmentId });
      return null;
    }
  }

  /**
   * Why the prepayment stop refuses a user's release of this kind right now, or null when it does not: what a
   * request to a manager is asked against (releaseRequest.service) - a job the stop does not hold needs none.
   * Every release is held also while nothing of a prepayment customer's job is priced (mock test 4333; the House
   * BoL since the owner's decision of 23 Dec 2026), so it can be asked for then too.
   */
  async prepaymentRefusal(shipmentId: string, kind: ReleaseKind, customerId: string | null, freightMode?: string | null): Promise<string | null> {
    const check = await heldForTerms(await this.paymentCheck(shipmentId), () => this.onPrepayment(customerId));
    const verdict = prepaymentStop(kind, check, "user", undefined, freightMode);
    return "refusal" in verdict ? verdict.refusal : null;
  }

  // As the gate asks it (warehouse services/releasePayment gateReleaseVerdict): a job with no customer is not
  // held, one whose customer's terms could not be read (null) is, as not checked.
  private async onPrepayment(customerId: string | null): Promise<boolean | null> {
    if (!customerId) return false;
    try {
      const { customers: [customer] = [] } = await customers._internalCustomerReceivableFacts({ ids: [customerId] });
      return isPrepaymentTerms(customer?.paymentTerms);
    } catch (err) {
      log.warn(err, "the customer's payment terms could not be read for a release", { customerId });
      return null;
    }
  }

  // The prepayment stop of a person's release (lib/prepaymentStop): throws its refusal, else gives the override
  // to record with the release (null when there is none to record) - a manager's own, by their reason, or the
  // one a request a manager approved stands for (lib/releaseRequest): a pass, looked for only when the stop
  // would refuse, so a manager's direct override and a job that is paid never touch it. `uninvoicedUnchecked`: the
  // work not yet invoiced could not be checked (mock test council P10) - the release goes through, and its write
  // records PREPAYMENT_UNCHECKED_LINE in the job's history.
  private async releaseGate(
    { id: shipmentId, companyId, customerId, freightMode }: Pick<ShipmentRecord, "id" | "companyId" | "customerId" | "freightMode">,
    kind: ReleaseKind,
    role: string,
    reason: string | undefined,
  ): Promise<{ override: ReleaseOverride | null; uninvoicedUnchecked: boolean }> {
    const check = await heldForTerms(await this.paymentCheck(shipmentId), () => this.onPrepayment(customerId));
    const uninvoicedUnchecked = check?.prepaymentUninvoicedUnchecked === true;
    const verdict = prepaymentStop(kind, check, role, reason, freightMode);
    if (!("refusal" in verdict)) return { override: verdict.override, uninvoicedUnchecked };
    const pass = await this.releasePass(shipmentId, companyId, kind);
    if (!pass) throw APIError.failedPrecondition(verdict.refusal);
    return { override: passOverride(check, pass, verdict.refusal), uninvoicedUnchecked };
  }

  // The approved request that lets this release through now, with the reason it is recorded with; null when
  // there is none - or it could not be read: the stop then refuses as it would without one.
  private async releasePass(shipmentId: string, companyId: string, kind: ReleaseKind): Promise<{ requestId: string; reason: string } | null> {
    try {
      const pass = await shipmentReleaseRequestRepository.usablePass(companyId, shipmentId, WHAT_OF_KIND[kind], passDecidedSince(new Date()));
      return pass ? { requestId: pass.id, reason: approvedReason(pass, pass.decidedByName, pass.comment) } : null;
    } catch (err) {
      log.warn(err, "the approved release requests of the job could not be read", { shipmentId });
      return null;
    }
  }

  // The record of a release of an unpaid prepayment job that was let through, in the release's own turn: the
  // override row, a line in the shipment's history and a note on its Tracking tab. Let through by an approved
  // request, that request is marked used here first - once: used or gone meanwhile (two releases at one moment,
  // the pass run out), the stop refuses after all and the turn writes nothing. The row names the one releasing
  // as who did it (`by`); the manager who allowed it is named in the reason.
  private async recordOverride(tx: Tx, shipment: ShipmentRecord, kind: ReleaseKind, override: ReleaseOverride, userId: string, by: string): Promise<void> {
    const { companyId, id: shipmentId } = shipment;
    if (override.pass) {
      const now = new Date();
      const used = await shipmentReleaseRequestRepository.use(tx, override.pass.requestId, companyId, { usedAt: now, usedById: userId, usedByName: by }, passDecidedSince(now));
      if (!used) throw APIError.failedPrecondition(override.pass.refusal);
    }
    await shipmentReleaseOverrideRepository.create(tx, {
      companyId,
      shipmentId,
      kind,
      reason: override.reason,
      invoices: override.invoices,
      checked: override.checked,
      byUserId: userId,
      by,
    });
    const line = overrideLine(kind, override, shipment.freightMode);
    await shipmentAuditRepository.create({ companyId, shipmentId, userId, field: "paymentOverride", oldValue: null, newValue: line }, tx);
    await shipmentTrackingEventRepository.add({ companyId, shipmentId, kind: "note", occurredOn: businessDay(new Date()), source: "user", recordedById: userId, note: line }, tx);
  }

  /** The company's live jobs linked to a customer, not Cancelled, with the dates that choose their rates. */
  async customerJobs(companyId: string): Promise<CustomerJob[]> {
    return shipmentRepository.customerJobs(companyId);
  }

  /** Of these ids, the company's live jobs with the dates that choose their rates; what is no id is kept from SQL. */
  async jobDates(companyId: string, ids: string[]): Promise<JobDates[]> {
    return shipmentRepository.jobDates(companyId, [...new Set(ids.filter(isUuid))]);
  }

  /** The customer's open jobs - live, not Cancelled - newest first, at most MAX_OPEN_JOBS (`capped` when there are more). */
  async openJobIdsOfCustomer(companyId: string, customerId: string): Promise<{ shipmentIds: string[]; capped: boolean }> {
    // What is not an id names no customer, and is kept from SQL.
    if (!isUuid(customerId)) return { shipmentIds: [], capped: false };
    const ids = await shipmentRepository.openJobIdsOfCustomer(companyId, customerId, MAX_OPEN_JOBS + 1);
    return { shipmentIds: ids.slice(0, MAX_OPEN_JOBS), capped: ids.length > MAX_OPEN_JOBS };
  }

  /**
   * The backfill after people became users picked by e-mail (owner decision, 26 Oct 2026): a name
   * typed into the company's live shipments before - in a person field or in the Created By,
   * Approved By or House BoL Release stamp - becomes the e-mail of the one user it fits. A name
   * that fits nobody or more than one user stays and is reported. Running it again changes
   * nothing more. No history lines: the values mean the same person as before.
   */
  async normalizePeople(companyId: string): Promise<PeopleNormalizeResult> {
    const users = await companyUsers();
    const plan = planPeopleNormalize(await shipmentRepository.peopleOf(companyId), users);
    const changed = await shipmentRepository.rewritePeople(companyId, plan.rewrites);
    return { checked: plan.checked, changed, unmatched: plan.unmatched };
  }

  /**
   * The one-off rename after references got the letters of their freight mode (owner decision,
   * 3 Nov 2026): each live shipment of the company takes the letters of its Freight Mode and Load
   * Type, the number kept - except one whose reference is final: Invoicing has taken it for an
   * invoice number, the job is marked Invoiced, it has a Booking Number (Q33), or an invoice was
   * issued for it before the shipment kept its own flag. Invoicing is asked a few shipments at a time, right before they are renamed;
   * each rename is worked out again under the shipment's write turn, from the row as it is then.
   * Each rename is audited as the user who ran it; the quote and Trucking's consignments follow (the
   * warehouse keeps the reference it copied). Safe to run again.
   */
  async normalizeReferences(companyId: string, userId: string): Promise<ReferenceNormalizeResult> {
    const rows = await shipmentRepository.referencesOf(companyId);
    const needLetters = (row: ShipmentReference) => jobNumberFor(row.jobNumber, row.freightMode, row.loadType) !== row.jobNumber;
    const keptInvoiced: string[] = [];
    const wanted: ShipmentReference[] = [];
    for (const row of rows.filter(needLetters)) {
      if (referenceIsFinal(row)) keptInvoiced.push(row.jobNumber);
      else wanted.push(row);
    }
    const quotesToTell = new Set<string>();
    const renamedIds: string[] = [];
    for (let i = 0; i < wanted.length; i += NORMALIZE_CHUNK) {
      const chunk = wanted.slice(i, i + NORMALIZE_CHUNK);
      const { shipmentIds } = await invoicing._internalInvoicedShipments({ shipmentIds: chunk.map((row) => row.id) });
      const invoiced = new Set(shipmentIds);
      for (const row of chunk) {
        if (invoiced.has(row.id)) {
          keptInvoiced.push(row.jobNumber);
          continue;
        }
        // Worked out again from the row under its write turn: whatever was written since the read wins.
        const outcome = await shipmentRepository.writeTurn(row.id, companyId, async (tx): Promise<{ kept: string } | { renamed: ShipmentRecord } | null> => {
          const current = await shipmentRepository.referenceInTurn(tx, row.id, companyId);
          if (!current || !needLetters(current)) return null;
          if (referenceIsFinal(current)) return { kept: current.jobNumber };
          const done = await this.renameInTurn(tx, companyId, userId, current, jobNumberFor(current.jobNumber, current.freightMode, current.loadType));
          return done ? { renamed: done } : null;
        });
        if (!outcome) continue;
        if ("kept" in outcome) {
          keptInvoiced.push(outcome.kept);
          continue;
        }
        renamedIds.push(row.id);
        const salesNumber = outcome.renamed.salesNumber.trim();
        if (salesNumber) quotesToTell.add(salesNumber);
      }
    }
    for (const salesNumber of quotesToTell) await this.tellQuote(companyId, salesNumber);
    // Trucking's consignments of the renamed jobs follow their numbers (owed in each rename's turn). Only these
    // jobs' rows are sent here, not other companies' due ones: those are the cron's. Never throws.
    for (const id of renamedIds) await deliverShipmentPushes(id);
    return { checked: rows.length, renamed: renamedIds.length, keptInvoiced };
  }

  // A shipment on a master job keeps its filling (lib/masterJobKind): its Load Type is the master
  // job's, so a CZLCL job on a CZCONSOL master can't become Full Load while it is there. A Load Type
  // cleared, or one the master job has, goes through - the master job's own save writes its Load Type
  // onto its houses this way.
  private async assertLoadTypeFitsMasterJob(existing: ShipmentRecord, shipmentData: Partial<NewShipmentRecord>, tx?: Tx): Promise<void> {
    if (!("loadType" in shipmentData) || !existing.masterJobId) return;
    const next = shipmentData.loadType ?? null;
    if ((next ?? "").trim().toLowerCase() === (existing.loadType ?? "").trim().toLowerCase()) return;
    const on = await this.masterJobAround(existing, tx);
    if (!on) return;
    const { masterJob, others } = on;
    const problem = houseLoadTypeProblem({ jobNumber: existing.jobNumber, loadType: next }, masterJob, others);
    if (problem) throw APIError.failedPrecondition(problem);
  }

  // A shipment on a master job keeps the master job's freight mode (lib/masterJobKind houseModeProblem):
  // a sea LCL job on a master job of sea shipments can't become rail while it is there. A cancelled one
  // set going again must fit too (reviveModeProblem).
  private async assertModeFitsMasterJob(existing: ShipmentRecord, shipmentData: Partial<NewShipmentRecord>, tx?: Tx): Promise<void> {
    if (!existing.masterJobId) return;
    const next = "freightMode" in shipmentData ? (shipmentData.freightMode ?? null) : existing.freightMode;
    const changed = (next ?? "").trim().toLowerCase() !== (existing.freightMode ?? "").trim().toLowerCase();
    // A cancelled shipment set going again: its mode counts again, and the master job may be of another by now.
    const revived = (existing.status ?? "").trim() === CANCELLED_STATUS && "status" in shipmentData && (shipmentData.status ?? "").trim() !== CANCELLED_STATUS;
    if (!changed && !revived) return;
    const on = await this.masterJobAround(existing, tx);
    if (!on) return;
    const { masterJob, others } = on;
    const house = { jobNumber: existing.jobNumber, loadType: existing.loadType, freightMode: next };
    const problem = (changed ? houseModeProblem(house, masterJob, others) : null) ?? (revived ? reviveModeProblem(house, masterJob, others) : null);
    if (problem) throw APIError.failedPrecondition(problem);
  }

  /** The master job a shipment is on and the other shipments on it - in `tx`, which holds them, when given; null for none. */
  private async masterJobAround(shipment: ShipmentRecord, tx?: Tx): Promise<{ masterJob: MasterJobRecord; others: ShipmentRecord[] } | null> {
    if (!shipment.masterJobId) return null;
    const { companyId } = shipment;
    const masterJob = tx ? await masterJobRepository.lockLive(tx, shipment.masterJobId, companyId) : await masterJobRepository.getByIdForCompany(shipment.masterJobId, companyId);
    if (!masterJob) return null;
    const houses = tx ? await shipmentRepository.findByMasterJobId(masterJob.id, companyId, tx) : await shipmentRepository.findByMasterJobId(masterJob.id, companyId);
    return { masterJob, others: houses.filter((h) => h.id !== shipment.id) };
  }

  /**
   * In the shipment's write turn, with the new master job held (masterJobRepository.turn): puts it on this master job,
   * or takes it off its own (null), with a line in its history by `userId` of the one it was on and the one it is on now.
   * The checklist ticks the old one's filings made go with it.
   */
  async setMasterJobInTurn(tx: Tx, shipment: Pick<ShipmentRecord, "masterJobId" | "jobNumber"> & TickedShipment, to: Pick<MasterJobRecord, "id" | "mczNumber"> | null, userId: string): Promise<void> {
    if ((shipment.masterJobId ?? null) === (to?.id ?? null)) return;
    const { id, companyId } = shipment;
    const from = shipment.masterJobId ? ((await masterJobRepository.mczNumbersByIds([shipment.masterJobId], companyId, tx)).get(shipment.masterJobId) ?? null) : null;
    await shipmentRepository.updateForCompany(id, companyId, { masterJobId: to?.id ?? null }, tx);
    await coLoadingSailingRepository.forgetLeftBehind(tx, id, companyId);
    await shipmentAuditRepository.create({ companyId, shipmentId: id, userId, field: "masterJobMczNumber", oldValue: from, newValue: to?.mczNumber ?? null }, tx);
    const line = { subject: shipment.jobNumber, oldValue: null, newValue: null };
    if (shipment.masterJobId) {
      await reopenTicksOfLeft(tx, shipment.masterJobId, from ?? "", shipment, userId);
      await masterJobHistoryRepository.add(tx, { companyId, masterJobId: shipment.masterJobId, userId }, [{ ...line, field: MASTER_JOB_EVENTS.shipmentOff, newValue: to && `Moved to ${to.mczNumber}` }]);
    }
    if (to) await masterJobHistoryRepository.add(tx, { companyId, masterJobId: to.id, userId }, [{ ...line, field: MASTER_JOB_EVENTS.shipmentOn, newValue: from && `From ${from}` }]);
  }
}

export const shipmentService = new ShipmentService();
