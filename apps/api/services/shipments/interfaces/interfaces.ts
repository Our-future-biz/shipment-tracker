import type { MaxLen } from "encore.dev/validate";
import type { CockpitTag } from "../../../lib/cockpit";
import type { ScreenedParty } from "../lib/coLoadingScreening";

// The detail lines' MaxLens are bounds, not format rules: the columns are text and older rows
// were never checked, so each sits well above any real value a client echoes back.

/** Customs priority of a shipment. */
export type CustomsPriority = "Standard" | "Urgent";
/** Manual override of a Customs "received" tick: "" follows the uploads. */
export type CustomsReceivedOverride = "" | "yes" | "no";
/** Customs review of a document: "" while pending. */
export type AttachmentCustomsStatus = "" | "approved" | "declined";

export interface ContainerLine {
  // Stable row id. Present on reads; clients echo it back on updates so cargo
  // lines keep pointing at the same container. A brand-new row either has none or
  // brings a UUID the client made for it, which the stored row keeps.
  id?: string & MaxLen<100>;
  containerNumber: string & MaxLen<200>;
  sealNumber: string & MaxLen<500>;
  type: string & MaxLen<200>;
  // Derived from type on the server (20' → 1, 40' → 2); client values are ignored.
  teu: string & MaxLen<200>;
  packages: string & MaxLen<200>;
  packageType: string & MaxLen<200>;
  grossWeight: string & MaxLen<200>;
  volume: string & MaxLen<200>;
}

// A goods line of the Cargo Description card. No volume by design — volume only
// exists on dimension lines. containerId is null for containerless cargo (LCL/air).
export interface CargoItemLine {
  containerId?: (string & MaxLen<100>) | null;
  cargoDescription: string & MaxLen<10000>;
  hsCode: string & MaxLen<200>;
  pieces: string & MaxLen<200>;
  packageType: string & MaxLen<200>;
  grossWeight: string & MaxLen<200>;
  commercialInvoiceValue: string & MaxLen<200>;
  currency: string & MaxLen<200>;
}

// A dimension line of the Cargo Dimensions card: `pieces` identical pieces of
// L×W×H (cm) and weightPerPcKg each. Volume per piece is derived, never stored.
export interface CargoDimensionLine {
  containerId?: (string & MaxLen<100>) | null;
  pieces: string & MaxLen<200>;
  lengthCm: string & MaxLen<200>;
  widthCm: string & MaxLen<200>;
  heightCm: string & MaxLen<200>;
  /** The unit the sizes were typed in. lengthCm / widthCm / heightCm are always cm; this
   * only says how to show and edit them. Absent means "cm". */
  dimensionUnit?: DimensionUnit;
  weightPerPcKg: string & MaxLen<200>;
  /** m³ of one piece as typed, for a line whose length, width and height are not all known;
   * with all three the volume is worked out from them and this is "". Absent on a write means "". */
  volumePerPcM3?: string & MaxLen<200>;
  packageType: string & MaxLen<200>;
  stackable: string & MaxLen<200>;
  // Road freight. Optional on writes: a line sent without them is stored without them.
  palletType?: PalletType | null;
  /** ADR: UN number, four digits ("UN 1203" is stored as "1203"). */
  adrUn?: (string & MaxLen<200>) | null;
  /** ADR class, e.g. "3" or "2.1". */
  adrClass?: (string & MaxLen<200>) | null;
  adrPackingGroup?: AdrPackingGroup | null;
  adrLimitedQuantity?: boolean;
}

export type DimensionUnit = "cm" | "in";

export type PalletType = "EUR" | "INDUSTRIAL" | "HALF" | "QUARTER" | "OTHER";
export type AdrPackingGroup = "I" | "II" | "III";

// One commercial invoice of the shipment (the Commercial Invoice pop-up).
export interface CommercialInvoiceLine {
  invoiceNumber: string & MaxLen<200>;
  value: string & MaxLen<200>;
  currency: string & MaxLen<200>;
}

/** A request to replace a document customs has approved, as the screens show it. */
export interface DocumentChangeRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  customer: string;
  attachmentId: string;
  /** The approved document as it was when asked. */
  fileName: string;
  documentType: string;
  fileUrl: string;
  newFileName: string;
  newFileSize: number;
  /** The new file's link, only while the request waits. */
  newFileUrl: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  comment: string;
  answerSeenAt: string | null;
}

/** Customs' verdict on a document, as the bell of the shipment's people shows it. */
export interface CustomsVerdictNotice {
  /** The document's. */
  id: string;
  shipmentId: string;
  jobNumber: string;
  fileName: string;
  documentType: string;
  status: "approved" | "declined";
  /** Declined: the reason. */
  note: string;
  reviewedAt: string;
  /** Who gave it, by display name (the e-mail for a user with none), for reading only: a name is no identity. "" when the user is unknown. */
  reviewedByName: string;
  /** Given since this user last opened the shipment's Alerts. */
  unread: boolean;
}

/** A request to change a shipment's chosen Customs Office, as the screens show it. */
export interface CustomsOfficeRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  customer: string;
  fromOffice: string;
  toOffice: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  comment: string;
  answerSeenAt: string | null;
}

export interface ShipmentItem extends ShipmentStep6Fields {
  id: string;
  jobNumber: string;
  shipper: string;
  consignee: string;
  personalReference: string;
  containerNumber: string;
  sealNumber: string;
  typeOfPackages: string;
  serviceName: string;
  invoicingStatus: string;
  bookingNumber: string;
  loadType: string;
  shippingLine: string;
  /** The SCAC of the carrier shippingLine names; "" when it names none we know. */
  carrierCode: string;
  pol: string;
  pod: string;
  destination: string;
  hsCode: string;
  cargoDescription: string;
  dangerous: string;
  outOfGauge: string;
  temperatureControlled: string;
  houseBolNumber: string;
  masterBolNumber: string;
  houseBolType: string;
  houseBolRelease: string;
  masterBolType: string;
  vessel: string;
  voyage: string;
  pcs: string;
  totalWeightTons: string | null;
  totalVolumeCbm: string | null;
  cargoOrigin: string;
  countryCode: string;
  origin: string;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  actualDeparture: string | null;
  actualArrival: string | null;
  tradeDirection: string;
  agent: string;
  incotermOrigin: string;
  incotermDestination: string;
  commercialInvoiceValue: string | null;
  status: string;
  customsStatus: string;
  masterJobId: string | null;
  masterJobMczNumber: string | null;
  /** The carrier's release, from the master job the shipment is on; null on none. The shipment's own dates are its own release. */
  masterJobRelease: CarrierRelease | null;
  /** What happened last ("Arrived 20.10.2026 · Warehouse"); "" when nothing has yet. */
  lastEvent: string;
  /** On the Shipments list only: the Co-Loading sailing the job is on ("WEEK 51", "MSC Anna 445W"); null when on none. */
  sailing?: { id: string; serviceId: string; name: string } | null;
  /**
   * The parties' sanctions screening (Test Council S2-Q2), on the list of the shipments on no sailing only (`sailing`
   * "none": what Link shipments offers), so the picker needs no second request. Left out on every other list.
   */
  screening?: ShipmentPartiesScreening;

  // Meta
  shipmentsDate: string | null;
  department: string;
  personInCharge: string;
  holidayCover: string;

  // Customer
  customerId: string | null;
  shipperId: string | null;
  consigneeId: string | null;
  /** The Agent as picked from the Customer Database; null for a typed name. */
  agentId: string | null;
  /** The party customs clears the shipment for. */
  principalPartyId: string | null;
  principalParty: string;
  customer: string;
  customerPic: string;
  /** The Customer Database contact the Customer's PIC is; null for none (or an old name not linked yet). */
  customerPicContactId: string | null;
  customerReference: string;

  // Commercial parties
  pickupAddress: string;
  deliveryAddress: string;
  /** Customer Database site the cargo is picked up from. */
  pickupSiteId: string | null;
  /** Normalised: five digits for CZ. */
  pickupPostcode: string | null;
  /** ISO 3166 alpha-2, e.g. "CZ". */
  pickupCountry: string | null;
  /** Customer Database site the cargo is delivered to. */
  deliverySiteId: string | null;
  deliveryPostcode: string | null;
  deliveryCountry: string | null;
  shipperContact: string;
  consigneeContact: string;
  /** The contact of the shipper's customer the Contact is; null for a typed name of somebody else. */
  shipperContactId: string | null;
  /** The contact of the consignee's customer the Contact is; null for a typed name of somebody else. */
  consigneeContactId: string | null;
  /** The contact of the Agent the Agent's Contact is; null for a typed name of somebody else. */
  agentPicContactId: string | null;
  shipperOpeningFrom: string;
  shipperOpeningTo: string;
  consigneeOpeningFrom: string;
  consigneeOpeningTo: string;
  /** Who to call at delivery: the telephone beside the consignee's Contact. */
  deliveryPhone: string;
  /** The delivery time window and unloading notes. */
  deliveryNotes: string;

  // Status / mode
  freeComments: string;
  freightPayableAt: string;
  hub: string;
  cfs: string;
  freightMode: string;

  // Agent
  agentPic: string;
  serviceType: string;

  // Insurance
  insurance: string;

  // Dates
  cargoReadinessDate: string | null;
  pickupDate: string | null;
  pickupTime: string;
  closingDate: string | null;
  vgmClosing: string | null;
  siClosing: string | null;
  /** Times of the closings and deadlines, "HH:MM"; "" = the date only */
  closingTime: string;
  vgmClosingTime: string;
  siClosingTime: string;
  /** AMS / ISF filing deadlines as the carrier gives them (null: 4 working days before ETD counts) */
  amsDeadline: string | null;
  amsDeadlineTime: string;
  isfDeadline: string | null;
  isfDeadlineTime: string;
  etaWarehouse: string | null;
  warehouseReceivedDate: string | null;
  warehouseReleasedDate: string | null;
  warehouseReference: string;
  /** The Colli, kg and m³ of the shipment's own House B/L as Document Reading read them (JSON); "" until read. */
  houseBlFigures: string;
  plateNumber: string;
  /** The License Plates entered in the Pick-up tab (kept by the warehouse service), comma-separated; read-only here. */
  licensePlate: string;
  plannedDeliveryDate: string | null;
  /** When a road job was delivered (written by Trucking when the delivery is stamped). */
  actualDeliveryDate: string | null;
  plannedDeliveryTime: string;

  // Commercial
  commercialInvoice: string;
  creditCheck: string;
  approvedBy: string;
  bookingConfirmation: string;
  customsProcedure: string;
  /** The office of a T1 procedure, its code and name as one text; "" under any other procedure. */
  customsOffice: string;
  customsPriority: CustomsPriority;
  /** Deadline of an Urgent shipment, "YYYY-MM-DD HH:mm"; "" for Standard. */
  customsDeadline: string;
  /** Customs Movement Reference Number. */
  mrn: string;
  /** Manual override of the Customs "received" ticks. */
  csRecvInvoice: CustomsReceivedOverride;
  csRecvPacking: CustomsReceivedOverride;
  /** Business document types present on the shipment (Invoice, Packing list, …), and the booking confirmation of its master job; one customs declined is not. */
  documentTypes: string[];
  equipmentDelivery: string;
  releaseReference: string;
  releaseDepot: string;
  redeliveryReference: string;
  redeliveryDepot: string;
  equipmentDeliveryDate: string | null;
  /** "HH:MM"; "" = the date only */
  equipmentDeliveryTime: string;
  supplierPic: string;

  // Compliance
  vgm: string;
  shippingInstructions: string;
  ams: string;
  isf: string;
  bolDraft: string;

  // Switch BoL
  switchBol: string;
  switchBolApprovedBy: string;
  switchBolNumber: string;

  // Containers (4 sets)
  containerCount1: string;
  containerLength1: string;
  containerType1: string;
  containerCount2: string;
  containerLength2: string;
  containerType2: string;
  containerCount3: string;
  containerLength3: string;
  containerType3: string;
  containerCount4: string;
  containerLength4: string;
  containerType4: string;

  // Container / cargo detail rows (own tables, ordered by position)
  containers: ContainerLine[] | null;
  cargoItems: CargoItemLine[] | null;
  cargoDimensions: CargoDimensionLine[] | null;
  commercialInvoices: CommercialInvoiceLine[] | null;
  /**
   * Booked Dimensions (owner's answer 22 Nov): the package lines of the quote the shipment was made from,
   * copied by the server and never edited (lib/bookedDimensions); none for a shipment not made from one.
   * Cargo Details holds its Dimensions against them.
   */
  bookedDimensions: CargoDimensionLine[];
  /** Made from a quote that named its Co-Loading sailing and not put on it: why, in words; "" for none. Written by the server. */
  quotedSailingNote?: string;

  // Read-only projections computed from the rows above (never stored).
  // containerNumber/sealNumber/pcs/typeOfPackages/hsCode/cargoDescription are
  // also overridden with computed values when detail rows exist.
  containerTypeSummary: string; // e.g. "2× 40' HC, 1× 20' GP"
  totalTeu: string;
  totalGrossWeightKg: string;
  totalVolumeM3: string;
  civByCurrency: string; // the commercial invoices' values per currency, e.g. "12 500 USD, 3 000 EUR"

  // Quote
  salesNumber: string;
  selling: string;
  buying: string;
  quoteValidity: string;
  validityStatus: string;
  salesPerson: string;

  // Claim
  /** Yes | No — derived from the shipment's claims. */
  claim: string;

  // Other
  createdBy: string;

  createdAt: string;
  updatedAt: string;
}

/** The carrier's release of a Master B/L, kept on the master job: YYYY-MM-DD each, null until it happened. */
export interface CarrierRelease {
  /** The day the originals of the Master B/L were in hand. */
  originalsReceivedDate: string | null;
  /** The day the carrier's telex release came. */
  telexReleaseReceivedDate: string | null;
  /** The day the carrier's delivery order was issued. */
  deliveryOrderDate: string | null;
}

/** Where a master job stands (Council Outlay 17, D7), worked out from its dates and its shipments (lib/masterJobState): never set by hand. */
export interface MasterJobState {
  /** Everything but "done" is active: done once every shipment that is not cancelled is invoiced. */
  stage: "booked" | "sailed" | "arrived" | "in_warehouse" | "delivered" | "done";
  /** On "in_warehouse" and "delivered", how many of its shipments are there; 0 on the others. */
  reached: number;
  /** Its shipments that are not cancelled. */
  of: number;
}

/** Something on a master job that needs a look (D10), in words, with the tab that shows it. */
export interface MasterJobMark {
  key: "etd_passed" | "eta_passed" | "no_master_bol" | "no_container" | "papers" | "original" | "only_cancelled" | "nobody";
  tone: "red" | "amber";
  text: string;
  tab: "mbl" | "containers" | "shipments";
}

/** What a master job is worked out to be from the records around it. */
export interface MasterJobStanding {
  state: MasterJobState;
  marks: MasterJobMark[];
  /** The numbers of its containers, on the master job and on its shipments, each once: the list finds it by them. */
  containerNumbers: string[];
  /** The job numbers of its shipments, cancelled ones too: the list finds it by them. */
  houseNumbers: string[];
  /** The Co-Loading sailing it is the Master Job of ("MSC Anna 445W"); null when of none. */
  sailing: { id: string; serviceId: string; name: string } | null;
  /** What is due next before it leaves (lib/masterJobFilings); null when nothing is. */
  nextDeadline: MasterJobNextDeadline | null;
}

/** A closing or a filing's deadline still to be met (Council Outlay 17, E3). */
export interface MasterJobNextDeadline {
  /** closingDate | vgmClosing | siClosing | amsDeadline | isfDeadline */
  key: "closingDate" | "vgmClosing" | "siClosing" | "amsDeadline" | "isfDeadline";
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, "" for the date only */
  time: string;
  /** Calendar days from today; negative once it passed */
  days: number;
  /** missed: a filing not sent in time; urgent: by the next working day; attention: in the two after */
  state: "missed" | "urgent" | "attention" | "ahead";
}

/** A filing sent once for the whole master job (Council Outlay 17, E1). */
export interface MasterJobFiling {
  filing: "vgmClosing" | "siClosing" | "amsDeadline" | "isfDeadline";
  /** VGM, SI, AMS, ISF */
  name: string;
  /** Its deadline, YYYY-MM-DD; null for none */
  date: string | null;
  time: string;
  /** No deadline is typed: counted from the ETD */
  workedOut: boolean;
  days: number | null;
  due: "missed" | "urgent" | "attention" | "ahead" | null;
  /** On its last day with a time of day; null otherwise */
  minutesLeft: number | null;
  /** again: sent, and the box or the vessel is another since; not_needed: the shipments' statuses say so; left: not marked and the cargo has left */
  state: "open" | "sent" | "again" | "not_needed" | "left";
  /** Why it has to be sent again; "" otherwise */
  why: string;
  sent: {
    id: string;
    byName: string;
    /** ISO */
    at: string;
    /** After the deadline it had then */
    late: boolean;
    /** How many shipments were in the box */
    shipments: number;
  } | null;
}

/** A master job's filings, on its Tracking tab. */
export interface MasterJobFilings {
  filings: MasterJobFiling[];
  /** Why this person can't mark them; "" when they may. */
  refusal: string;
  /** The VGMs our warehouse sent for the containers it stuffed; null when it has none of them or could not be asked. */
  warehouseVgm: { sent: number; of: number } | null;
}

/** A container planned on a master job (Council Outlay 17, E5). Days are YYYY-MM-DD, null for none. */
export interface PlannedContainer {
  id: string;
  /** "" until it is known; then it is one of the master job's containers too */
  containerNumber: string;
  type: string;
  /** The shipments that are to go in it */
  shipmentIds: string[] & MaxLen<500>;
  emptyPickup: string | null;
  loadingDay: string | null;
  gateIn: string | null;
  tareKg: number | null;
  /** The container with its cargo */
  vgmKg: number | null;
}

/** A row of the plan as it is saved: no id for a new one. Its number is given apart. */
export interface PlannedContainerInput {
  id?: string;
  type: string;
  shipmentIds: string[] & MaxLen<500>;
  emptyPickup: string | null;
  loadingDay: string | null;
  gateIn: string | null;
  tareKg: number | null;
  vgmKg: number | null;
}

export interface MasterJobContainerPlan {
  rows: PlannedContainer[];
  /** Numbers of the plan that are no container of the master job any more */
  missing: string[];
  /** Why this person can't change it; "" when they may */
  refusal: string;
}

/** The plan after a container got its number. */
export interface MasterJobContainerNumberGiven extends MasterJobContainerPlan {
  /** What was not written, as the container was there already with another value: "Seal Number: OWN, not S9" */
  notWritten: string[];
}

/** What the papers for the carrier are made from (Council Outlay 17, E2). */
export interface MasterJobCarrierPapers {
  masterJob: {
    mczNumber: string;
    masterBolNumber: string;
    masterBolType: string;
    bookingNumber: string;
    shippingLine: string;
    serviceName: string;
    tradeDirection: string;
    freightMode: string;
    incotermOrigin: string;
    incotermDestination: string;
    shipper: string;
    consignee: string;
    vessel: string;
    voyage: string;
    pol: string;
    pod: string;
    hub: string;
    destination: string;
    estimatedDeparture: string | null;
    closingDate: string | null;
    vgmClosing: string | null;
    vgmClosingTime: string;
    siClosing: string | null;
    siClosingTime: string;
  };
  containers: MasterJobPaperContainer[];
  shipments: MasterJobPaperShipment[];
  /** What each shipment counts in the box, as Box utilization has it: cancelled and Short-shipped ones too, marked so. */
  rows: BoxUtilizationRow[];
  /** False when the Warehouse could not be asked for its VGMs. */
  warehouseRead: boolean;
}

export interface MasterJobPaperContainer {
  containerNumber: string;
  sealNumber: string;
  type: string;
  shipmentIds: string[];
  /** Of the shipments that are on more than one container, what this one holds. */
  parts: { shipmentId: string; colli: number; weightKg: number; volumeCbm: number; adr?: string[] }[];
  /** The VGM our warehouse sent for it; null for none. `differs`: the container weighs another figure since, `nowKg` if it is known. */
  vgm: { kg: number; by: string; at: string; differs: boolean; nowKg: number | null } | null;
  /** The VGM typed for it in the container plan; null for none. */
  plannedVgmKg: number | null;
}

export interface MasterJobPaperShipment {
  id: string;
  jobNumber: string;
  houseBolNumber: string;
  shipper: string;
  consignee: string;
  tradeDirection: string;
  incotermOrigin: string;
  incotermDestination: string;
  typeOfPackages: string;
  cargoDescription: string;
  hsCode: string;
  deliveryAddress: string;
}

export interface MasterJobItem extends CarrierRelease, MasterJobStanding {
  id: string;
  mczNumber: string;

  // Master job only.
  freightMode: string;
  tradeDirection: string;
  incotermOrigin: string;
  incotermDestination: string;
  bookingNumber: string;
  closingDate: string | null;
  destination: string;
  shipper: string;
  shipperId: string | null;
  consignee: string;
  consigneeId: string | null;
  /** Cargo totals of the whole MBL. */
  pcs: string;
  typeOfPackages: string;
  totalWeightTons: string;
  totalVolumeCbm: string;

  // Copied onto the linked shipments.
  loadType: string;
  serviceName: string;
  shippingLine: string;
  pol: string;
  pod: string;
  /** The HUB after the POD, a place as on a shipment. */
  hub: string;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  actualDeparture: string | null;
  actualArrival: string | null;
  etaWarehouse: string | null;
  /** Booked equipment, e.g. "2 x 40' HC, 1 x 20' GP" (master job only). */
  equipment: string;
  vgmClosing: string | null;
  siClosing: string | null;
  /** Times of the closings and deadlines, "HH:MM"; "" = the date only */
  closingTime: string;
  vgmClosingTime: string;
  siClosingTime: string;
  /** AMS / ISF filing deadlines as the carrier gives them (null: 4 working days before ETD counts) */
  amsDeadline: string | null;
  amsDeadlineTime: string;
  isfDeadline: string | null;
  isfDeadlineTime: string;
  releaseReference: string;
  releaseDepot: string;
  redeliveryReference: string;
  redeliveryDepot: string;
  supplierPic: string;
  masterBolNumber: string;
  masterBolType: string;
  vessel: string;
  voyage: string;
  /** The master job's own people, by e-mail; not copied onto the houses. */
  personInCharge: string;
  holidayCover: string;
  /** Who created it, by e-mail; "" for one made before this was kept. */
  createdBy: string;

  /** Number of live shipments linked to this master job. */
  shipmentCount: number;
  /**
   * The distinct Load Types of its live shipments, as first written: a plain MCZ takes their filling
   * (lib/masterJobKind), judged by all of them - not only the shipments a page has loaded (n32).
   */
  houseLoadTypes: string[];
  /** The one Freight Mode its live shipments share, a cancelled one left out unless every one is; "" for none or several. Named and served by it while it has no Freight Mode (n31). */
  houseFreightMode: string;
  /** The distinct Freight Modes of its live shipments that are not cancelled: what the link rule goes by while it has no Freight Mode (lib/masterJobKind linkModeProblem). */
  houseGoingModes: string[];
  /** The one Trade Direction they share, read as houseFreightMode is: its progress goes by it while it has none of its own. */
  houseTradeDirection: string;
  createdAt: string;
  updatedAt: string;
}

/** A container on the master BL and the house shipments it is assigned to. */
export interface MasterJobContainerLine {
  id?: string & MaxLen<100>;
  containerNumber: string & MaxLen<200>;
  sealNumber: string & MaxLen<500>;
  /** Same dictionary as a shipment container's type, e.g. "40' HC". */
  type: string & MaxLen<200>;
  shipmentIds: string[] & MaxLen<500>;
}

/** A value of a container that is another one on the shipment than on the master job; "" is none there. */
export interface MasterJobContainerChange {
  field: "containerNumber" | "sealNumber" | "type";
  onMasterJob: string;
  onShipment: string;
}

/** A container the master job gave to a shipment that is not the same there (lib/masterJobSync containerDifferences). */
export interface MasterJobContainerDifference {
  /** Its number on the master job. */
  containerNumber: string;
  shipmentId: string;
  jobNumber: string;
  /** It is no longer on the shipment; `changes` is empty then. */
  removed: boolean;
  changes: MasterJobContainerChange[];
}

/** A master job with its containers and house shipments. */
export interface MasterJobDetail {
  masterJob: MasterJobItem;
  containers: MasterJobContainerLine[];
  shipments: MasterJobShipmentItem[];
  /** Empty on a Full Load, whose containers are the shipments' own. */
  containerDifferences: MasterJobContainerDifference[];
  /** The warehouse's containers made from it (gateOutAt: ISO, null while there); null when the Warehouse could not be asked. */
  warehouseContainers: { id: string; number: string; gateOutAt: string | null }[] | null;
  handoverNote: MasterJobNote;
}

/** A milestone of a master job's container, read from the shipments in it (Council Outlay 17, B1). */
export interface MasterJobBoxMilestone {
  kind: "discharged" | "terminal_out" | "hub_arrived" | "empty_returned";
  label: string;
  /** YYYY-MM-DD; "" while no shipment in the container has it. */
  day: string;
  /** Who recorded it; "" when that can't be told. */
  by: string;
  /** The shipments in the container that say otherwise; `day` "" for one that has none. */
  differs: { jobNumber: string; day: string }[];
}

export interface MasterJobBoxFreeTime {
  freeTimeDays: number | null;
  /** discharge | gate_out */
  freeTimeFrom: string;
  /** The last free day the carrier stated; "" when it is only counted. */
  lastFreeDayStated: string;
}

export interface MasterJobTrackedBox {
  containerNumber: string;
  type: string;
  /** The shipments its milestones are kept on: those in it, without cancelled and Short-shipped ones. */
  shipments: { id: string; jobNumber: string }[];
  /** Whether this person may record on it; never while it has no shipment. */
  mayRecord: boolean;
  milestones: MasterJobBoxMilestone[];
  freeTime: MasterJobBoxFreeTime;
  /** The job numbers of the shipments whose free time is another. */
  freeTimeDiffers: string[];
  clock: {
    state: "unknown" | "not_started" | "running" | "ending" | "chargeable" | "returned";
    /** YYYY-MM-DD; "" while it can't be told. */
    lastFreeDay: string;
    daysLeft: number | null;
    chargeableDays: number;
  };
  /** The warehouse's container made from the master job with this number; null for none. */
  warehouse: MasterJobWarehouseBox | null;
}

export interface MasterJobWarehouseBox {
  id: string;
  number: string;
  kind: "import" | "export";
  status: string;
  gateInAt: string | null;
  gateOutAt: string | null;
  houses: number;
  housesDone: number;
  vgmSentAt: string | null;
  vgmDiffers: boolean;
  sealOnPapers: string;
  sealArrived: string;
}

/** A master job's containers on its Tracking tab. */
export interface MasterJobTrackedBoxes {
  /** An import by sea or rail: milestones and free time are kept of its containers. */
  import: boolean;
  /** Why this person can't record on some of the containers; "" when they may on all. */
  refusal: string;
  boxes: MasterJobTrackedBox[];
  /** The warehouse's containers made from it whose number is none of `boxes`. */
  otherWarehouseBoxes: MasterJobWarehouseBox[];
  /** False when the Warehouse could not be asked. */
  warehouseRead: boolean;
}

/** A master job's hand-over note, with who wrote it last and when (ISO). */
export interface MasterJobNote {
  note: string;
  byName: string;
  at: string | null;
  /** It is the note of the Co-Loading sailing the master job belongs to, written on either page. */
  ofSailing: boolean;
  /** What was written on the master job itself before it belonged to that sailing; "" for nothing. */
  ownNote: string;
  /** Why it can't be written now (the sailing's service is closed); "" when it can. */
  locked: string;
}

export interface MasterJobHistoryEntry {
  id: string;
  /** A field of the master job, or an event: created, deleted, shipmentOn, shipmentOff, shipmentDeleted, container, note, cost, split. */
  field: string;
  /** The shipment's or the container's number; "" for a field. */
  subject: string;
  oldValue: string | null;
  newValue: string | null;
  /** Whether a value was too long and is cut. */
  cut: boolean;
  changedAt: string;
  /** "" when the names could not be read. */
  userName: string;
  userEmail: string;
}

export interface MasterJobHistoryPage {
  mczNumber: string;
  /** The master job was deleted: its history is what is left of it. */
  deleted: boolean;
  /** Its own, for the names of its fields: a deleted one is read nowhere else. */
  freightMode: string;
  tradeDirection: string;
  /** Whether the cost lines are among the entries: managers only. */
  costsShown: boolean;
  entries: MasterJobHistoryEntry[];
  /** Pass as `before` for the next (older) page; null when there is none. */
  nextBefore: string | null;
}

/** A house shipment as the invoicing service splits its master job's costs over it. */
export interface MasterJobHouseItem {
  shipmentId: string;
  jobNumber: string;
  /** W/M: the greater of tons and cbm; on an air master job (byChargeableWeight) the chargeable weight, in tonnes */
  freightTon: number;
  /** Cancelled Shipment: it gets no share of the costs */
  cancelled?: boolean;
  /** Not in the master job's box (Short-shipped): it gets no share of the costs; left out when it was */
  leftBehind?: boolean;
  /** Its containers by number, each with what of it weighs there: a cost of one container is split by it */
  containers?: { containerNumber: string; freightTon: number }[];
}

/** A master job as its money is read together with many others': its days, and its shipments as its costs are split over them. */
export interface MasterJobForCosts {
  id: string;
  mczNumber: string;
  /** Its own, else the one its shipments share; "" for neither */
  tradeDirection: string;
  estimatedDeparture: string | null;
  actualDeparture: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
  houses: MasterJobHouseItem[];
}

/** A house shipment as an invoice read line by line is checked against: its B/L says which lines are its. */
export interface MasterJobInvoiceHouseItem extends MasterJobHouseItem {
  /** As typed on the shipment; may hold more than one number ("A1, B2") */
  houseBolNumber: string;
  /** Cancelled Shipment: nothing is posted to it */
  cancelled: boolean;
}

/** A master job's shipments as its costs are split over them. */
export interface MasterJobSplitHouses {
  houses: MasterJobInvoiceHouseItem[];
  /** An air master job: its costs are split by chargeable weight, not W/M */
  byChargeableWeight: boolean;
}

/** A job of a customer and the dates that choose its ČNB rates (YYYY-MM-DD or null). */
export interface CustomerJob {
  shipmentId: string;
  customerId: string;
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  /** What a Domestic or Road Department job goes by instead: its delivery */
  department?: string | null;
  plannedDeliveryDate?: string | null;
  actualDeliveryDate?: string | null;
}

/** A job, the dates that choose its ČNB rates and its Sales Person: what values it in the Shipments list. */
export interface JobDates extends Omit<CustomerJob, "customerId"> {
  /** As stored (an e-mail); "" for none */
  salesPerson: string;
}

/** What Accounts Payable shows of a master job a supplier invoice is booked to. */
export interface MasterJobBasics {
  id: string;
  /** The master job's own number, as the app shows it ("MCZ00000006") */
  mczNumber: string;
  /** The Person in Charge's e-mail as stored; "" when none */
  personInCharge: string;
  /** The Holiday Cover's e-mail as stored; "" when none */
  holidayCover: string;
  /** Its live shipments: a claim on one of them disputes the master job's supplier invoice too */
  shipmentIds: string[];
}

/** A house shipment as listed on its master job. */
export interface MasterJobShipmentItem {
  id: string;
  jobNumber: string;
  customer: string;
  /** Its House B/L number; "" for none */
  houseBolNumber: string;
  shipper: string;
  consignee: string;
  tradeDirection: string;
  status: string;
  /** As stored ("Full Load", "Consolidation", "Project Shipment"); "" when none. A plain master job takes the filling of its houses (lib/masterJobKind). */
  loadType: string;
  /** As stored ("Sea Freight", "Air Freight", …); "" when none. A master job with no Freight Mode goes by its houses' one (n31). */
  freightMode: string;
  /** The house's own container numbers, comma separated. */
  containerNumber: string;
  /** Who may take it off the master job besides a manager (lib/shipmentEditRule): its Person in Charge and Holiday Cover. */
  personInCharge: string;
  holidayCover: string;
  /** Its cargo as its own page shows it (lib/cargoProjection houseCargo); "" is no data. COLLI. */
  pieces: string;
  /** Type of packages. */
  packages: string;
  /** Gross weight in kg, formatted ("1,234.5"). */
  weightKg: string;
  /** Volume in m³, formatted. */
  volumeM3: string;
  /** The weight in kg and the volume in m³ not rounded, for a total over the shipments; left out when there is none. */
  weightKgExact?: number;
  volumeM3Exact?: number;
  /** "Stackable / Overstowable", "Not stackable / Not overstowable" or "". */
  cargoStackability: string;
  /** Whether it was not in the master job's box (Short-shipped): its vessel, voyage, ETD, ETA, ATD, ATA and closings are its own. */
  leftBehind: boolean;
}

/** One paper of a shipment in its master job's papers grid (lib/housePapers). */
export interface MasterJobHousePaper {
  /** received | declined | missing | master (it travels under the Master B/L filed on it) | not_needed */
  state: "received" | "declined" | "missing" | "master" | "not_needed";
  fileNames: string[];
}

/** The papers of one shipment on a master job. */
export interface MasterJobHousePapers {
  shipmentId: string;
  /** Its House B/L; by air its Air Waybill, by road its CMR. */
  bill: MasterJobHousePaper;
  invoice: MasterJobHousePaper;
  packingList: MasterJobHousePaper;
  customs: MasterJobHousePaper;
}

/** The booking and the Master B/L filed on a shipment's master job, as the shipment shows them: read only, never the customer's. */
export interface ShipmentMasterJobPapers {
  /** Null when it is on none, or was not in its box (Short-shipped): the papers are not its own then. */
  masterJobId: string | null;
  mczNumber: string;
  documents: MasterJobDocumentItem[];
}

/** A chat message that tags the reader and that they have not opened yet. */
export interface CommentMentionItem {
  /** Id of the message. */
  id: string;
  shipmentId: string;
  jobNumber: string;
  /** Who wrote it, by display name (the e-mail for a user with none), for reading only: a name is no identity. "" when the user is unknown. */
  authorName: string;
  message: string;
  createdAt: string;
  /** Not read yet (the shipment's chat not opened since); read ones stay 7 days from when they were written. */
  unread: boolean;
}

/** A file sent with a chat message. */
export interface CommentAttachment {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  /** Where to open the file: an API path with a short-lived token (append "&download=1" to save it). */
  contentUrl: string;
}

export interface CommentItem {
  id: string;
  shipmentId: string;
  authorId: string;
  /** Who wrote it, by display name (the e-mail for a user with none), for reading only: `authorId` tells who it is. "" when the user is unknown. */
  authorName: string;
  message: string;
  createdAt: string;
  attachments: CommentAttachment[];
  /** On the reader's own messages: a colleague has opened the chat since it was sent. */
  readByOthers: boolean;
  /** When its writer crossed it out; null while it stands. */
  struckAt: string | null;
}

/** cargo = claim on the shipment · cost = claim on a supplier's invoice */
export type ClaimKind = "cargo" | "cost";

/**
 * Where a claim on costs stands: open = disputed with the supplier (it holds the supplier
 * invoice's payment) · accepted = the supplier agreed, a credit note is expected · rejected = the
 * supplier refused it · withdrawn = we dropped it.
 */
export type ClaimStatus = "open" | "accepted" | "rejected" | "withdrawn";

/** One note of a shipment's notepad. */
export interface ShipmentNoteItem {
  id: string;
  shipmentId: string;
  /** The title: one short line. */
  text: string;
  /** More about it; empty when the title says it all. */
  details: string;
  /** The day it has to be done by (YYYY-MM-DD); null for no deadline. */
  dueDate: string | null;
  /** Who wrote it, by display name (the e-mail for a user with none), for reading only: a name is no identity. Empty when unknown. */
  authorName: string;
  createdAt: string;
  done: boolean;
  /** When it was ticked off; null while open. */
  doneAt: string | null;
  /** Who ticked it off, by display name (the e-mail for a user with none), for reading only: a name is no identity. Empty while open. */
  doneByName: string;
  /** Starred: kept at the top of the list. */
  pinned: boolean;
  /** When it was starred; the latest starred is the top one. Null when not starred. */
  pinnedAt: string | null;
}

/** A change of a note: its text, ticked off (true) / back to open (false), starred or not. */
export interface ShipmentNoteChangeInput {
  /** The title. */
  text?: string;
  details?: string;
  /** YYYY-MM-DD; "" takes the deadline away. */
  dueDate?: string;
  done?: boolean;
  pinned?: boolean;
  /**
   * The title, details and deadline as the person saw them, of those they changed ("" for none): another one by now
   * refuses the change (aborted), with the values it has now in the answer's details ({ changed }).
   */
  expected?: Record<string, string>;
}

/** One claim of a shipment. */
export interface ClaimItem {
  id: string;
  shipmentId: string;
  kind: ClaimKind;
  /** Damaged | Incomplete | Undamaged | Lost (cargo claims) */
  cargoState: string;
  note: string;
  supplier: string;
  invoiceNumber: string;
  reason: string;
  /** Disputed amount, with currency, as typed (free text). */
  amount: string;
  /** The day the carrier or supplier was given notice; null when not yet. */
  noticeDate: string | null;
  createdAt: string;
  /** Of a claim on costs: the supplier invoice (invoicing's supplier_invoice id) it is raised against; null when none. */
  supplierInvoiceId: string | null;
  /** The claimed amount as a decimal ("120.50"); null when not given. */
  claimAmount: string | null;
  /** 3-letter currency of claimAmount; "" when not given. */
  claimCurrency: string;
  status: ClaimStatus;
  /** When it was accepted, rejected or withdrawn; null while open. */
  closedAt: string | null;
  /** Who closed it, by e-mail; "" while open. */
  closedBy: string;
}

export interface ClaimInput {
  cargoState?: string;
  note?: string;
  supplier?: string;
  invoiceNumber?: string;
  reason?: string;
  amount?: string;
  /** yyyy-mm-dd; "" takes it back */
  noticeDate?: string;
  /** Claims on costs only: the supplier invoice's id; "" unties it. */
  supplierInvoiceId?: string;
  /** Claims on costs only: a decimal with at most 2 places ("120.50"); "" clears it. */
  claimAmount?: string;
  /** Claims on costs only: a 3-letter code ("EUR"); "" clears it. */
  claimCurrency?: string;
  /** Claims on costs only. Accepted, rejected or withdrawn closes it (stamped when and by whom); open reopens it. */
  status?: string;
}

/** A live claim on costs, as Accounts Payable (the invoicing service) reads it. */
/** A claim against a haulier decided in Trucking, as Trucking files it on the job (Owl Council 3, D15). */
export interface TruckingClaimInput {
  truckingExceptionId: string;
  shipmentId: string;
  haulierCustomerId: string;
  /** The haulier's name */
  supplier: string;
  /** What happened, and why it is claimed */
  reason: string;
  /** The amount claimed, in the currency of the haulier's price */
  amount: number;
  currency: string;
}

/** Where a claim Trucking filed stands in the job's claims file. */
export interface TruckingClaimState {
  truckingExceptionId: string;
  claimId: string;
  shipmentId: string;
  /** open | accepted | rejected | withdrawn */
  status: string;
  /** The amount claimed as the file has it now (it may be changed there, e.g. to what the haulier accepted); null when not given */
  claimAmount: number | null;
  claimCurrency: string;
  /** A manager deleted it: it is no longer pressed */
  deleted: boolean;
  /**
   * The manager who last changed its status or amount here, or deleted it; null while nobody has (or before this was
   * kept). Trucking refuses them the approval of the haulier's full payment once the claim is given up (Test Council S7-02).
   */
  decisionByUserId: string | null;
}

export interface CostClaimFact {
  id: string;
  shipmentId: string;
  /** The supplier invoice it is raised against; null when it is not tied to one yet. */
  supplierInvoiceId: string | null;
  supplier: string;
  invoiceNumber: string;
  reason: string;
  /** The disputed amount as typed (free text, from before claimAmount). */
  amount: string;
  /** The claimed amount as a decimal ("120.50"); null when not given. */
  claimAmount: string | null;
  claimCurrency: string;
  /** open | accepted | rejected | withdrawn: an open claim holds the invoice's payment. */
  status: string;
  /** YYYY-MM-DD; null when no notice was given yet. */
  noticeDate: string | null;
  createdAt: string;
}

/** Unread chat messages of one shipment, for the user asking. */
export interface CommentUnreadItem {
  shipmentId: string;
  unread: number;
}

/** Pieces, gross kg and CBM, as the warehouse's remeasurement notice states them. */
export interface RemeasureFigures {
  colli: number;
  weightKg: number;
  volumeCbm: number;
}

/**
 * A shipment's last accepted remeasurement (Cargo Details → Accept remeasurement; only recorded since
 * 22 Nov - the shipment's cargo stays as it is): the figures the shipment held then and the remeasured
 * ones accepted, when and by whom, and Costs Breakdown's check after it.
 */
export interface RemeasureAcceptance {
  acceptedAt: string;
  /** The name of the user who accepted, "" when not known. */
  acceptedBy: string;
  /** The shipment's figures when it was accepted. */
  before: RemeasureFigures;
  /** The remeasured figures accepted. */
  after: RemeasureFigures;
  /** The warehouse's remeasured lines it accepted (their saved text): the same lines are not accepted again. */
  lines: string;
  /** The shipment's Freight Mode now: air jobs are charged by chargeable weight, the others by W/M. */
  freightMode: string;
  /** The shipment's Load Type now: a sea Full Load is charged per container, not by W/M. */
  loadType: string;
  /** The job has an issued invoice not credited: a change of charges needs another invoice or a credit note. */
  invoiced: boolean;
  /** When Costs Breakdown's quantities were marked checked after this acceptance; null when not yet. */
  costsCheckedAt: string | null;
  costsCheckedBy: string | null;
  /** Whether the one reading may mark the quantities checked: Handled By, Holiday Cover, a manager or Invoicing. */
  mayCheckCosts: boolean;
}

/**
 * One Inform Operations on a shipment (the warehouse's remeasurement told to its chat): the
 * shipment's figures it was compared with, the remeasured ones and how they stand. One that differs
 * is an Alert on the shipment's Alerts tab; one that matches is only its chat message (Notifications).
 */
export interface RemeasureInformedItem {
  id: string;
  /**
   * When somebody marked that the customer was told of this remeasurement; null when not yet.
   * Invoicing warns while a difference is not told (Owl Council 2, S5).
   */
  customerToldAt: string | null;
  /** The name of the user who marked it, "" when not told or not known. */
  customerToldBy: string;
  informedAt: string;
  /** The name of the user who clicked Inform Operations, "" when not known. */
  informedBy: string;
  shipment: RemeasureFigures;
  remeasured: RemeasureFigures;
  /** "dimensions": the shipment's cargo dimension lines (Shipments → Warehouse); "declared": its Pcs, weight and volume (Warehouse). */
  comparedWith: string;
  /**
   * Which warehouse informed: always "warehouse".
   */
  source: RemeasureSource;
  verdict: "differs" | "matches" | "unknown";
  /** "weight +200.0 kg · volume +5.332 CBM"; "" when nothing differs. */
  difference: string;
  /**
   * When these remeasured figures were accepted on Cargo Details after the warehouse informed (the
   * first acceptance taking them over); null when not. An accepted one is no new alert.
   */
  acceptedAt: string | null;
  /** The name of the user who accepted, "" when not accepted or not known. */
  acceptedBy: string;
  /** The shipment's figures match these remeasured ones now (compared as when it informed): no new alert either. */
  nowMatches: boolean;
}

/** The warehouse a remeasurement comes from: only the Warehouse. */
export type RemeasureSource = "warehouse";

/** The warehouse's "Cargo has been remeasured" notice, as posted to a shipment's chat. */
export interface RemeasureNoticeResult {
  commentId: string;
  /** E-mails of the people tagged (Person in Charge, Holiday Cover); empty when nobody is set. */
  tagged: string[];
}

export interface TaskItem {
  id: string;
  shipmentId: string;
  taskKey: string;
  completed: boolean;
  completedAt: string | null;
  completedById: string | null;
}

export interface AttachmentItem {
  id: string;
  shipmentId: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  /** Where to open the file: an API path with a short-lived token (append "&download=1" to save it). */
  contentUrl: string;
  createdAt: string;
  /** Business document type (Invoice, Packing list, …); "" until classified. */
  documentType: string;
  customsStatus: AttachmentCustomsStatus;
  customsNote: string;
  customsReviewedAt: string | null;
  /** The uploader by name, the e-mail for a user with none; "Unknown" when it cannot be resolved. */
  uploadedByName: string;
  /**
   * The uploader's user id (null when not known): what tells the signed-in user's own upload, as the
   * server's four-eyes rule does - the name above is for reading only (mock test S19-175).
   */
  uploadedById: string | null;
  /** The customs reviewer by name, the e-mail for a user with none; "" while the document is unreviewed. */
  customsReviewedByName: string;
}

/**
 * A master job's linked shipments' documents of some types in one ZIP, from its Documents tab:
 * "Download House BLs" (their Bills of Lading) or "Download all commercial paperwork" (their
 * Commercial Invoices and packing lists).
 */
export interface MasterJobDocumentsZip {
  /** The ZIP; null when none of the linked shipments has such a file. */
  file: { fileName: string; contentType: string; fileBase64: string } | null;
  /** How many files are in it. */
  fileCount: number;
  /** The linked shipments without any such file, by job number. */
  withoutFiles: string[];
  /** Files listed but no longer in storage, left out ("<job number> - <file name>"). */
  unreadable: string[];
  /**
   * Left out on purpose: a cancelled shipment ("CZ00000012 (cancelled)"), a commercial document
   * customs declined ("CZ00000013 - Invoice.pdf (declined by customs)") and, of the House BLs, a
   * Master B/L filed on a house ("CZ00000013 - MBL.pdf (Master B/L)").
   */
  leftOut: string[];
}

/** A file on a master job's Documents tab (a store of its own, apart from the shipments' documents). */
export interface MasterJobDocumentItem {
  id: string;
  masterJobId: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  /** Where to open the file: an API path with a short-lived token (append "&download=1" to save it). */
  contentUrl: string;
  createdAt: string;
  /** Business document type (Bill of Lading, Booking confirmation, …). */
  documentType: string;
  /** The uploader by display name (the e-mail for a user with none), for reading only: a name is no identity. "Unknown" when it cannot be resolved. */
  uploadedByName: string;
}

/** A shipment date on the dashboard's deadline list. */
export interface DeadlineItem {
  id: string;
  jobNumber: string;
  shipper: string;
  consignee: string;
  status: string;
  /** ETD | ETA | Closing | CRD | Pickup */
  field: string;
  date: string;
}

export type DeadlinePeriod = "OVERDUE" | "TODAY" | "THIS_WEEK" | "NEXT_WEEK" | "LATER";

export interface DeadlineGroup {
  period: DeadlinePeriod;
  items: DeadlineItem[];
}

export interface DashboardKpis {
  totalActive: number;
  waitingUnload: number;
  sailedNotOrdered: number;
  sailedOrdered: number;
  waitingDeparture: number;
  missingSailing: number;
}

/** The operations dashboard: status KPIs and upcoming shipment dates. */
export interface ShipmentDashboard {
  kpis: DashboardKpis;
  deadlines: DeadlineGroup[];
}

/** Counts behind the Shipments overview tiles, over the whole company dataset. */
export interface ShipmentTileCounts {
  active: number;
  /** The jobs on Needs Attention's URGENT list: due today or the next working day, or a cut-off missed or overdue. */
  attention: number;
  /** Active shipments whose ETD or ETA moved lately. */
  etaMoved: number;
  import: number;
  export: number;
  week: number;
  nextWeek: number;
}

/** One date a shipment has to be ready for, in one of the two Needs Attention windows - or a cut-off that was missed. */
export interface ShipmentDeadline {
  /** What is due: a shipment date field ("closingDate", "pickupDate", "vgmClosing") or "amsDeadline" / "isfDeadline". */
  field: string;
  /** ISO date, "YYYY-MM-DD". */
  date: string;
  /**
   * Whole calendar days from today: 0 today, 1 tomorrow; negative when overdue. The windows are
   * working days, so a date on the URGENT list may be 3 or more days off (Monday, seen on Friday).
   */
  daysLeft: number;
  /**
   * A cut-off (Closing, VGM, SI, AMS, ISF) whose day has passed, or whose time today has. It
   * stays URGENT while the job has not left and its ETD is today or later (with no ETD: for 7
   * days) - a Closing only until the cargo is in. False for a date that is still ahead.
   */
  missed: boolean;
  /** A cut-off's time of day, "HH:mm" on Prague's clock; "" for a date with no time, and for the plain dates. */
  time: string;
}

/** A shipment on a "Needs Attention" list: something on it is due within the list's window. */
export interface ShipmentDueItem {
  id: string;
  jobNumber: string;
  /** The linked customer record, so a customer page can pick its own shipments from the list. */
  customerId: string | null;
  customer: string;
  tradeDirection: string;
  status: string;
  /** The dates that are due in that window, soonest first. */
  deadlines: ShipmentDeadline[];
}

/**
 * The Shipments page's two Needs Attention lists, on the deadline rules of Shipments → Managers
 * (lib/needsAttention): the windows are working days of Prague time.
 */
export interface ShipmentsNeedingAttention {
  /** URGENT: due today or by the next working day, or a cut-off missed or overdue. (The key is older than the working-day windows.) */
  within24h: ShipmentDueItem[];
  /** ATTENTION: due in the two working days after. */
  within48h: ShipmentDueItem[];
  /** The company has more jobs with dates around today than were read: the lists and the tile's count may miss some. */
  capped: boolean;
  /** False when the company's own holidays could not be read: working days then skip only weekends and the statutory holidays. */
  holidaysKnown: boolean;
  /** What could not be read, in the words the page shows; such a part gives no deadline. */
  notKnown: string[];
}

/** The live shipments that name one quote as their Sales Number, the oldest first. */
export interface QuoteShipments {
  reference: string;
  shipments: { id: string; jobNumber: string; status: string }[];
}

/** What the sales quote a Sales Number names made of its shipments, as the quotes service answers. */
export interface QuoteSyncResult {
  quoteNumber: string;
  /** False when the reference is not a live sales quote: nothing was linked. */
  found: boolean;
  /** The shipment the quote is linked to now: the oldest live one that names it. */
  shipmentId: string | null;
  shipmentJobNumber: string | null;
  /** The status the quote shows now. */
  status: string | null;
  /** This call made the quote Won. */
  becameWon: boolean;
  /** The status the quote returned to because its last shipment is gone. */
  revertedTo: string | null;
  /** Why the shipment did not make the quote Won. */
  note: string | null;
}

/** How telling the quote went when a shipment was created from it. */
export interface QuoteLinkOutcome {
  /** The quote knows the shipment. */
  linked: boolean;
  becameWon: boolean;
  /** The status the quote shows now; null when it could not be told. */
  quoteStatus: string | null;
  /** Why the quote did not become Won although it was told. */
  note?: string;
  /** Why the quote could not be told; POST /shipments/:shipmentId/quote-link tries again. */
  error?: string;
}

/** How copying the quote's cost lines went when a shipment was created from it. */
export interface CostImportOutcome {
  buying: number;
  selling: number;
  /** Why nothing was copied; "Copy from quote" on the Costs tab does it later. */
  error?: string;
}

/** What became of the sailing the quote named, when a shipment was created from it (Council Outlay 19, S6). */
export interface QuotedSailingOutcome {
  /** The sailing, by its vessel and voyage. */
  sailing: string;
  /** It is on that sailing; false when it waits for one. */
  linked: boolean;
  /** Not linked: why, in words. */
  note?: string;
  /** Not linked: a coordinator of the service, or a manager, was told in the shipment's chat. */
  told?: boolean;
  /** Linked: what could not be done along with it. */
  notes?: string[];
}

/** What comparing the quotes' links with the shipments did. */
export interface QuoteLinksSyncResult {
  /** Quotes that got a link, or another one. */
  linked: number;
  /** Quotes whose link was taken away. */
  unlinked: number;
  /** References whose quote already had the right link. */
  unchanged: number;
  /** References that name no live sales quote. */
  quoteNotFound: number;
  /** References the run did not get to: it stops at a limit, and the next run goes on. */
  remaining: number;
}

/** What the company's shipments say about one customer, for the pipeline of the sales service; cancelled ones are left out. */
export interface CustomerShipmentFacts {
  customerId: string;
  /** When the customer's first shipment was created in the app - the oldest live one - and which it is. */
  firstShipmentAt: string;
  firstShipmentId: string;
  firstJobNumber: string;
  /** When the newest one was created. */
  lastShipmentAt: string;
  shipmentCount: number;
}

/** A Road / Domestic job Trucking asks for when a consignment has no job yet. */
export interface RoadJobInput {
  customerId: string;
  customerName: string;
  /** The pick-up and delivery place names, as the job's shipper and consignee */
  shipper: string;
  consignee: string;
  pickupAddress: string;
  pickupSiteId: string | null;
  pickupPostcode: string;
  pickupCountry: string;
  deliveryAddress: string;
  deliverySiteId: string | null;
  deliveryPostcode: string;
  deliveryCountry: string;
  /** YYYY-MM-DD */
  pickupDate: string;
  /** "HH:MM" or "" */
  pickupTime: string;
  plannedDeliveryDate: string | null;
  cargoDescription: string;
  customerReference: string;
  /** A sales quote the order comes from: linked as the job's Sales Number */
  quoteNumber: string | null;
  /** Who created it, as Trucking writes it ("Trucking · Jana Nováková"). Stored is "Trucking · <e-mail>" of the user the call acts for; without one, this text only when it names no person ("Trucking", its service identity), else "Trucking" */
  createdBy: string;
  /** "Consolidation" for an LTL consignment (our warehouse consolidates it); default "Full Load" */
  loadType?: "Full Load" | "Consolidation";
}

/** What Trucking shows of a job. */
export interface RoadJobBasics {
  id: string;
  jobNumber: string;
  customerId: string | null;
  customer: string;
  status: string;
  tradeDirection: string;
  freightMode: string;
  pickupDate: string | null;
  plannedDeliveryDate: string | null;
  /** The owning department ("Road Department", …); Trucking bills other departments internally */
  department: string;
  /** The Person in Charge's e-mail as stored; "" when none */
  personInCharge: string;
  /** The Holiday Cover's e-mail as stored; "" when none */
  holidayCover: string;
  /** The Invoicing Status as stored */
  invoicingStatus: string;
  /** Received in the warehouse, YYYY-MM-DD; null while not */
  warehouseReceivedDate: string | null;
  /** Released from the warehouse, YYYY-MM-DD; null while not */
  warehouseReleasedDate: string | null;
}

/** A name the people backfill could not turn into a user's e-mail: it fits no user, or more than one. */
export interface UnmatchedPerson {
  /** The shipment field it is in ("personInCharge", "createdBy", …). */
  field: string;
  /** The name as stored (of a stamp, the name part). */
  value: string;
  /** How many shipments hold it there. */
  count: number;
}

/** What the reference backfill (the letters of the Freight Mode and Load Type) did to the company's live shipments. */
export interface ReferenceNormalizeResult {
  /** Live shipments looked at. */
  checked: number;
  /** References that took the letters of their Freight Mode and Load Type. */
  renamed: number;
  /**
   * References kept as they are because they are final (they would need letters): the shipment is
   * invoiced or booked — it has had an invoice, Invoicing is numbering one, it is marked Invoiced, or
   * it has a booking number (owner's answer Q33). The field keeps its old name.
   */
  keptInvoiced: string[];
}

/** What the people backfill did to the company's live shipments. */
export interface PeopleNormalizeResult {
  /** Values that name a person (one field of one shipment each), looked at. */
  checked: number;
  /** Values rewritten to the user's e-mail. */
  changed: number;
  /** The names left as they are, most frequent first: to be fixed by hand. */
  unmatched: UnmatchedPerson[];
}

/** A copied name the links backfill could not link to the Customer Database. */
export interface UnmatchedLink {
  /** Where it is: "customerPic", "shipperContact", "consigneeContact", or a party ("customer", "masterJob.shipper", …) whose customer is gone. */
  field: string;
  /** The name as stored. */
  value: string;
  /** How many shipments (or master jobs) hold it there. */
  count: number;
}

/** What the links backfill did to the company's live shipments and master jobs. */
export interface LinksNormalizeResult {
  /** Values looked at: party names with a customer id, and contact names or ids. */
  checked: number;
  /** Values changed: names brought up to date and contacts linked. */
  changed: number;
  /** The names left as they are, most frequent first: to be linked by hand. */
  unmatched: UnmatchedLink[];
}

// — Tracking: the shipment's dated facts, read from its dates, its audit log and its ticks —

/** Who put a value there and when, from the audit log. No person is named for a system write or a user who left. */
export interface TrackingRecorded {
  at: string;
  by: string;
  /** The department or module that keeps this field ("Trucking", "Warehouse", "Customs"); "" when any person may. */
  source: string;
}

export type TrackingLeg = "origin" | "main" | "destination";

export interface TrackingProposal {
  eventId: string;
  day: string;
  /** Who reports it ("Carrier", "Document read"). */
  source: string;
}

/**
 * done: it happened. next: the first step still to happen. late: its planned date passed and it
 * was not recorded. open: still to come. planned: a date we only plan by, with no actual to record.
 */
export type TrackingMilestoneState = "done" | "next" | "late" | "open" | "planned";

export interface TrackingMilestone {
  key: string;
  label: string;
  /** Which dates the row shows ("ETA / ATA"); "" when it speaks for itself. */
  basis: string;
  leg: TrackingLeg;
  place: string;
  planned: string | null;
  /** "HH:MM" of the planned date when known; "" otherwise. */
  plannedTime: string;
  /** The planned date before its last change; null when it never moved. */
  wasPlanned: string | null;
  /** How far the last change moved it, in days (later is positive); null when it never moved. */
  movedDays: number | null;
  actual: string | null;
  /** "HH:MM" of the actual date in Prague when known; "" otherwise. */
  actualTime: string;
  /** A date a source reports and a person hasn't confirmed yet; null when there is none. */
  proposed: TrackingProposal | null;
  /** What stands in for a date ("Under Customs Clearance", the MRN); "" when nothing does. */
  detail: string;
  /** The container its event is about; "" for the shipment as a whole. */
  containerNumber: string;
  state: TrackingMilestoneState;
  /** Days past the planned date with nothing recorded; 0 when not late. */
  lateDays: number;
  /** This row's actual date is the job's tax date. */
  taxDate: boolean;
  recorded: TrackingRecorded | null;
}

/** One logged change of a date or of the routing. */
export interface TrackingChange {
  id: string;
  field: string;
  label: string;
  isDate: boolean;
  oldValue: string | null;
  newValue: string | null;
  /** Between two dates, in days (later is positive); null otherwise. */
  movedDays: number | null;
  by: string;
  at: string;
}

/** What needs a look on this shipment, worked out from its dates. */
export interface TrackingAttention {
  /** moved and late come from the dates; exception is one somebody reported, open until closed; not_told is a date the customer was told that moved. */
  kind: "moved" | "late" | "exception" | "not_told";
  /** The reported exception, which can be closed; null for what the dates show. */
  eventId: string | null;
  /** Its reason; "" otherwise. */
  note: string;
  milestoneKey: string;
  /** "ETA", "ETD", … */
  what: string;
  days: number;
  from: string | null;
  to: string | null;
  at: string | null;
  by: string;
}

/** A ticked checklist task: the time is the click, not the event. */
export interface TrackingTick {
  taskKey: string;
  completedAt: string;
  by: string;
}

export interface TrackingTaxDate {
  /** Which date the job is taxed by now: an actual one is firm, an estimated one provisional. */
  basis: "ata" | "atd" | "eta" | "etd" | "delivery" | "plannedDelivery" | "none";
  date: string | null;
  actual: boolean;
  recorded: TrackingRecorded | null;
  /** Whether an issued, not credited invoice makes the date final; null when Invoicing could not be asked. */
  invoiced: boolean | null;
}

/** A stored fact about the shipment, as the tab lists it. */
export interface TrackingEventItem {
  id: string;
  kind: string;
  label: string;
  occurredOn: string;
  /** "HH:MM" in Prague when known; "" otherwise. */
  occurredTime: string;
  place: string;
  /** Vessel and voyage it names; "" when none. */
  vessel: string;
  containerNumber: string;
  note: string;
  /** Where it came from in words ("Trucking"); "" for a person. */
  source: string;
  by: string;
  recordedAt: string;
  effect: "none" | "proposed" | "applied" | "dismissed";
  /** The day it would set or set; null when it sets none. */
  effectValue: string | null;
  /** The shipment field it would set or set, in words ("ATA"); "" when none. */
  sets: string;
  /** The other day that field has now, which confirming a proposed date replaces; null when there is none. */
  replaces: string | null;
  /** Only what a person recorded can be struck: the rest is changed where it comes from. */
  strikeable: boolean;
  resolvedAt: string | null;
}

/** A kind of event this person may record on this shipment. */
export interface TrackingRecordableKind {
  kind: string;
  label: string;
  group: "milestone" | "exception" | "note";
  reasonRequired: boolean;
  sets: string;
  taxDate: boolean;
}

/** What the customer was told, as the tab lists it. */
export interface TrackingCustomerNotice {
  id: string;
  kind: string;
  label: string;
  channel: string;
  toldTo: string;
  subject: string;
  note: string;
  etaPod: string | null;
  etaWarehouse: string | null;
  plannedDelivery: string | null;
  by: string;
  at: string;
}

/** One shipment of a master job and its customer: what they were last told, and what it is now (Council Outlay 17, H3). */
export interface MasterJobCustomerToTell {
  shipmentId: string;
  jobNumber: string;
  tradeDirection: string;
  customer: string;
  /** The consignee, when it is a company of the Customer Database other than the customer; "" otherwise: it can't be told. */
  consignee: string;
  /** The customer is an overseas agent: the notice is meant for the consignee (D19). */
  customerIsAgent: boolean;
  /** Not in the master job's box (Short-shipped): its dates are its own. */
  leftBehind: boolean;
  /** The day it arrived (ATA); null while it has not. */
  arrivedOn: string | null;
  arrived: boolean;
  delivered: boolean;
  /** The dates as they stand. */
  etaPod: string | null;
  etaWarehouse: string | null;
  plannedDelivery: string | null;
  /** The last notice, of any kind; null when they were never told anything. */
  told: TrackingCustomerNotice | null;
  /** The dates told that have moved since. */
  moved: { what: string; told: string; now: string | null }[];
  /** Rolled to a later sailing since they were last told. */
  rolled: boolean;
}

export interface MasterJobCustomersToTell {
  /** By job number; a cancelled shipment is left out. */
  customers: MasterJobCustomerToTell[];
  /** False when the Customer Database could not be asked who is an agent. */
  partiesRead: boolean;
}

export interface MasterJobCustomersRecorded {
  recorded: number;
  /** Those not recorded, and why; `alreadyTold`: the id of the notice that tells the same, "" for another reason. */
  notRecorded: { shipmentId: string; jobNumber: string; why: string; alreadyTold: string }[];
  /** The job numbers whose notice did not reach the Communication log. */
  notLogged: string[];
}

/** What saving a new schedule did (Council Outlay 17, B5). */
export interface MasterJobScheduleSaved {
  /** False when the master job had these values already: nothing was written. */
  changed: boolean;
  /** How many shipments were marked Rolled. */
  rolled: number;
}

/** Another master job on the same vessel, with its schedule by field name ("" for none). */
export interface MasterJobOnVessel {
  id: string;
  mczNumber: string;
  shipments: number;
  pol: string;
  pod: string;
  schedule: Record<string, string>;
}

/** One thing a carrier's notice says about a master job, to be ticked (Council Outlay 17, B4). */
export interface MasterJobReadItem {
  /** What it goes by when it is kept; another one once the master job changed. */
  key: string;
  /** Where it goes: the master job's vessel, a planned or an actual date of it, a container's milestone or last free day, an event on the shipments - or nowhere. */
  group: "vessel" | "date" | "actual" | "milestone" | "lastFreeDay" | "event" | "notKept";
  kind: string;
  label: string;
  /** YYYY-MM-DD; "" for the vessel. */
  day: string;
  /** The containers it is about; none for the master job or a whole shipment. */
  containers: string[];
  text: string;
  /** What it says in words, when that is more than a day. */
  note: string;
  /** What it takes the place of; "" for nothing. */
  replaces: string;
  /** Whether it is ticked to begin with. */
  ticked: boolean;
  /** Why it can't be kept; "" when it can. */
  refusal: string;
}

export interface MasterJobReadingPreview {
  items: MasterJobReadItem[];
  containersFound: string[];
  /** It names containers and none of them is on this master job. */
  otherMasterJob: boolean;
}

export interface MasterJobReadingKept {
  kept: number;
  /** The vessel or a date of the master job changed, so its customers may have to be told. */
  datesMoved: boolean;
}

/** A line under the bell about a shipment's dates. */
export interface TrackingBellNotice {
  key: string;
  kind: "date_moved" | "to_confirm" | "not_told";
  shipmentId: string;
  /** The shipments the line is about: one, or those of a master job it says the same of. */
  shipmentIds: string[];
  /** The master job, for a line about several of its shipments. */
  masterJobId?: string;
  /** The shipment's number; the master job's for a line about several. */
  jobNumber: string;
  /** The numbers of its shipments, for a line about several: it is found by any of them. */
  jobNumbers?: string[];
  title: string;
  text: string;
  by: string;
  at: string;
  unread: boolean;
}

/** A master job somebody else made the user the Handled By or Holiday Cover of (lib/coverBell). */
export interface CoverMasterJobNotice {
  masterJobId: string;
  mczNumber: string;
  role: "Handled By" | "Holiday Cover";
  /** As on a shipment's notice. */
  by: string;
  at: string;
}

/**
 * A shipment somebody else made the user the Handled By or Holiday Cover of, with the to-dos still
 * open on it, if any (the bell's "Shipments you now cover", lib/coverBell).
 */
export interface CoverNotesNotice {
  shipmentId: string;
  jobNumber: string;
  /** What the user was made. */
  role: "Handled By" | "Holiday Cover";
  /** Who made them so, by display name (the e-mail for a user with none), for reading only: a name is no identity. Empty when unknown. */
  by: string;
  at: string;
  /** How many of its to-dos are open. */
  openCount: number;
  /** The first open to-dos' titles, in the Notes To-Do tab's order (starred first, then newest). */
  titles: string[];
}

/** Something a shipment's dates say needs doing, as Needs Attention lists it. */
export interface TrackingAttentionFlag {
  kind: "to_confirm" | "eta_passed" | "etd_passed" | "no_onward" | "no_event" | "not_told" | "not_released" | "tax_date" | "delivered_not_billed" | "free_time";
  /** urgent is red, attention amber. */
  severity: "urgent" | "attention";
  /** Whose desk it is. */
  area: "tracking" | "finance";
  label: string;
  detail: string;
}

export interface TrackingAttentionItem {
  id: string;
  jobNumber: string;
  customerId: string | null;
  customer: string;
  tradeDirection: string;
  status: string;
  flags: TrackingAttentionFlag[];
}

// ── Shipments → Managers (the operations managers' cockpit, Council Outlay 11) ──────────────

/** Which jobs the cockpit counts: all, or those travelling one way (lib/trackingEvents freightKindOf). */
export type OpsCockpitMode = "all" | "sea" | "air" | "rail" | "road";
/** Which jobs the cockpit counts by their Trade Direction. */
export type OpsCockpitDirection = "all" | "import" | "export" | "domestic";
/** A signal tile of the page, which the two cards can be narrowed to (?signal=): the kinds of tag each holds are lib/managersCockpit SIGNAL_FAMILIES. */
export type OpsCockpitSignal =
  | "cutoff"
  | "booking"
  | "customs"
  | "paperwork"
  | "free_time"
  | "delivery"
  | "departure"
  | "claim"
  | "request"
  | "not_user"
  | "away"
  | "todo"
  | "not_touched";

/** A row of a cockpit card: one active job - or a Master Job with no house yet - with everything that asks for a manager's look. */
export interface OpsCockpitRow {
  /** "job": a shipment. "masterJob": a Master Job with no shipment linked; then `id` is the Master Job's id, `jobNumber` its MCZ number, `status` is "", and the mode, direction and Handled By - which the filters go by - are the Master Job's own. */
  kind: "job" | "masterJob";
  /** The shipment's id (the Master Job's for a row of that kind). */
  id: string;
  jobNumber: string;
  customer: string;
  /** "sea" | "air" | "rail" | "road", "" when the job has no Freight Mode (the Sea filter still counts it, as the app reads such a job as sea). */
  mode: string;
  tradeDirection: string;
  status: string;
  /** Handled By as stored (an e-mail), "" when nobody. */
  handledBy: string;
  holidayCover: string;
  /** Where the row's first tag is best worked on: the shipment tab the web opens. */
  area: "tracking" | "customs" | "finance" | "details";
  /** Every signal of the job, the urgent ones first; each with its `kind`, the family the tiles filter the cards by. */
  tags: CockpitTag[];
  /** The master job the shipment is on: the page folds the rows of one vessel into one. Left out for none, or when the master jobs could not be read. */
  masterJob?: OpsCockpitMasterJob;
}

export interface OpsCockpitMasterJob {
  id: string;
  /** Its MCZ number. */
  number: string;
  /** "MSC ANNA 512W" by sea, once both the vessel and the voyage are typed; "" otherwise: then the master job stands for itself. */
  vessel: string;
}

export interface OpsCockpitList {
  /** Every row of the card; `rows` holds at most COCKPIT_LIST_LIMIT of them. */
  total: number;
  rows: OpsCockpitRow[];
}

/** Counts over the active jobs read, of the chosen mode, direction and Handled By. */
export interface OpsCockpitTiles {
  active: number;
  /** Rows with an urgent cut-off tag: a Closing, VGM, SI, AMS or ISF due today or by the next working day, or missed before the job departed. */
  cutoffsDue: number;
  noHandledBy: number;
  /** Handled By names somebody who is not an active user of the company; null when the users could not be read. */
  handledByNotUser: number | null;
  /** Rows with a booking tag: Booking Confirmation still Pending with the cargo ready or the ETD close. */
  bookingPending: number;
  /** An ETD or ETA that moved lately. */
  etdEtaMoved: number;
  /** A container's free time ending or over. */
  freeTime: number;
  /** Customs priority Urgent, not released, the deadline within 24 hours or passed. */
  customsUrgent: number;
  /** Tax date reached, not yet in Billing — the same rule as the list's unbilled-arrivals. */
  notReleased: number;
  openClaims: number;
  /** Master jobs not Done with a "needs a look" mark, by their own mode, direction and Handled By; null when they could not be read. */
  masterJobsToLook: number | null;
  /**
   * Per signal family (the `kind` of a tag: owner, not_user, cutoff, booking, cargo_ready, departure, arrival,
   * free_time, customs, paperwork, dangerous, bl, arrival_notice, delivery, warehouse, road, air,
   * request, import_instructions, remeasurement, status_stuck, credit, master_job, tracking,
   * billing, customer_told, todo, mention, not_touched): how many rows carry at least one tag of
   * it, after the filters. Every family is there, 0 for none.
   */
  signals: Record<string, number>;
  /**
   * Per signal tile (OpsCockpitSignal): how many rows carry a tag of any of its kinds, a row with
   * two of them once. Over every row of the page, whatever `signal` narrows the cards to. Every
   * tile is there, 0 for none.
   */
  families: Record<string, number>;
}

/** One person named in Handled By, over the active jobs of the chosen mode and direction. */
export interface OpsCockpitPerson {
  /** The e-mail in Handled By, "" for nobody. */
  handledBy: string;
  /** False when the e-mail is not an active user (nobody is none); null when the users could not be read. */
  isUser: boolean | null;
  active: number;
  /** Of those, the jobs on the URGENT card… */
  urgent: number;
  /** …and on the ATTENTION card. */
  attention: number;
  /** Active jobs where this person is the Holiday Cover. */
  covers: number;
  /** Their active jobs by how they travel (lib/trackingEvents freightKindOf): the four add up to `active`. */
  byMode: { sea: number; air: number; rail: number; road: number };
  /** Open to-dos past their day on the jobs they handle; null when the to-dos could not be read. */
  todosLate: number | null;
  /** @mentions of this person they have not read for 4 office hours or longer, on the jobs they handle or cover; null when not known. */
  mentionsUnread: number | null;
  /** Their jobs carrying a "Not touched since …" tag; null when the jobs' last touches could not be read. */
  notTouched: number | null;
  /** The oldest day one of their covers was set (YYYY-MM-DD); null when they cover nothing, or when that is not known. */
  coversSince: string | null;
  /** More active jobs than 1.5 times the median of the people with at least one - said only among three such people or more, and never of "nobody". */
  highLoad: boolean;
  /** Step 6 (D12): the last day of the absence they are on today (YYYY-MM-DD); null when not away, or when the absences could not be read. */
  awayUntil: string | null;
  /** The master jobs not Done that name them in Handled By; null, as the next two, when the master jobs could not be read. */
  masterJobs: number | null;
  /** Of those, the ones with a "needs a look" mark. */
  masterJobsToLook: number | null;
  /** The master jobs not Done they are the Holiday Cover of. */
  masterCovers: number | null;
}

/**
 * Whose jobs the cockpit counts: everyone's, or those handled by the users who report to the caller
 * (Settings → Users, "Reports to") - and, with them, those whose Handled By is no user of the company:
 * a report who was deactivated reports to nobody any more, and their jobs are every manager's to see.
 */
export type OpsCockpitReports = "all" | "mine";

/** One figure of the audit line: how often something a manager wants to know of happened. */
export interface OpsCockpitAuditItem {
  /**
   * prepayment_release | own_credit_check | own_document_approval | deleted | cancelled | tick_taken_back |
   * ata_atd_changed | warehouse_received_moved | handled_by_changed | requests_decided | handed_over |
   * cutoff_dismissed | release_requests_decided. The key GET /shipments/managers-audit lists the rows of.
   */
  key: string;
  count: number;
  /** Only on requests_decided and release_requests_decided, from 10 decided: the share approved, 0-1. Close to 1 is a rubber stamp. */
  approvalRate?: number;
}

/** The audit line: the company's last `days` days, whatever mode, direction or person the page is narrowed to. */
export interface OpsCockpitAudit {
  days: number;
  /** ISO time the line was read: kept for some minutes, it can be older than the cockpit's own `asOf`. */
  asOf: string;
  /** Every key whose part could be read, 0 for none; a key that is missing was not read and is named in `notKnown`. */
  items: OpsCockpitAuditItem[];
}

/** A row of the audit line's drill-down: one thing that happened on a job. */
export interface ManagersAuditRow {
  /** "" for a row about a master job. */
  shipmentId: string;
  /** The master job handed over; its number is in jobNumber. */
  masterJobId?: string;
  /** The job as it is called now; a deleted job keeps its number here. */
  jobNumber: string;
  /** Who did it, by e-mail; "" when the user is no longer known. */
  who: string;
  /** ISO time. */
  at: string;
  /** What happened, in a line. */
  what: string;
}

export interface ManagersAuditList {
  /** The newest first, at most 200. */
  rows: ManagersAuditRow[];
  /** True when there were more than listed. */
  capped: boolean;
}

export interface ShipmentsManagersCockpit {
  /** ISO time the answer was worked out. */
  asOf: string;
  /** The Prague business day (YYYY-MM-DD) every rule was judged on. */
  today: string;
  mode: OpsCockpitMode;
  direction: OpsCockpitDirection;
  /** The Handled By e-mail the tiles and cards are narrowed to, "nobody", or null for everyone. */
  handledBy: string | null;
  /** "mine": only the jobs handled by the users who report to the caller, and those whose Handled By is not a user - tiles, cards and `people` alike. */
  reports: OpsCockpitReports;
  /**
   * The signal tile the two cards are narrowed to, null for none. They are narrowed before they
   * are cut at their limit, so each card's `total` and first rows are those of the signal; the
   * tiles, `people` and the lines are not narrowed by it.
   */
  signal: OpsCockpitSignal | null;
  tiles: OpsCockpitTiles;
  urgent: OpsCockpitList;
  attention: OpsCockpitList;
  /**
   * Everyone named in Handled By on an active job of the chosen mode and direction (NOT narrowed
   * by handledBy: the page picks a person from it), the most active first; "" (nobody) is among
   * them when it has jobs. Somebody who only covers jobs is there too, with `active` 0. With
   * `reports` "mine": only the users who report to the caller, and whoever is not a user.
   */
  people: OpsCockpitPerson[];
  /** The audit line; null when none of it could be read (then `notKnown` says so). */
  audit: OpsCockpitAudit | null;
  /** The updates the warehouse and Trucking owe the jobs of the page (after its filters): waiting too long, or failed. */
  handover: OpsCockpitHandover;
  /** True when the company has more active jobs than were read (COCKPIT_JOB_LIMIT, the newest): the counts cover only those read. */
  capped: boolean;
  /** False when the company's own holidays could not be read: working days then skip only the weekends and the statutory public holidays. */
  holidaysKnown: boolean;
  /** What could not be read right now, in words for the page ("tracking events", "containers"…): it gave no signal, which is not the same as none (D29). Empty when everything was read. */
  notKnown: string[];
}

/**
 * The hand-over line (step 5, D30): over the jobs of the page - its mode, direction, Handled By
 * and "My reports" - the updates the warehouse and Trucking have for them that wait longer than
 * that module's own stale limit, and those that failed for good. A figure is null - not 0 - when
 * that module, or its updates, could not be read (`notKnown` says so).
 */
export interface OpsCockpitHandover {
  warehouseUpdatesWaiting: number | null;
  warehouseUpdatesFailed: number | null;
  truckingUpdatesWaiting: number | null;
  truckingUpdatesFailed: number | null;
}

/** A fact a read document states, for a person to look over. */
export interface TrackingReadFact {
  kind: string;
  label: string;
  occurredOn: string;
  place: string;
  vessel: string;
  note: string;
  /** The box it is about; "" for the shipment as a whole. */
  containerNumber: string;
  effect: "apply" | "propose" | "none";
  sets: string;
  /** The day it takes the place of on the shipment, "" for none: sent back with the fact kept, another one by now refuses it. */
  replaces: string;
  alreadyKept: boolean;
  refusal: string;
}

export interface TrackingVesselChange {
  vessel: string;
  voyage: string;
  /** The vessel and voyage it takes the place of, as the person was shown them: others by now refuse the change. */
  replaces?: { vessel: string; voyage: string };
}

/** The last free day a notice states, and the boxes it goes on. */
export interface TrackingLastFreeDayChange {
  day: string;
  containerIds: string[];
  containerNumbers: string[];
  /** The carrier's day these boxes have now, "" for none: sent back with the day kept, another one by now refuses it. */
  replaces: string;
}

/** A shipment's customer link as the desk sees it; the URL isn't kept. */
export interface ShipmentCustomerLink {
  createdAt: string;
  /** Who made it, by display name (the e-mail for a user with none), for reading only: a name is no identity. "" when the user is unknown. */
  createdBy: string;
  lastOpenedAt: string | null;
  /** The last day it opens; null until the job is delivered. */
  openUntil: string | null;
  /** False once the job is cancelled or that day has passed. */
  open: boolean;
}

/** One step on the customer's page. */
export interface PublicMilestone {
  key: string;
  label: string;
  leg: string;
  place: string;
  planned: string | null;
  actual: string | null;
  detail: string;
  /** "unconfirmed": the planned day passed with no actual; the page says "not yet confirmed", never "late". */
  state: "done" | "next" | "open" | "unconfirmed";
}

/** All a customer's link shows: nothing else leaves the app through it. */
export interface PublicShipmentStatus {
  /** Whose page it is; "" when it couldn't be read. */
  ourCompany: string;
  reference: string;
  customerReference: string;
  direction: string;
  freightMode: string;
  pol: string;
  pod: string;
  vessel: string;
  containers: string[];
  /** Where the goods start and end when that is not the port (user council E10: "Ningbo → Hamburg" left out Praha); "" when not known. */
  origin: string;
  destination: string;
  /** The pieces, their package type and the gross weight as the job page shows them (the cargo lines', else the typed values); "" when not known. */
  pieces: string;
  packageType: string;
  /** "1,200" (kg) */
  weightKg: string;
  /** Our company's general phone and e-mail (the invoicing details), for the page's contact line; never a person's. "" when not set. */
  ourPhone: string;
  ourEmail: string;
  milestones: PublicMilestone[];
  /**
   * The cargo is ready for pick-up in our warehouse (Owl Council 2, S9): in, every release line clear but the driver's PIN,
   * the release's prepayment stop clear, and the shipment says the customer collects it (Test Council S5-01, S5-02).
   */
  pickupReady: boolean;
  /** The cargo is in our warehouse and the page does not ask the customer to collect it (Test Council S5-01, S5-02). */
  inWarehouse: boolean;
  /**
   * The proofs of delivery the customer may download (Owl Council 3, S5): PODs of our road deliveries, checked by
   * our team, not voided or replaced. Downloaded at /public/shipment-status/<token>/pods/<id>.
   */
  pods: PublicPod[];
  asOf: string;
}

/** A POD on the customer's page. */
export interface PublicPod {
  id: string;
  fileName: string;
  /** When the goods were delivered; null when not known */
  deliveredAt: string | null;
}

/** One box's free time at the carrier, on the Tracking tab. */
export interface TrackingContainerClock {
  containerId: string;
  containerNumber: string;
  freeTimeDays: number | null;
  freeTimeFrom: string;
  /** The last free day the carrier stated; null when it is only counted. */
  lastFreeDayStated: string | null;
  state: "unknown" | "not_started" | "running" | "ending" | "chargeable" | "returned";
  startDay: string | null;
  lastFreeDay: string | null;
  daysLeft: number | null;
  chargeableDays: number;
  stopDay: string | null;
}

export interface TrackingReadingPreview {
  facts: TrackingReadFact[];
  /** The last free days it states, one entry per day and the day it replaces, when the job has boxes that run a clock. */
  lastFreeDayChanges: TrackingLastFreeDayChange[];
  /** The vessel and voyage it names, when they differ and nothing has sailed yet. */
  vesselChange: TrackingVesselChange | null;
  containersFound: string[];
  otherShipment: boolean;
}

/** One house of a master job on the master job's Tracking tab. */
export interface MasterJobTrackingHouse {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  departed: string | null;
  arrived: string | null;
  customsCleared: boolean;
  customsStatus: string;
  gateIn: string | null;
  delivered: string | null;
  lastEvent: string;
}

export interface ShipmentTracking {
  /** Free time per box; empty for a job that runs no clock. */
  containerClocks: TrackingContainerClock[];
  customerNotices: TrackingCustomerNotice[];
  events: TrackingEventItem[];
  /** Empty when nothing can be recorded here: a road job's stamps are set in Trucking. */
  recordable: TrackingRecordableKind[];
  /** Whether this person may change the shipment's details, which confirming a date and striking an event take. */
  mayChangeDetails: boolean;
  /** Whether it was not in its master job's box (Short-shipped): what is recorded here then stays on it alone. */
  leftBehind: boolean;
  milestones: TrackingMilestone[];
  changes: TrackingChange[];
  /** The log holds more than the newest rows read. */
  changesCapped: boolean;
  attention: TrackingAttention[];
  ticks: TrackingTick[];
  taxDate: TrackingTaxDate;
}

// ── Main search (the app-wide search in the top bar) ──────────────────────────

/** GET /search/shipments and GET /search/master-jobs: the typed text and how many rows to give. */
export interface SearchShipmentsRequest {
  /** What was typed; fewer than 2 characters (trimmed) give no rows. */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A shipment found by the main search. */
export interface SearchShipmentItem {
  id: string;
  jobNumber: string;
  customer: string;
  customerId: string | null;
  pol: string;
  pod: string;
  status: string;
  tradeDirection: string;
  freightMode: string;
  /** Estimated departure, YYYY-MM-DD; null when not known. */
  etd: string | null;
  /** Estimated arrival, YYYY-MM-DD; null when not known. */
  eta: string | null;
}

export interface SearchShipmentsResponse {
  /** The newest matching shipments, at most `limit`. */
  items: SearchShipmentItem[];
  /** How many shipments match in all. */
  total: number;
  /** The jobs could not be looked for by their customs invoice's number just now (Invoicing did not answer). Left out otherwise. */
  customsInvoicesNotRead?: boolean;
}

/** GET /search/master-jobs: the typed text and how many rows to give. */
export interface SearchMasterJobsRequest {
  /** What was typed; fewer than 2 characters (trimmed) give no rows. */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A master job found by the main search. */
export interface SearchMasterJobItem {
  id: string;
  mczNumber: string;
  masterBolNumber: string;
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  /** Its live house shipments. */
  shipmentCount: number;
  /** How it travels - its own Freight Mode, or its houses' one: an air one's Master B/L is a MAWB. */
  freightMode?: string;
}

export interface SearchMasterJobsResponse {
  /** The newest matching master jobs, at most `limit`. */
  items: SearchMasterJobItem[];
  /** How many master jobs match in all. */
  total: number;
}

/** GET /search/containers: the typed text and how many rows to give. */
export interface SearchContainersRequest {
  /** What was typed; a container is looked for from 4 characters (spaces left out). */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A container found by the main search, on the job it is on. */
export interface SearchContainerItem {
  /** The container row's id: the job's Container Details opens on it. */
  id: string;
  containerNumber: string;
  type: string;
  shipmentId: string;
  jobNumber: string;
  /** The job's master job, when it is on one. */
  masterJobId: string | null;
  mczNumber: string | null;
}

export interface SearchContainersResponse {
  /** The matching containers of the newest jobs, at most `limit`. */
  items: SearchContainerItem[];
  /** How many containers match in all. */
  total: number;
}

/** One shipment file as another service shows it: its name, type and signed link (it lasts an hour). */
export interface AttachmentFileLink {
  fileName: string;
  fileType: string;
  contentUrl: string;
}

/** A live shipment a document reading made already for a House B/L. */
export interface ReadingShipmentMatch {
  /** The House B/L as it was asked for. */
  houseBol: string;
  shipmentId: string;
  jobNumber: string;
  /** The live master job it is on, or null. */
  masterJob: { id: string; mczNumber: string; masterBolNumber: string } | null;
  cancelled: boolean;
}

/** What a document reading made already: shipments by House B/L, the master job of the Master B/L. */
export interface ReadingMatches {
  shipments: ReadingShipmentMatch[];
  masterJob: { id: string; mczNumber: string } | null;
}

// ─── Shipments → Managers, step 3: what a manager does (builder M's block; keep additions inside it) ───

/** What a release request asks to be released: the House BoL, or the cargo from the warehouse (Warehouse Released). */
export type ReleaseRequestWhat = "house_bol" | "warehouse";

/**
 * A request to release a job the prepayment stop holds, as the screens show it. Approving releases nothing: an
 * approved request is a pass for that job and that release - the release then goes through for whoever on the
 * job makes it, once, while the pass is good (`usable`, `validUntil`).
 */
export interface ReleaseRequestItem {
  id: string;
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** The job's Freight Mode: an air job's "house_bol" is its house air waybill. */
  freightMode: string;
  what: ReleaseRequestWhat;
  /** Why the one asking wants it released. */
  reason: string;
  /** closed: the job was released another way - while the request still waited (nobody answered it), or before its approval was used. */
  status: "pending" | "approved" | "rejected" | "closed";
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  /** "" while pending, and on a request closed while it waited. One closed after it was approved keeps who approved it. */
  decidedByName: string;
  /** null while pending, and on a request closed while it waited. One closed after it was approved keeps when. */
  decidedAt: string | null;
  /** The manager's reason, required either way: to release all the same (approved), or why not (rejected). Kept when the request is closed afterwards. */
  comment: string;
  answerSeenAt: string | null;
  /** When the approval was used for the release; null while it was not. */
  usedAt: string | null;
  /** Who released with it (their e-mail); "" while it was not used. */
  usedByName: string;
  /** Approved: until when it can be used (7 days from the decision). null otherwise. */
  validUntil: string | null;
  /** Approved, not used and not run out: the release goes through now. Worked out when the answer was made. */
  usable: boolean;
  /** Closed: when - the job was released another way, or the request was withdrawn. null otherwise. */
  closedAt: string | null;
  /** Closed: "released" (the job was released another way) or "withdrawn" (by whoever asked while it waited, or by a manager before the approval was used). null otherwise. */
  closedWhy: ReleaseRequestClosedWhy | null;
  /** Withdrawn: who withdrew it, as named then. "" otherwise. */
  closedByName: string;
  /** Withdrawn: why. "" otherwise. */
  closeReason: string;
}

/** Why a release request was closed. */
export type ReleaseRequestClosedWhy = "released" | "withdrawn";

/** The jobs a person handles, for handing them all over at once (X9, K18). */
export interface HandOverJobsAnswer {
  /** At most HAND_OVER_MAX_JOBS active jobs with this person in Handled By, the oldest first: those one hand-over takes. */
  jobs: HandOverJobItem[];
  /** How many active jobs name this person in Handled By (in the mode and direction asked): more than `jobs` holds when there are over 200. */
  total: number;
  /** The person's master jobs that are not Done, in the same mode and direction: at most HAND_OVER_MAX_JOBS, the oldest first. */
  masterJobs: HandOverJobItem[];
  /** How many of those there are in all. */
  masterJobsTotal: number;
}

/** A job of a hand-over, with its people as stored. */
export interface HandOverJobItem {
  id: string;
  jobNumber: string;
  handledBy: string;
  holidayCover: string;
}

/** A job a hand-over left as it was, and why. */
export interface HandOverSkipped {
  shipmentId: string;
  /** "" when the job was not found. */
  jobNumber: string;
  why: string;
}

/** A master job a hand-over left as it was, and why. */
export interface HandOverSkippedMasterJob {
  masterJobId: string;
  /** "" when it was not found. */
  mczNumber: string;
  why: string;
}

/** What a hand-over of many jobs did. */
export interface HandOverResult {
  /** Jobs whose Handled By or Holiday Cover changed. */
  changed: number;
  skipped: HandOverSkipped[];
  masterJobsChanged: number;
  masterJobsSkipped: HandOverSkippedMasterJob[];
}

/** A missed cut-off a manager dismissed (lib/cutoffDismissals). */
export interface CutoffDismissalItem {
  id: string;
  shipmentId: string;
  cutoff: "closingDate" | "vgmClosing" | "siClosing" | "amsDeadline" | "isfDeadline";
  /** The date the cut-off had when it was dismissed (YYYY-MM-DD): it stays dismissed while it keeps this date. */
  cutoffDate: string;
  reason: string;
  dismissedByName: string;
  dismissedAt: string;
}

/** What a manager's nudge left on the job. */
export interface NudgeResult {
  /** The to-do on the job's Notes To-Do tab. */
  note: ShipmentNoteItem;
  /** Who the chat line tagged (their e-mails), so it is under their bell: the job's Handled By and Holiday Cover, as far as they are users. */
  told: string[];
}

/** How many active jobs name a person, for the Users page's warning before one is deactivated. */
export interface HandledByCount {
  /** Active jobs with this e-mail in Handled By. */
  handledBy: number;
  /** Active jobs with this e-mail in Holiday Cover. */
  covers: number;
  /** Master jobs with this e-mail in Handled By, but for those whose shipments are all invoiced, cancelled ones aside. */
  masterHandledBy?: number;
  /** The same, in Holiday Cover. */
  masterCovers?: number;
}

// ─── end of builder M's block ───

// ─── Shipments → Managers, step 4: the Money tab (builder S's block; keep additions inside it) ───

/** An amount in its own currency. Amounts of different currencies are never added (D24). */
export interface MoneyAmount {
  currency: string;
  amount: number;
}

/** One money signal of a job, as a tag: its words, whether it is urgent, and its family (lib/managersMoney MONEY_SIGNAL_KINDS). */
export interface OpsMoneyTag {
  text: string;
  urgent: boolean;
  /** margin | not_invoiced | unticked | cost_after_billing | accrual | supplier_invoice | haulier_invoice | cost_claim | credit | not_recharged */
  kind: string;
}

/** A row of a Money card: one job - active, or invoiced within the last 90 days - with everything its money asks of a manager. The web opens it on its Costs tab. */
export interface OpsMoneyRow {
  id: string;
  jobNumber: string;
  customer: string;
  /** "sea" | "air" | "rail" | "road", "" when the job has no Freight Mode - as on the cockpit's rows. */
  mode: string;
  tradeDirection: string;
  status: string;
  /** Handled By as stored (an e-mail), "" when nobody. */
  handledBy: string;
  holidayCover: string;
  /** The job reads Invoicing Status "Invoiced": no active job - it is here for a loss, a supplier invoice after billing, estimates nobody invoiced, supplier invoices, a cost claim or what was not recharged. */
  invoiced: boolean;
  /** Every money signal of the job, the urgent ones first. */
  tags: OpsMoneyTag[];
}

export interface OpsMoneyList {
  /** Every row of the card; `rows` holds at most 200 of them. */
  total: number;
  rows: OpsMoneyRow[];
}

/**
 * One person's money, over the jobs they are named on in Handled By (of the chosen mode and
 * direction, and with "My reports" only the caller's reports'; not narrowed by the Handled By
 * filter) - the jobs that read Invoiced since lately too, except in the work not yet invoiced.
 * No ranking (D27): the cockpit's people order, by their active jobs. A figure whose part could
 * not be read is null, never 0 (D29).
 */
export interface OpsMoneyPerson {
  /** The e-mail in Handled By, "" for nobody. */
  handledBy: string;
  /** False when the e-mail is not an active user (nobody is none); null when the users could not be read - as on the cockpit's people. */
  isUser: boolean | null;
  /** Their active jobs (those that read Invoiced are none): what the people are ordered by. */
  active: number;
  /** Work not yet invoiced on their jobs - an invoiced job's charge added after invoicing too - per currency ([] for none); null when Invoicing could not be read. */
  notYetInvoiced: MoneyAmount[] | null;
  /** Their jobs whose profit is below zero, at any stage - still being worked on, in Billing or invoiced (a job whose margin is not known is none of them); null when the selling and cost lines could not be read. */
  jobsAtLoss: number | null;
  /** Estimated buy lines with no supplier invoice yet, on their jobs; null when Invoicing could not be read. */
  estimatesOpen: number | null;
  /** Supplier invoices of their jobs waiting for approval, each once however many of their jobs it is on; null when Invoicing could not be read. */
  supplierInvoicesWaiting: number | null;
  /** Open cost claims on their jobs; null when the cost claims could not be read. */
  costClaimsOpen: number | null;
}

export interface OpsMoneyTiles {
  /** Work not yet invoiced on the jobs counted - the active ones, and a charge added after invoicing on one that reads Invoiced - per currency ([] for none); null when Invoicing could not be read. */
  notYetInvoiced: MoneyAmount[] | null;
  /** The same as one CZK figure at the latest ČNB sheet - the only place currencies are added - with `label` "at the latest ČNB rate (dd.mm.)", or "(ČNB rate of dd.mm., newer not imported)" when a newer fixing should be stored and is not; `label` is "" when every amount is in CZK already (no rate was used: the page shows no CZK line). Null when a currency has no rate that day (`notKnown` names it) - and when Invoicing could not be read. */
  notYetInvoicedCzk: { amount: number; label: string } | null;
  /** How many of the jobs counted have work not yet invoiced; null when Invoicing could not be read. */
  notYetInvoicedJobs: number | null;
  /** Per signal family: the rows carrying a tag of that kind. Every family is there, 0 for none - but see `signalsNotKnown`. */
  signals: Record<string, number>;
  /** The families that could not be judged in this answer (their part was not read): their 0 in `signals` says nothing and the page shows no figure for them. */
  signalsNotKnown: string[];
  /** Jobs whose margin could not be worked out - a ČNB rate is missing, or the job's rates are not fixed yet and could not be read (`notKnown` says how many of each); null when Invoicing could not be read. */
  marginNotKnown: number | null;
}

/**
 * A job with work not yet invoiced, as "Work not yet invoiced … in N jobs" opens them (user council M4): every job the
 * headline counts, not only those a signal names - a job not yet due for invoicing too.
 */
export interface OpsMoneyUnbilledJob {
  id: string;
  jobNumber: string;
  customer: string;
  status: string;
  /** The job reads Invoicing Status "Invoiced": what is left to bill is a charge added after invoicing. */
  invoiced: boolean;
  /** Handled By as stored (an e-mail), "" when nobody. */
  handledBy: string;
  holidayCover: string;
  /** The work not yet invoiced on the job, one amount per currency - never added across. */
  notYetInvoiced: MoneyAmount[];
}

export interface OpsMoneyUnbilledList {
  /** Every job the headline counts (`tiles.notYetInvoicedJobs`); `rows` holds the newest 200 of them. */
  total: number;
  rows: OpsMoneyUnbilledJob[];
}

/** GET /shipments/managers-money: the Money tab of Shipments → Managers. Read-only; its facts are kept for five minutes per company, mode, direction and "My reports" - picking a Handled By reads nothing. */
export interface ShipmentsManagersMoney {
  /** When the facts were read (the answer may be up to five minutes old). */
  asOf: string;
  /** The Prague business day everything was judged on. */
  today: string;
  mode: OpsCockpitMode;
  direction: OpsCockpitDirection;
  /** The Handled By e-mail the tiles and cards are narrowed to, "nobody", or null for everyone. */
  handledBy: string | null;
  reports: OpsCockpitReports;
  tiles: OpsMoneyTiles;
  /** The jobs "Work not yet invoiced" counts, by job number; null when Invoicing could not be read (as the tile's figures). */
  notYetInvoicedList: OpsMoneyUnbilledList | null;
  urgent: OpsMoneyList;
  attention: OpsMoneyList;
  people: OpsMoneyPerson[];
  /** The company has more active jobs - or more jobs invoiced within the last 90 days - than were read. */
  capped: boolean;
  /** False when the company's own holidays could not be read: working days then skip only weekends and the statutory holidays. */
  holidaysKnown: boolean;
  /** What could not be read, in the words the page shows: it gives no figure and no signal. */
  notKnown: string[];
}

// ─── end of builder S's block ───

// ─── Step 6, builder B: the job's own new fields (Council Outlay 11, D22, D31) ───

/**
 * The fields of a shipment step 6 added (ShipmentItem extends this): the import's B/L in hand, why
 * it was cancelled, and the users its Handled By / Holiday Cover name.
 */
export interface ShipmentStep6Fields {
  /** The shipment's own release: the day its original B/Ls arrived, YYYY-MM-DD; null until then. On no master job it clears "Master BoL is an OBL, not in hand" too (else masterJobRelease does). */
  originalsReceivedDate: string | null;
  /** The day the telex release came, YYYY-MM-DD; null until then. As originalsReceivedDate. */
  telexReleaseReceivedDate: string | null;
  /** The day the delivery order was issued, YYYY-MM-DD; null until then. */
  deliveryOrderDate: string | null;
  /** Why the job was cancelled: required in the write that sets status "Cancelled Shipment"; "" for none. Kept when the job is un-cancelled. */
  cancelReason: string;
  /** The user Handled By names, by id: an active user of the company when it was last written; null for nobody or a name that is no user. Never written by a client. */
  personInChargeUserId: string | null;
  /** The user Holiday Cover names, by id (as personInChargeUserId). */
  holidayCoverUserId: string | null;
}

/** POST /internal/shipments/user-links/backfill (the daily cron): how the ids of Handled By / Holiday Cover were filled. */
export interface UserLinksBackfillResult {
  /** Companies whose live jobs were looked at. */
  companies: number;
  /** Of those, how many could not be done (logged; tried again on the next run). */
  failed: number;
  /** Jobs whose Handled By or Holiday Cover id was set or cleared. */
  changed: number;
}

// ─── end of builder B's step 6 block ───

// ─── Step 6, builder C: cargo claims' life, claim time limits, a job's history (Council Outlay 11, D20, D21) ───

/** Where a claim on the shipment (cargo) stands: open · notified (the carrier was) · with_insurer · settled · rejected · withdrawn. */
export type CargoClaimStatus = "open" | "notified" | "with_insurer" | "settled" | "rejected" | "withdrawn";
/** A claim's status of either kind: a claim on costs has ClaimStatus, a cargo claim CargoClaimStatus. */
export type AnyClaimStatus = ClaimStatus | CargoClaimStatus;
/** How a job travels, as the claim time limits are kept by. */
export type ClaimMode = "sea" | "air" | "rail" | "road";

/** One claim of a shipment as the Claim tab shows it (ClaimItem with a cargo claim's life). */
export interface ShipmentClaimView {
  id: string;
  shipmentId: string;
  kind: ClaimKind;
  /** Damaged | Incomplete | Undamaged | Lost (cargo claims) */
  cargoState: string;
  note: string;
  supplier: string;
  invoiceNumber: string;
  reason: string;
  /** Disputed amount, with currency, as typed (free text, from before claimAmount). */
  amount: string;
  /** The day the supplier (cost) or the carrier (cargo: "carrier notified on") was given notice; null when not yet. */
  noticeDate: string | null;
  createdAt: string;
  /** When it was last saved: sent back as `expectedUpdatedAt`, so a save from an old window is refused. */
  updatedAt: string;
  /** Of a claim on costs: the supplier invoice it is raised against; null when none. */
  supplierInvoiceId: string | null;
  /** On the list only, of an open claim raised against none: the unpaid supplier invoice of the job with its number, whose payment it holds. */
  heldInvoiceId?: string;
  /** The amount claimed as a decimal ("120.50"), of either kind; null when not given. */
  claimAmount: string | null;
  /** 3-letter currency of claimAmount; "" when not given. */
  claimCurrency: string;
  /** Cost: open | accepted | rejected | withdrawn. Cargo: open | notified | with_insurer | settled | rejected | withdrawn. */
  status: AnyClaimStatus;
  /** Whether it is still open: cargo until settled, rejected or withdrawn; cost until accepted, rejected or withdrawn. */
  isOpen: boolean;
  /** When it was closed; null while open. */
  closedAt: string | null;
  /** Who closed it, by e-mail; "" while open. */
  closedBy: string;
  /** Cargo: who looks after it (a user of the company); null for nobody. */
  ownerUserId: string | null;
  /** Cargo: the owner's e-mail as it was when they were named; "" for nobody. */
  ownerName: string;
  /** Cargo: the day the insurer was notified, YYYY-MM-DD; null when not yet. */
  insurerNotifiedOn: string | null;
  /** Cargo, with the time limits on: the carrier was notified after the deadline and no manager has confirmed yet that the insurer knows (Owl Council 4, K26). */
  lateNoticeOpen: boolean;
  /** Who confirmed that the insurer knows of the late notice, and when; null when nobody has. */
  lateNoticeConfirmed: { at: string; by: string } | null;
  /** Cargo: the amount settled as a decimal; null when not given. */
  settledAmount: string | null;
  /** 3-letter currency of settledAmount; "" when not given. */
  settledCurrency: string;
  /** Cargo, with the time limits on: what the deadlines count from - the actual delivery, else the ATA; null when off or the job has neither. */
  deadlineFrom: "delivery" | "arrival" | null;
  /** Cargo, with the time limits on: the last day the carrier may be notified; null when not counted. */
  noticeDeadline: string | null;
  /** Cargo, with the time limits on: the day a suit is time-barred; null when not counted. */
  suitDeadline: string | null;
  /** On the list only: what noticeDeadline's day is when it is no working day ("Saturday", "Sunday", "public holiday"). */
  noticeDeadlineOff?: string;
  /** The same of suitDeadline's day. */
  suitDeadlineOff?: string;
  /**
   * A claim against a haulier decided in Trucking (Owl Council 3, D15): the delivery exception it came from;
   * null for a claim raised here. Its status decides the haulier's invoice in Trucking.
   */
  truckingExceptionId: string | null;
  /** A cargo claim opened by a damage or shortage recorded in Trucking (Owl Council 3, S5); null otherwise. */
  truckingCargoExceptionId: string | null;
}

/** A claim's fields as they are sent: ClaimInput with a cargo claim's own. "" clears a field. */
export interface ClaimChangeInput {
  cargoState?: string;
  note?: string;
  supplier?: string;
  invoiceNumber?: string;
  reason?: string;
  amount?: string;
  /** yyyy-mm-dd; "" takes it back. Of a cargo claim: the day the carrier was notified. */
  noticeDate?: string;
  /** Claims on costs only: the supplier invoice's id; "" unties it. */
  supplierInvoiceId?: string;
  /** Either kind: a decimal with at most 2 places ("120.50"); "" clears it. */
  claimAmount?: string;
  /** Either kind: a 3-letter code ("EUR"); "" clears it. */
  claimCurrency?: string;
  /** Cost: open | accepted | rejected | withdrawn. Cargo: open | notified (needs noticeDate) | with_insurer (needs insurerNotifiedOn) | settled (needs settledAmount and settledCurrency) | rejected | withdrawn. A closing one is stamped when and by whom. */
  status?: string;
  /** Cargo only: the owner, an active user of the company by id; "" for nobody. A new cargo claim's owner is its creator unless given. */
  ownerUserId?: string;
  /** Cargo only: yyyy-mm-dd; "" takes it back. */
  insurerNotifiedOn?: string;
  /** Cargo only: a decimal with at most 2 places; "" clears it. */
  settledAmount?: string;
  /** Cargo only: a 3-letter code; "" clears it. */
  settledCurrency?: string;
}

/** GET /shipments/:shipmentId/claims. */
export interface ShipmentClaimsAnswer {
  claims: ShipmentClaimView[];
  /** Whether the company's claim time limits are switched on (the deadlines are then given on the cargo claims). */
  timeLimitsOn: boolean;
  /** Whether the caller may add and change the job's claims on the shipment (cargo): its Handled By, its Holiday Cover or a manager (a job nobody is named on: anyone). */
  mayEdit: boolean;
  /** Whether the caller may add and change its claims on costs: always - every user of the company may (D15, Accounts Payable's "Raise claim"). */
  mayEditCost: boolean;
  /** Whether the caller may change the status, amount and currency of a claim raised in Trucking (`truckingExceptionId`): a manager only (Test Council S7-02). */
  mayDecideTruckingClaims: boolean;
  /** The claims on the shipment the caller may change though `mayEdit` is false: those they are the named owner of (K23). They add none and delete none. */
  ownedClaimIds: string[];
  /** Whether the caller may delete one, of either kind: a manager only. */
  mayDelete: boolean;
}

/** One mode's numbers. */
export interface ClaimModeLimits {
  /** Days after delivery (else the ATA) the carrier must be notified within: 1-365. */
  noticeDays: number;
  /** Months after delivery (else the ATA) a suit is time-barred: 1-120. */
  suitMonths: number;
}

export interface ClaimModesLimits {
  sea: ClaimModeLimits;
  air: ClaimModeLimits;
  rail: ClaimModeLimits;
  road: ClaimModeLimits;
}

/** GET / PUT /shipments/claim-time-limits. */
export interface ClaimTimeLimitsSettings {
  /** Switched on: the Claim tab shows the deadlines and Shipments → Managers tags them. Off by default. */
  enabled: boolean;
  /** The numbers kept (the general practice while never saved). */
  limits: ClaimModesLimits;
  /** General practice - not confirmed with the insurer: what a company starts with. */
  generalPractice: ClaimModesLimits;
  /** Whether the company ever saved them. */
  saved: boolean;
  /** Who switched them on with these numbers, by e-mail; "" while off. */
  confirmedBy: string;
  /** When; null while off. */
  confirmedAt: string | null;
  /** Who saved them last, by e-mail; "" when never saved. */
  updatedBy: string;
  updatedAt: string | null;
}

/** One change in a job's history (shipment_audit), for managers. */
export interface ShipmentHistoryEntry {
  id: string;
  /** The field's key as stored ("estimatedArrival", "claimStatus", "task:<key>", …). */
  field: string;
  /**
   * The label of an entry the app writes itself (a claim, a hand-over, a nudge, a tick taken back,
   * a deletion…). Null for a field of the job: the API keeps no catalogue of the job's field labels -
   * the web labels it from its own (lib/columnConfig), else shows the key.
   */
  label: string | null;
  oldValue: string | null;
  newValue: string | null;
  /** Whether a value was too long and is cut. */
  cut: boolean;
  changedAt: string;
  userId: string;
  /** Who, as named now; "former user" for a user since removed; "" when the names could not be read (namesKnown false). */
  userName: string;
  /** Their e-mail; "" for a former user, or when not known. */
  userEmail: string;
}

/** GET /shipments/:shipmentId/history. */
export interface ShipmentHistoryPage {
  /** Newest first. */
  entries: ShipmentHistoryEntry[];
  /** Pass as `before` for the next (older) page; null when there is none. */
  nextBefore: string | null;
  /** False when the users' names could not be read (the look-up failed): the entries then carry the user ids only. */
  namesKnown: boolean;
}

// ─── end of builder C's step 6 block ───

// ─── Shipments → Managers, step 6: absences and the dated Holiday Cover (builder A's block; keep additions inside it) ───

/** An absence as the cover job hands it to one company's run (auth's absences in force or ended lately; lib/absenceCover). */
export interface AbsenceCoverAbsence {
  id: string;
  companyId: string;
  userId: string;
  userEmail: string;
  userName: string;
  /** Prague days, YYYY-MM-DD, both included. */
  fromDate: string;
  toDate: string;
  /** It covers today. */
  inForce: boolean;
  /** The cover's e-mail; null for none, or a cover who is no user any more. */
  coverEmail: string | null;
}

/** What one company's run of the cover job did. */
export interface AbsenceCoverResult {
  /** Jobs whose Holiday Cover it set. */
  set: number;
  /** Jobs whose Holiday Cover it cleared. */
  cleared: number;
  /** Rows it closed without touching the job: somebody changed the cover since, or the job is gone. */
  left: number;
  /** Rows that went over to the user's next absence naming the same cover. */
  moved: number;
  /** Jobs it could not write just now (tried again by the next run). */
  failed: number;
}

// ─── end of builder A's block ───

/** A Co-Loading service, as its tile and its page show it (lib/coLoadingService). */
export interface CoLoadingServiceItem {
  id: string;
  name: string;
  /** The shipments' Service Name it stands for: ISHA | Domestic */
  serviceName: string;
  /** weekly | bi_weekly | ad_hoc */
  frequency: string;
  /** import | export */
  direction: string;
  /** sea_lcl | sea_fcl | air | rail | road */
  mode: string;
  origin: string;
  destination: string;
  note: string;
  createdByName: string;
  createdAt: string;
  /** When a manager closed it: its tile is hidden from users, nothing new goes in. Null while open. */
  closedAt: string | null;
  /** Who closed it, as named then; "" while open. */
  closedByName: string;
  /** A lower cargo weight for the inland leg between the port and the hub, in kg; null for none. */
  inlandWeightKg: number | null;
  /** Days from departure to the port of discharge (Owl Council 2, S7); null while not known. */
  transitDays: number | null;
  /** Days from the arrival at the port until the cargo is available at the hub; null while not known. */
  hubDays: number | null;
  /** Where customers bring their cargo, as a booking confirmation gives it; "" while nobody has set it. */
  deliverTo: string;
  /** The handling agent at the origin (import) or the destination (export): a company of the Customer Database; null for none. */
  handlingAgentId: string | null;
  /** Our people who hear in the bell what that agent does and asks, by user id; empty: the managers do. */
  coordinatorIds: string[];
  /** Whether the agent of an export service sees every shipment of a box by name once it is closed for cargo. */
  agentManifest: boolean;
  /**
   * On the list of services only: another open service that takes the same Service Name's shipments
   * by the same kind of freight - two made before the lane rule, or at the same moment - by its name
   * (Test Council S1-13). Left out when there is none.
   */
  sameLaneAs?: string;
  /** On a service read by itself only: how many requests and files of its handling agent wait for us. Until they are answered it is not closed, nor given another agent. */
  agentWaiting?: number;
}

/** A sailing as the handling agent of its service sees it in the agent portal (lib/coLoadingAgent). No money, nobody of ours named. */
export interface AgentSailing {
  id: string;
  serviceId: string;
  /** Its service's name: "Import from Shanghai". */
  serviceLabel: string;
  /** import | export */
  direction: string;
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  containerCount: number;
  /** The day cargo must be in by and its hour ("" for the whole day), and the same for the documents. */
  cutoffDate: string | null;
  cutoffTime: string;
  docsCutoffDate: string | null;
  docsCutoffTime: string;
  departureDate: string | null;
  /** From the departure and the service's transit days; null where not known. */
  etaPort: string | null;
  availableAtHub: string | null;
  /** The arrival its Master Job holds, which goes before the estimate; null when it holds none. */
  masterJobArrival: { estimatedArrival: string | null; actualArrival: string | null; availableAtHub: string | null } | null;
  stage: "open" | "closed" | "departed" | "arrived" | "devanned";
  fill: BoxFill;
  /** The room left to the box's limits, in cbm and kg; negative when over; null where the box has no such meter. */
  free: { cbm: number | null; kg: number | null };
  /** How many of the counted shipments in it name the agent's company as their Agent. */
  ownShipments: number;
  /** How many of its bookings on the sailing wait for us. */
  ownBookings: number;
  /** How many of its bookings on the sailing we refused. */
  ownRefused: number;
}

/** A shipment in the box that names the agent's company as its Agent. */
export interface AgentShipment {
  id: string;
  jobNumber: string;
  houseBolNumber: string;
  shipper: string;
  consignee: string;
  customer: string;
  /** Cancelled: listed, not in the totals. */
  cancelled: boolean;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  /** W/M: the greater of its tonnes and its cbm. */
  freightTons: number;
  weightMissing: boolean;
  volumeMissing: boolean;
  notStackable: boolean;
  dangerous: boolean;
  /** "UN 1263 · class 3", each once. */
  adr: string[];
  outOfGauge: boolean;
  temperatureControlled: boolean;
  loadState: "booked" | "in_hub" | "loaded" | "short_shipped";
  /** Why it was left behind, or how many of its colli were loaded, in words: "No space: 3 pallets too high", "6 of 10 colli"; "" for neither. */
  loadNote: string;
}

/** A sailing's box as the agent portal shows it: BoxUtilization's meters and totals, the agent's own shipments, the rest as figures only. */
export interface AgentBox {
  containerType: string;
  capacity: BoxUtilization["capacity"];
  volume: BoxMeter | null;
  weight: BoxMeter | null;
  fullPct: number | null;
  limitedBy: "volume" | "weight" | null;
  totals: { shipments: number; colli: number; weightKg: number; volumeCbm: number; freightTons: number };
  missing: { weight: number; volume: number };
  own: AgentShipment[];
  /** Its bookings still waiting, the oldest first. */
  bookings: AgentBooking[];
  /** All other counted cargo, figures only, the biggest first: whose it is, is not said. `waiting`: another agent's booking we have not accepted yet. */
  others: AgentOtherCargo[];
}

/** Other cargo in the box. `named`: on an export box closed for cargo, whose it is by its papers - never our customer, nor any money. */
export interface AgentOtherCargo {
  colli: number;
  weightKg: number;
  volumeCbm: number;
  freightTons: number;
  waiting: boolean;
  named?: { houseBolNumber: string; shipper: string; consignee: string; dangerous: boolean; adr: string[] };
}

/** A container of the box as the agent who filled it gives it; "" and null for what it does not say yet. */
export interface AgentBoxContainer {
  containerNumber: string & MaxLen<40>;
  sealNumber: string & MaxLen<200>;
  tareKg: number | null;
  /** The container with its cargo. */
  vgmKg: number | null;
}

/** What the handling agent of an import service gives of the box (lib/coLoadingAgentBox). */
export interface AgentBoxDetails {
  masterBolNumber: string & MaxLen<300>;
  bookingNumber: string & MaxLen<300>;
  /** YYYY-MM-DD */
  stuffingDate: (string & MaxLen<10>) | null;
  containers: AgentBoxContainer[] & MaxLen<50>;
}

/** The details in the portal. `at`: when they were last saved, sent back with the next save; null for never. `lacking`: what the box needs before it can depart, in words; "" for nothing. */
export interface AgentBoxDetailsShown {
  details: AgentBoxDetails | null;
  at: string | null;
  lacking: string;
}

/** What the agent at the destination needs to receive an export box, read from its Master Job; "" and null for what is not there yet. */
export interface AgentArrival {
  masterBolNumber: string;
  carrier: string;
  containers: { containerNumber: string; sealNumber: string; type: string }[];
  actualDeparture: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
}

export type BoxCorrectionKind = "seal" | "container" | "weight" | "left_behind" | "documents" | "other";

/** A correction of a box that has left. To the agent, our people are not named. */
export interface AgentBoxCorrection {
  id: string;
  kind: BoxCorrectionKind;
  text: string;
  sentByName: string;
  sentAt: string;
  /** Null while it waits for us. */
  doneAt: string | null;
  doneByName: string;
  answer: string;
}

/** The agent's side of an import box on our own sailing page. */
export interface SailingAgentBox {
  /** False when the sailing's service has no agent who fills its boxes, and nothing was ever given: nothing is shown. */
  shown: boolean;
  details: AgentBoxDetails | null;
  byName: string;
  at: string | null;
  lacking: string;
  /** The sailing's Master Job; null while it has none. */
  mczNumber: string | null;
  /** What a copy would change on it: what it holds ("" for nothing) and what the agent gave. */
  changes: { field: string; label: string; old: string; next: string }[];
  corrections: AgentBoxCorrection[];
}

/** An amount of a routed booking. revenue: what we earn from the agent; collectable: what we collect from the consignee for the agent. */
export interface AgentCharge {
  type: "revenue" | "collectable";
  /** The charge picked from the list (lib/chargeCodes); left out on one typed in words only. */
  code?: string;
  /** What it is for: "Ocean freight". */
  what: string;
  amount: number;
  currency: string;
}

/** One version of a booking's amounts: who wrote it and when, and whether it is one we accepted. For our own people: it names them. */
export interface AgentChargesLogEntry {
  at: string;
  byName: string;
  byAgent: boolean;
  accepted?: boolean;
  charges: AgentCharge[];
}

/** An agreed amount of a booking; `changed`: what one of us made of it on the job since, `now` null when it was taken off. */
export interface AgentMoneyCharge extends AgentCharge {
  changed: { now: number | null; currency: string; at: string } | null;
}

/** What a handling agent charges us itself: for a shipment, or for a container of the box. */
export interface AgentCostCharge {
  id: string;
  serviceId: string;
  sailing: { id: string; name: string };
  /** The shipment it is for; "" for one of a container. */
  jobNumber: string;
  /** From 1; 0 for one of a shipment. */
  containerNo: number;
  what: string;
  amount: number;
  currency: string;
  /** A charge for the box read by someone who is no manager: its amount is left out (0, no currency), as the box costs are (Council Outlay 19, F12). */
  amountHidden?: boolean;
  status: "waiting" | "accepted" | "refused";
  /** Why it was refused. */
  reason: string;
  /** Accepted once its shipment was invoiced to the customer (Council Outlay 19, F2): "Agreed, send your invoice". Left out otherwise. */
  afterInvoicing?: boolean;
  askedAt: string;
  decidedAt: string | null;
  updatedAt: string;
}

/** The same as our people answer it. */
export interface AgentCostToDecide extends AgentCostCharge {
  shipmentId: string | null;
  /** Its shipment is invoiced to the customer: it can be agreed as a cost expected after invoicing (F2). Left out where it is not, or could not be read. */
  invoiced?: boolean;
  shipper: string;
  askedByName: string;
  /** For a manager, of a charge for a container: the box cost it goes into, as it is now. `isDefault`: the service's, confirmed by nobody. */
  boxCost: { kind: "origin" | "ocean" | "destination"; amount: number | null; currency: string; isDefault: boolean } | null;
  /** For a manager, of a charge for a container: where its charge code puts it (Council Outlay 19, F1) - one of the box's costs, or "extra" for what a box estimate never includes. */
  goesTo?: "origin" | "ocean" | "destination" | "extra";
  /** For a manager, of a charge for a container: the box's three costs as they are now, for picking another than `goesTo`. */
  boxCosts?: { kind: "origin" | "ocean" | "destination"; amount: number | null; currency: string; isDefault: boolean }[];
}

/** The agent's Money page. */
export interface AgentMoney {
  bookings: { id: string; serviceId: string; jobNumber: string; shipper: string; consignee: string; reference: string; charges: AgentMoneyCharge[]; acceptedAt: string | null }[];
  /** Older bookings are left out. */
  more: boolean;
  charges: AgentCostCharge[];
  /** False when what we changed since could not be read. */
  changesRead: boolean;
}

/** What a file a handling agent sends is: of one of its shipments, or of the box (lib/coLoadingAgentFile AGENT_FILE_KINDS). */
export type AgentFileKind = "hbl" | "invoice" | "packing" | "dgd" | "msds" | "origin" | "cargo_photo" | "other" | "mbl" | "manifest" | "stuffing" | "box_other";

/** A file the agent sent us (Council Outlay 18, B7). */
export interface AgentFile {
  id: string;
  serviceId: string;
  /** The box it is of, or the one its shipment was in when it was sent; null with none. */
  sailing: { id: string; name: string } | null;
  shipmentId: string | null;
  /** The shipment it is of; "" for one of the box. */
  jobNumber: string;
  kind: AgentFileKind;
  kindLabel: string;
  note: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  /** A link that opens it, good for an hour. */
  contentUrl: string;
  status: "waiting" | "accepted" | "refused";
  /** Why it was refused. */
  reason: string;
  sentAt: string;
  decidedAt: string | null;
  updatedAt: string;
}

/** The same as our people check it. */
export interface AgentFileToCheck extends AgentFile {
  shipper: string;
  askedByName: string;
  /** What it is filed under unless another type is picked. */
  documentType: string;
  /** The Master Job a file of the box is filed on; null while the sailing has none, and then it cannot be accepted. */
  masterJob: { id: string; mczNumber: string } | null;
  /** The last file of the same kind accepted for the same place, which this one may replace. */
  earlier: string | null;
  /** Customs approved that one: only a manager replaces it. */
  earlierApproved: boolean;
}

/** A document of ours the agent sees, because one of us switched it on. */
export interface AgentShownFile {
  id: string;
  serviceId: string;
  sailing: { id: string; name: string } | null;
  shipmentId: string | null;
  /** The shipment's number, or the Master Job's for one of the box. */
  jobNumber: string;
  documentType: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  contentUrl: string;
  since: string;
}

export interface AgentFiles {
  sent: AgentFile[];
  shown: AgentShownFile[];
  /** Older files are left out of either list. */
  more: boolean;
}

/** Of a service: what waits to be checked, and what its agent sees of our documents. */
export interface ServiceAgentFiles {
  waiting: AgentFileToCheck[];
  shown: (AgentShownFile & { documentId: string; masterJobId: string | null; sharedByName: string })[];
}

/** Which of a shipment's or a Master Job's documents its handling agent sees; `agent` is null when no agent's portal shows it. */
export interface AgentVisibility {
  agent: { name: string } | null;
  documentIds: string[];
}

/** What a booking's amounts come to, for whoever accepts it (M5). */
export interface RequestMoney {
  totals: { currency: string; revenue: number; collectable: number; /** Both, at the last ČNB rate; null with none. */ czk: number | null }[];
  /** The currencies among them the agent is not billed in, as the Customer Database has it. */
  unusual: string[];
  /** Those it is billed in; empty when that could not be read. */
  usual: string[];
}

/** Packages of one kind in a booking: their sizes all three or none. */
export interface AgentPackage {
  pieces: number;
  /** "Pallet(s)"; "" when not said. */
  packageType: string & MaxLen<200>;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  notStackable: boolean;
}

/** What the agent may say beside the cargo itself (Council Outlay 18, K1): all of it optional, "" or null for what it does not say. */
export interface AgentBookingMore {
  /** Together as many pieces as the colli. With the sizes of all of them, the volume is theirs. */
  packages: AgentPackage[] & MaxLen<50>;
  /** FOB, EXW… */
  incoterm: string & MaxLen<10>;
  /** When the cargo is ready, YYYY-MM-DD. */
  readyOn: (string & MaxLen<10>) | null;
  shipperContact: string & MaxLen<800>;
  notifyParty: string & MaxLen<2000>;
  /** The customer's order numbers, as many as there are. */
  orderNumbers: string & MaxLen<2000>;
  /** Its words to us. */
  remark: string & MaxLen<2000>;
}

/** What a handling agent may ask to change on a booking we accepted. */
export interface ChangedCargo {
  colli: number;
  weightKg: number;
  volumeCbm: number;
  packages: AgentPackage[] & MaxLen<50>;
  charges: AgentCharge[] & MaxLen<20>;
}

/** A change, or a cancellation, the agent asks for on a booking we accepted (Council Outlay 18, K2), as the agent reads it. */
export interface AgentChange {
  id: string;
  serviceId: string;
  /** Where the booking stands: on a sailing ("booking"), or asked for with no box ("cargo"). */
  source: "booking" | "cargo";
  sourceId: string;
  kind: "change" | "cancel";
  status: "waiting" | "accepted" | "refused";
  jobNumber: string;
  was: ChangedCargo;
  /** Null for a cancellation. */
  asked: ChangedCargo | null;
  note: string;
  /** Why we refused it; "" otherwise. */
  reason: string;
  askedAt: string;
  decidedAt: string | null;
  updatedAt: string;
}

/** What the agent starts from to ask for a change: its booking as it is agreed now. */
export interface AgentChangeStart {
  jobNumber: string;
  shipper: string;
  consignee: string;
  bookingKind: "nominated" | "routed";
  cargo: ChangedCargo;
  /** What it asked before, while that waits; null for nothing. */
  waiting: AgentChange | null;
  /** Why nothing can be changed any more; "" while it can. */
  closed: string;
}

/** How the parties of a booking stand in sanctions screening, before it is accepted. */
export interface RequestScreening {
  /** False when the Customer Database could not be read: only names typed by hand that matched are known then. */
  read: boolean;
  unscreened: number;
  hits: number;
  parties: { name: string; roles: string[]; state: string }[];
  /** Null for a booking with no amounts. */
  money?: RequestMoney | null;
}

/** The same as our people answer it. */
export interface AgentChangeToDecide extends AgentChange {
  shipmentId: string;
  shipper: string;
  consignee: string;
  bookingKind: "nominated" | "routed";
  askedByName: string;
  /** The box the shipment is in; null for none. */
  sailing: { id: string; name: string } | null;
  /** The amounts change: a manager accepts it. */
  money: boolean;
  /** Cargo Details has lines of our own: the new figures are entered there first. */
  byHand: boolean;
}

/** What the agent types about the cargo it books. */
export interface AgentBookingInput {
  shipper: string;
  consignee: string;
  reference: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
  adrUn: string;
  adrClass: string;
  /** The proper shipping name of dangerous goods; "" for others, and on a booking from before it was asked. */
  adrProperName?: string;
  /** "I", "II", "III", or "none" where the goods have none; "" as the name. Both are left out only by a page opened before they were asked: it is told to reload. */
  adrPackingGroup?: string;
  /** Left out by a page from before it was asked, and on a booking from then. */
  more?: AgentBookingMore;
  /** On a routed booking only, and at least one there. */
  charges: AgentCharge[];
}

/** The agent's own booking, as the portal shows it. */
export interface AgentBooking extends AgentBookingInput {
  id: string;
  /** Whether the agent said that the cargo is, or is not, dangerous; false on a booking from before it was asked. */
  dangerousStated: boolean;
  kind: "nominated" | "routed";
  /** Our shipment it names; "" for cargo we do not have yet. */
  jobNumber: string;
  freightTons: number;
  /** Why it takes no space in the box: its shipment was cancelled or put on a sailing. "" when it does. */
  notCounted: string;
  bookedByName: string;
  /** Sent back with a change, so one made meanwhile is not written over. */
  updatedAt: string;
}

/** Our answer to one of the agent's bookings, for the agent. Who of ours gave it is not said. */
export interface AgentAnsweredBooking {
  id: string;
  kind: "nominated" | "routed";
  status: "accepted" | "refused";
  /** The shipment it became, or the one it named; "" when there is none. */
  jobNumber: string;
  shipper: string;
  consignee: string;
  reference: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  charges: AgentCharge[];
  /** Why it was refused; "" for an accepted one. */
  reason: string;
  /** Where an accepted one's shipment stands now: in this box, off this sailing since, or cancelled. "" for a refused one. */
  shipmentIs: "" | "in_box" | "off_sailing" | "cancelled";
  decidedAt: string;
}

/** One of our shipments naming the agent that it may book, with the cargo it has. */
export interface AgentShipmentToBook {
  id: string;
  jobNumber: string;
  shipper: string;
  consignee: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
}

/** Why cargo was left behind (lib/coLoadingAgentRecord SHORT_REASONS). */
export type ShortReason = "no_space" | "not_ready" | "customs" | "documents" | "damaged" | "other";

/** Why a handling agent's cargo waits (lib/coLoadingAgentRecord HOLD_REASONS). */
export type AgentHoldReason = "shipper" | "not_ready" | "customs" | "documents" | "damaged" | "other";

/** What is said with a mark: with Short-shipped the reason, with Loaded how many colli when not all were (null: all). */
export interface LoadMarkSaid {
  /** ShortReason */
  reason?: string;
  note?: string;
  loadedColli?: number | null;
  /** Why shipments with no export MRN are marked Loaded all the same (Council Outlay 19, C5). */
  noMrnReason?: string;
}

/** A line of the record between us and a handling agent. */
export interface AgentRecordLine {
  id: string;
  at: string;
  side: "agent" | "ours";
  /** Who did it, as named then; to the agent, "" for our people. */
  byName: string;
  text: string;
}

/** What we did that the agent has not taken off its news yet. */
export interface AgentNewsLine {
  id: string;
  at: string;
  serviceId: string;
  service: string;
  /** Null for what is about no box, or one removed since. */
  sailingId: string | null;
  /** "MSC Anna 041E"; "" with no box. */
  sailing: string;
  text: string;
}

/** Where a shipment of the agent's queue stands (lib/coLoadingAgentQueue queueStatus). */
export type AgentQueueStatus = "waiting_box" | "in_box" | "loaded" | "short_shipped" | "sailed" | "cancelled";

/** A shipment we confirmed to the handling agent, or one that names it and is in a box of its service. */
export interface AgentQueueShipment {
  /** The agent's own booking it came from (source "cargo" of AgentChange), which it may ask to change; null for one we confirmed ourselves. */
  bookingId: string | null;
  id: string;
  serviceId: string;
  jobNumber: string;
  houseBolNumber: string;
  shipper: string;
  consignee: string;
  /** The agent's own reference, given when it asked for the cargo; "" for a shipment of ours. */
  reference: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  dangerous: boolean;
  /** "UN 1263 · class 3", each once. */
  adr: string[];
  status: AgentQueueStatus;
  /** The box it is in; null while it waits for one. */
  sailing: { id: string; name: string; stage: string; cutoffDate: string | null; cutoffTime: string; departureDate: string | null } | null;
  /** The day the cargo came to the agent's warehouse; null while it has not. */
  receivedOn: string | null;
  confirmedAt: string | null;
  /** Our instruction to the agent about it; "" for none. */
  ourNote: string;
  /** Why the agent has it waiting; null while it said nothing, and once it is in a box. */
  hold: { reason: AgentHoldReason; note: string; at: string } | null;
  /** Why it was left behind, or how many of its colli were loaded, in words; "" for neither. */
  loadNote: string;
  /** What the agent counted and measured, beside the figures above; null while it gave none. */
  measured: AgentMeasured | null;
  /** What is damaged, in the agent's words; "" for nothing said. */
  damage: string;
  /** What the agent plans by; null once there is nothing to collect or load any more. */
  plan: AgentCargoPlan | null;
}

/** Totals of a shipment as measured; null for one that was not. */
export interface MeasuredFigures {
  colli: number | null;
  weightKg: number | null;
  volumeCbm: number | null;
}
export interface AgentMeasured extends MeasuredFigures {
  /** When they were given: sent back on accepting, so that newer ones are not accepted unseen. */
  at: string;
  /** Another figure than the shipment's own. */
  differs: boolean;
  /** We accepted these: the shipment counts by them in its box. */
  accepted: boolean;
  /** They wait for us to accept them: they differ, or others were accepted before. */
  toAccept: boolean;
}
/** What a handling agent needs to collect and load a shipment. "" and null for what the shipment does not say. */
export interface AgentCargoPlan {
  /** The shipper's contact: name, phone, e-mail. */
  contact: string;
  pickup: string;
  /** The day the cargo is ready. */
  readyOn: string | null;
  /** Our customer's booking or order number. */
  orderReference: string;
  /** "2 × 120 × 80 × 100 cm, 250 kg each", a line of the cargo each. */
  pieces: string[];
  notStackable: boolean;
  outOfGauge: boolean;
}

/** Cargo the agent asks to book, with no box picked: it goes in its queue once we confirm it. */
export interface AgentAskedCargo extends AgentBookingInput {
  id: string;
  /** As on AgentBooking. */
  dangerousStated: boolean;
  serviceId: string;
  kind: "nominated" | "routed";
  /** confirmed: only for 30 days, so that the agent finds our job number beside what it asked. */
  status: "asked" | "confirmed" | "refused";
  /** The shipment it became once confirmed; "" before. */
  jobNumber: string;
  freightTons: number;
  /** Why we refused it; "" while it waits. */
  reason: string;
  askedByName: string;
  createdAt: string;
  updatedAt: string;
}

/** A new box the agent proposes. */
export interface AgentBoxProposal {
  id: string;
  serviceId: string;
  status: "waiting" | "refused";
  vessel: string;
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  containerType: string;
  containerCount: number;
  cutoffDate: string | null;
  departureDate: string | null;
  note: string;
  reason: string;
  proposedByName: string;
  createdAt: string;
}

/** The handling agent's queue on its import services. */
/** How many of the agent's shipments of a service stand at one status. */
export interface AgentQueueCount {
  serviceId: string;
  status: AgentQueueStatus;
  count: number;
}

export interface AgentQueue {
  /** The import services it runs; empty when it runs none, and the portal then shows no queue. */
  services: { id: string; name: string; origin: string; destination: string }[];
  shipments: AgentQueueShipment[];
  asked: AgentAskedCargo[];
  proposals: AgentBoxProposal[];
  /** Not all shipments are listed: what has sailed is left out first. */
  more: boolean;
  /** Where all of them stand, when not all are listed; null when they are. */
  counts: AgentQueueCount[] | null;
}

/** One of our shipments that may be confirmed to the handling agent. */
export interface ShipmentToConfirm {
  id: string;
  jobNumber: string;
  customer: string;
  shipper: string;
  consignee: string;
  status: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
}

/** A service's agent queue for our people: what to confirm, what the agent asks, and where its cargo stands. */
export interface ServiceAgentQueue {
  toConfirm: ShipmentToConfirm[];
  /** Only the newest are listed: the rest shows once these are confirmed. */
  moreToConfirm: boolean;
  shipments: AgentQueueShipment[];
  /** Not all are listed: what has sailed is left out first. */
  more: boolean;
  /** Where all of them stand, when not all are listed; null when they are. */
  counts: AgentQueueCount[] | null;
  asked: AgentAskedCargo[];
  proposals: AgentBoxProposal[];
  /** The app sends e-mail itself; false: a reminder goes from the user's own mailbox. */
  emailOn: boolean;
  /** When our people reminded the agent, and of what, in the last 30 days; the latest first. */
  reminders: { at: string; byName: string; shipmentIds: string[] }[];
}

/** The bell: what a handling agent waits for on a service, and what it did by itself since. */
export interface AgentWork {
  waiting: { serviceId: string; service: string; asked: number; /** How many of those asked for are dangerous goods. */ dangerous: number; proposals: number; /** Changes and cancellations of bookings we accepted. */ changes: number; /** What the agent charges us. */ charges: number; /** Files the agent sent, to be checked. */ files: number; since: string }[];
  acts: { id: string; serviceId: string; /** Null for what is about cargo in no box. */ sailingId: string | null; service: string; sailing: string; text: string; /** It put dangerous goods in a box. */ dangerous: boolean; byName: string; at: string }[];
}

/** One of the agent's bookings in its list across sailings: what waits for us, and what we answered lately. No money: that is on the sailing's page. */
export interface AgentHomeBooking {
  id: string;
  serviceId: string;
  sailingId: string;
  /** Its sailing's name: "MSC Anna 041E". */
  sailing: string;
  kind: "nominated" | "routed";
  status: "waiting" | "accepted" | "refused";
  /** The shipment it became, or the one it named; "" when there is none. */
  jobNumber: string;
  shipper: string;
  consignee: string;
  reference: string;
  cargoDescription: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  /** Why it was refused; "" otherwise. */
  reason: string;
  /** Where an accepted one's shipment stands now, as AgentAnsweredBooking says it; "" for the others. */
  shipmentIs: "" | "in_box" | "off_sailing" | "cancelled";
  /** When it was booked while it waits, else when we answered. */
  at: string;
}

/** The agent portal's list. */
export interface AgentSailings {
  /** Still to come, the soonest cut-off first, with those whose date has passed and that have not left. */
  coming: AgentSailing[];
  /** Departed or arrived and not yet devanned, the last to leave first; of an export service also those that arrived in the last 90 days. */
  onTheWater: AgentSailing[];
  /** How many there are of each in all: the lists stop at their limits. */
  totals: { coming: number; onTheWater: number };
  /** How many open services name the company as their handling agent. */
  services: number;
  /** Those services, to pick from. */
  serviceList: { id: string; name: string; direction: string; origin: string; destination: string }[];
  /** Its bookings on all their sailings: those waiting first, then those answered in the last 30 days, the last answered first. */
  bookings: AgentHomeBooking[];
  /** Not all bookings are listed. */
  moreBookings: boolean;
}

/** A service's money settings, for managers (Council Outlay 14, B4). */
export interface ServiceMoney {
  /** The box costs a new sailing of the service starts with, for each of its containers; null for none. */
  defaultBoxCosts: { kind: BoxCostKind; amount: number | null; currency: string; note: string }[] | null;
  /** The least a shipment should earn per W/M before the box, in EUR; null for none. Rows below it are marked on Earnings. */
  minEarningPerWm: number | null;
  /** Who last saved these settings, as named then, and when (ISO) (Owl Council 2, F11); "" and null while nobody has, or from before this was kept. */
  updatedByName?: string;
  updatedAt?: string | null;
}

/** One sailing of a service's trend. */
export interface TrendSailing {
  sailingId: string;
  name: string;
  departureDate: string | null;
  /** How full its box is, in whole %; null where the box has no capacity. */
  fullPct: number | null;
  /**
   * Its profit after the box costs, in EUR; null while not known - no box costs, money not read, no
   * EUR rate - or while the list of sailings shows it incomplete: an amount left out, a shipment's
   * money not known, a container without box costs, a loaded shipment not priced yet. A profit at a
   * rate that may still move is known.
   */
  profitEur: number | null;
  /** Its profit is at the invoices of all its box costs, no estimate any more (Council Outlay 19, F4). Left out otherwise. */
  atInvoiced?: boolean;
  /** Null whenever its profit is. */
  marginPct: number | null;
  /** True when it did not cover its box costs; null while that cannot be said (a loaded shipment not priced, a box cost not valued, a container without box costs). */
  belowBreakEven: boolean | null;
}

/** A service's trend (Council Outlay 14, B5): its last sailings that have left, the oldest first, and what they come to together. Live figures, for managers. */
export interface ServiceTrend {
  sailings: TrendSailing[];
  averageFillPct: number | null;
  averageProfitEur: number | null;
  /** How many of them have a known profit, and how many could be judged against their break-even. */
  profitKnown: number;
  belowBreakEven: number;
  breakEvenKnown: number;
  /** Sailings that most likely never sailed (nothing counted in them, never Departed): left out of the trend (Test Council S2-07). */
  notSailed: number;
}

/** The company's Co-Loading settings. */
export interface CoLoadingSettings {
  /** The share of a box's inside volume planned with, in whole percent. */
  planningVolumePct: number;
  /** A manager changed it; false while the company plans with the starting figure. */
  changed: boolean;
  canEdit: boolean;
  /** The steps of a sailing's checklist on an import service, and on an export one (Council Outlay 14, C5). */
  checklistImport: string[];
  checklistExport: string[];
  /** When those steps are due (Council Outlay 19, K13): a line for each step that has a day. */
  checklistImportDue: ChecklistDue[];
  checklistExportDue: ChecklistDue[];
  /**
   * The day the waiting lists count from, YYYY-MM-DD (Owl Council 2, L3): a shipment made before it
   * waits for no box, unless it was on a sailing and was taken off it. Null while none is set: every
   * shipment not yet departed counts.
   */
  waitingFrom: string | null;
  /** How many days a clear sanctions screening counts for in Co-Loading, 365 until a manager sets another (Council Outlay 19, C8). */
  screeningValidDays: number;
}

/** One kept change of a service or of the settings, in words. */
export interface CoLoadingHistoryEntry {
  id: string;
  /** When, ISO. */
  at: string;
  /** Who, as named then; "" when not known. */
  by: string;
  text: string;
}

/** When a step of the checklist is due: so many days (0 to 60) before or after the sailing's own day. */
export interface ChecklistDue {
  step: string;
  days: number;
  /** "before" or "after". */
  side: string;
  /** "cutoff", "departure" or "eta". */
  from: string;
}

/** One step of a sailing's checklist. */
export interface SailingChecklistItem {
  step: string;
  /** Who ticked it and when (ISO); null while it is not ticked. */
  doneByName: string | null;
  doneAt: string | null;
  /** Ticked on this sailing, but no longer a step of the company's list: shown until it is unticked. */
  offList?: true;
  /** When it is due in words, and the day itself; the day null while the sailing's own day is not known. Left out for a step with no due day. */
  due?: { words: string; day: string | null };
  /** Not ticked, and its day has passed. */
  overdue?: true;
}

/** One thing that happened to a sailing. No money. */
export interface SailingHistoryEntry {
  at: string;
  /** Who did it, as named then; "" when not known. */
  by: string;
  kind: "created" | "changed" | "stage" | "note" | "check" | "linked" | "removed" | "moved";
  text: string;
}

/** A sailing's Master Job, with where each of the sailing's shipments stands beside it (Council Outlay 14, C2). */
export interface SailingMasterJob {
  /** Null while the sailing has none - or its Master Job was deleted. */
  masterJob: {
    id: string;
    mczNumber: string;
    masterBolNumber: string;
    /** The booking and its closings (cargo and VGM), as the Master Job holds them; "" / null when not known. */
    bookingNumber: string;
    closingDate: string | null;
    closingTime: string;
    vgmClosing: string | null;
    vgmClosingTime: string;
    vessel: string;
    voyage: string;
    /**
     * Its containers as the Master Job shows them: number, seal, type and the shipments on each. `parts`: what this
     * container holds of the shipments that are on more than one of them; one with no figures of its own is left out.
     * `adr`: the dangerous goods in it, as the shipment's row names them; left out when it is not known which container they are in.
     */
    containers: { containerNumber: string; sealNumber: string; type: string; shipmentIds: string[]; parts?: { shipmentId: string; colli: number; weightKg: number; volumeCbm: number; adr?: string[] }[] }[];
    /** What the sailing has otherwise and may be written onto the Master Job and its shipments: the field, in words, with what the Master Job holds ("" for nothing) and what the sailing gives. */
    changes: { field: string; label: string; old: string; next: string }[];
    /** What differs and is only shown: the ports, the HUB, the ATD. */
    mismatches: { label: string; masterJob: string; sailing: string }[];
    /** How many shipments are in it, the sailing's own or not; cancelled ones are not counted. */
    shipmentCount: number;
    /**
     * Its shipments by job number, the sailing's own or not, cancelled ones left out: the manifest
     * names those not linked to the sailing, never leaves them off unsaid (Test Council S2-06).
     */
    houses: { shipmentId: string; jobNumber: string }[];
    /**
     * The box's arrival at the port of discharge as the Master Job holds it (Test Council S2-12): the
     * carrier's ETA and the ATA; null when not known. `availableAtHub`: the hub day from the ATA, else
     * that ETA, with the service's days to the hub (lib/coLoadingSettings hubDayOf); null when either
     * is not known.
     */
    estimatedArrival: string | null;
    actualArrival: string | null;
    availableAtHub: string | null;
    /**
     * The export boxes the warehouse made from it, with the VGM as sent there (Test Council S5-Q4 (b)): only on an export
     * sailing's Master Job; left out otherwise, and when the warehouse did not answer.
     */
    vgm?: { boxes: WarehouseVgmBox[] };
    /** The containers our warehouse made from it, of the service's direction, and how far each is (Council Outlay 19, W6); left out for none, and when the warehouse did not answer. */
    hub?: { boxes: MasterJobWarehouseBox[] };
  } | null;
  /** The sailing's shipments (cancelled ones left out), by job number: "on" its Master Job, in an"other", or in "none". `shortShipped`: marked so, it is not offered for the Master Job. */
  shipments: { shipmentId: string; jobNumber: string; customer: string; place: "on" | "other" | "none"; shortShipped?: true }[];
}

/** A shipment whose customer is told from its sailing (Council Outlay 14, C6). */
export interface SailingNoticeRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** For a rolled shipment: the sailing it is on now - moved on again since, the last one - and when it got there (ISO); on none, where it went from here. The reason is the one it left this sailing for. */
  movedTo?: string;
  reason?: string;
  movedAt?: string;
  /** For a rolled one: the sailing was cancelled and it went to the waiting list (Council Outlay 19, K14); `movedTo` is then the sailing it is on since, "" while it waits. */
  sailingCancelled?: true;
  /** Among the rolled: taken off this sailing by hand after its customer was told of it; `movedTo` is the sailing it is on since, "" while it waits. */
  takenOff?: true;
  /** For changed dates (Council Outlay 19, S2): what moved since the customer was told, the day told and the day now (YYYY-MM-DD). `movedAt` is then when the departure was changed last. */
  moved?: { what: "Departure" | "ETA"; told: string; now: string }[];
  /** For bookings: still to be confirmed to the customer, while cargo can come in. Not set for one moved here, nor one linked before confirmations were kept. */
  due?: boolean;
  /** For changed dates told already: what was told, as recorded. */
  toldWhat?: string;
  /** Who told the customer, how ("email", "phone", "other") and when (ISO); null while nobody has. */
  told: { at: string; byName: string; channel: string } | null;
}

/** A sailing's customer notices: who was told the cargo sailed, and who that it was rolled to a later sailing. The app sends nothing; it keeps the user's word. */
export interface SailingCustomerNotices {
  /** The sailing is set to Departed or a later stage: only then is "sailed" recorded. */
  hasSailed: boolean;
  /** The shipments on the sailing, by job number; cancelled ones left out. */
  sailed: SailingNoticeRow[];
  /** The shipments moved on from this sailing to another, and those taken off it by hand whose customers were told of it; the last one first. */
  rolled: SailingNoticeRow[];
  /** The shipments on the sailing marked Short-shipped, each with why, by job number (Council Outlay 19, S1). */
  leftBehind: SailingNoticeRow[];
  /** The shipments on the sailing whose customer was told a departure or an ETA that has moved by 3 days or more since, by job number (S2). */
  datesChanged: SailingNoticeRow[];
  /** The shipments booked on it while it has not left, by job number (S4): each one's `told` is who confirmed the booking. */
  booked: SailingNoticeRow[];
  /** On a recording's answer: on how many shipments a notice was written; one told already gets no second one. */
  recorded?: number;
  /** On a recording's answer: the shipments, by job number, whose notice did not reach the customer's Communication log. Left out when all did. */
  notLogged?: string[];
}

/** Who of a shipment a message is for: its customer, or the consignee where the customer is an overseas agent. */
export type MessageParty = "customer" | "consignee";

export interface MessageRecipient {
  party: MessageParty;
  /** The company in the Customer Database; null for a name typed by hand. */
  id: string | null;
  name: string;
  /** The language the Customer Database has for it: cs | en; null while not known. */
  language: string | null;
  /** The overseas agent it is told in place of, for a consignee. */
  agent?: string;
}

export interface MessageContact {
  name: string;
  /** "" when none is known. */
  email: string;
  /** The person named on the shipment, or the company's main contact. */
  from: "shipment" | "main";
}

/** A sailing as a message to customers gives it: its dates, and where its service takes the cargo in. */
export interface MessageSailing extends CoLoadingSailingItem {
  /** import | export */
  direction: string;
  /** Where the cargo is delivered to; "" while the service does not say. */
  deliverTo: string;
}

/** What a shipment's message to its customer is written from. No money. */
export interface MessageShipment {
  shipmentId: string;
  jobNumber: string;
  customerReference: string;
  recipient: MessageRecipient;
  contact: MessageContact | null;
  pol: string;
  pod: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  actualDeparture: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
  etaWarehouse: string | null;
  /** The sailing it is on now, one of `sailings`; null when it is on none. */
  sailingId: string | null;
  /** "Sailed" of one loaded in part: how many of its colli went. */
  loadedColli?: number;
  /** "Rolled": its sailing was cancelled. Left out, it was moved - and, on none now, taken off since. */
  sailingCancelled?: true;
  /** "Dates changed": the departure moved, so the sailing's ETA goes before the shipment's own, which may be from before. */
  departureMoved?: true;
  /** What the list showed of it as this was read, to be sent with the recording. */
  seen: { toldAt?: string; movedAt?: string };
}

export interface SailingMessages {
  kind: string;
  sailings: MessageSailing[];
  shipments: MessageShipment[];
  /** False when the Customer Database could not be read: the languages and the contacts are then not known. */
  companiesRead: boolean;
}

/** A sailing's checklist, hand-over note and history (Council Outlay 14, C5). */
export interface SailingLog {
  checklist: SailingChecklistItem[];
  note: string;
  /** Who wrote the note last and when (ISO); "" and null while there is none. */
  noteByName: string;
  noteAt: string | null;
  /** The latest first: its making, every kept change of it, every shipment that came on or left. */
  history: SailingHistoryEntry[];
  /** Who did what between us and the service's handling agent, the latest first; the agent reads the same in its portal. */
  agentRecord: AgentRecordLine[];
}

/** A Co-Loading service's sailing, as its page lists it (lib/coLoadingSailing). */
export interface CoLoadingSailingItem {
  id: string;
  serviceId: string;
  /** The vessel's name, or the week it sails: "WEEK 44" */
  vessel: string;
  /** "" only with a week in vessel */
  voyage: string;
  pol: string;
  pod: string;
  hub: string;
  /** "40' HC" */
  containerType: string;
  /** How many containers of that type it has; their capacity is added up. */
  containerCount: number;
  /** The day cargo must be in the hub by, YYYY-MM-DD; null while none is set. Ours, not the carrier's closing. */
  cutoffDate: string | null;
  /** Its hour in Prague, "HH:MM"; "" for the whole day. */
  cutoffTime: string;
  /** The day the documents must be in by, with its hour; null and "" while none is set. */
  docsCutoffDate: string | null;
  docsCutoffTime: string;
  /** The day the sailing leaves, YYYY-MM-DD; null while not known. Its ČNB rates value the box costs. */
  departureDate: string | null;
  /**
   * Its estimated arrival at the port of discharge and the day its cargo is available at the hub,
   * from the departure and its service's transit days (Owl Council 2, S7); null where not known.
   */
  etaPort?: string | null;
  availableAtHub?: string | null;
  /** In the lists: the arrival its Master Job holds - the carrier's ETA, the ATA and the hub day from them - which goes before the estimate. Left out when it holds none. */
  masterJobArrival?: { estimatedArrival: string | null; actualArrival: string | null; availableAtHub: string | null };
  /** Where it stands, set by hand: "open", "closed" (for cargo), "departed", "arrived" or "devanned". From "closed" on, linking asks for a reason. */
  stage: "open" | "closed" | "departed" | "arrived" | "devanned";
  /**
   * On the sailing's own page only: the containers that have box costs a person set. Once there is
   * one, only managers and admins change the container type, the number of containers and the
   * departure date, and the sailing cannot be removed. A service's default costs, written when the
   * sailing was made and untouched since, are not counted here: they lock nothing (Council Outlay
   * 14, B4). No money.
   */
  costedContainers?: number[];
  /**
   * On the board and the sailing's own page (Owl Council 2, S2): how many customers are still to
   * tell - of the shipments rolled on from it, left behind by it or told dates that have moved, and, once it has left, of those that sailed; a
   * cancelled shipment's are not counted. Both are worked out by the same code, so the page says
   * what the board says. Left out where it is not worked out, or could not be read.
   */
  notTold?: number;
  /** Bookings still to confirm to the customer before the cut-off (Council Outlay 19, S4); left out when that could not be counted. */
  toConfirm?: number;
  /** On the board and its service's list of sailings: its parties not screened and those that matched (CoLoadingBoardSailing says it in full). */
  screening?: { unscreened: number; hits: number; read?: boolean };
  /** On the board and the sailing's own page: counted shipments marked Short-shipped that are still on it. */
  shortShipped?: number;
  /** On the same reads: shipments in the box that are dangerous goods with no UN number and class (Council Outlay 19, C4). */
  dangerousUnnamed?: number;
  /** On the same reads, on an export sailing: of the shipments in the box that want an export MRN, how many have none (Council Outlay 19, C5). */
  exportMrn?: { missing: number; of: number };
  /**
   * On the sailing's own page and its service's list of sailings: its service's direction, import | export. The board keeps an
   * Arrived box on the water only on an import service (Test Council S1-Q3), and the page's marks
   * follow it. Left out, with shortShipped, when the service could not be read.
   */
  direction?: string;
  createdByName: string;
  createdAt: string;
  /** On the service's list of sailings: how many bookings of its handling agent wait for our answer; left out when none. */
  agentBookings?: number;
  /** How full its box is, on the service's list of sailings; left out where only the sailing itself is read. */
  fill?: BoxFill;
  /**
   * On the answer of a stage change to Departed that carried an Actual Departure (Owl Council 2,
   * L13): how many shipments carry it now, and what was not written, each a sentence. On a
   * manager's set-back that cleared it (Test Council S1-08): `cleared`, the shipments it was taken off.
   */
  atd?: { written: number; cleared?: number; notes: string[] };
  /** On the answer of a stage change that set the loaded shipments' status too (Council Outlay 19, K2). */
  statuses?: SailingStatusResult;
  /** In the lists, on the board and on its own page: how many things on it are to be put right by hand (Council Outlay 19, T2); left out when it could not be counted. */
  toPutRight?: number;
  /**
   * On the board and its own page, once its cut-off is near or passed (Council Outlay 19, K6): of the cargo that is to go in the
   * box, how much is not in the hub yet - neither marked so nor, on export, received in our own warehouse. Left out before, and when not known.
   */
  inHub?: { missing: number; of: number };
  /** On the board and its own page: the steps of its checklist ticked, of all (Council Outlay 19, K11); left out when not read. */
  checklist?: { done: number; of: number; overdue?: string[] };
  /** Of shipments loaded in part: how many colli stayed behind with nobody having said where they went (Council Outlay 19, W4); left out when none. */
  restOpen?: number;
  /** The sailing was cancelled (K14): it is off the board, the schedule and the quotes, and nothing of it is changed any more. */
  cancellation?: { at: string; byName: string; reason: string };
  /**
   * On its own page (Council Outlay 19, K3): a stage others have reported already - Arrived, as its Master Job holds the
   * arrival day; Devanned, as our warehouse has stripped its containers - with why, in words. A person sets it.
   */
  stageOffered?: { stage: "arrived" | "devanned"; why: string };
}

/** What setting the status of several shipments of a sailing did (Council Outlay 19, K2). */
export interface SailingStatusResult {
  /** The shipments it was set on; one that had it already is not counted. */
  set: number;
  /** The shipments it could not be set on, each with why. */
  refused: { jobNumber: string; reason: string }[];
}

/** One thing to put right by hand on a sailing (Council Outlay 19, T2): what a step could not write, who took the step and when. */
export interface SailingTodo {
  id: string;
  text: string;
  byName: string;
  /** ISO */
  at: string;
  /** Who ticked it and when; null while it is open. */
  done: { byName: string; at: string } | null;
}

/** A sailing as a shipment's page shows it: with its service's name and how full its box is. */
export interface ShipmentSailingItem extends CoLoadingSailingItem {
  /** The name of its service: "Import from Shanghai". */
  serviceLabel: string;
  /** Its service is closed: nothing can be moved or removed until a manager reopens it. Only on the sailing the shipment is on. */
  serviceClosed?: boolean;
}

/** A shipment's place in Co-Loading, for its own page (Council Outlay 14, A1). No money. */
export interface ShipmentSailing {
  /** The sailing it is on; null when it is on none. */
  on: ShipmentSailingItem | null;
  /** On none now: the sailing it was last taken off, and whether that one was cancelled. The vessel still on the shipment may be this one's. Left out when it never was on one. */
  takenOff?: { vessel: string; voyage: string; cancelled: boolean };
  /** The open services that stand for its Service Name and take its kind of shipment; empty when Co-Loading is not for it. */
  services: { id: string; name: string }[];
  /** Those services' sailings still to come (no departure date, or one of today or later), the soonest first - and those of the open service it is on, where it moves, also when its Service Name says another. */
  coming: ShipmentSailingItem[];
  /**
   * Its parties' sanctions screening, for the mark beside its sailing (Test Council S2-Q2): given where Co-Loading is
   * for it (it is on a sailing, or a service stands for it); left out otherwise.
   */
  screening?: ShipmentPartiesScreening;
}

/** A shipment's parties - its Customer, Shipper and Consignee - in sanctions screening (Test Council S2-Q2). */
export interface ShipmentPartiesScreening {
  /** False when the Customer Database could not be read: no mark is then not "all clear" (matches recorded for names typed by hand still count). */
  read: boolean;
  parties: ScreenedParty[];
  /** Its parties not screened (never, or not within the year), and those whose screening matched. */
  unscreened: number;
  hits: number;
}

/** A sailing still to come, as the board of all services shows it (Council Outlay 14, A6). No money. */
export interface CoLoadingBoardSailing extends ShipmentSailingItem {
  /** The room left to its limits, in cbm and kg; negative when over; null where the box has no such meter. */
  free: { cbm: number | null; kg: number | null };
  /** Cancelled shipments still linked: listed in the box, not counted. */
  cancelled: number;
  /** Counted shipments with dangerous cargo. */
  dangerous: number;
  /**
   * On the board only (Owl Council 2, C9): its parties not screened for sanctions (never, or not
   * within the year), and those whose screening matched. `read: false` when the Customer Database
   * could not be read (Test Council S2-15): then only the matches recorded for names typed by hand are
   * counted, and the board says the screening could not be read; `read` is left out when it was read.
   */
  screening?: { unscreened: number; hits: number; read?: boolean };
}

/** A sailing sales may sell space on, with the least its service wants a shipment to earn. No box costs and no profit. */
export interface SailingToSell extends CoLoadingBoardSailing {
  /** EUR per W/M a shipment must earn after its own costs, before the box; null for none set. */
  minEarningPerWm: number | null;
}

/** A service's next sailings as a Sea LCL quote shows them now, and the one it names (Council Outlay 19, S6-S8). */
export interface SailingsForQuote {
  /** One of the company's open sea LCL services; false for any other. */
  open: boolean;
  name: string;
  /** Its next three still to come, the soonest first. */
  sailings: CoLoadingBoardSailing[];
  /** The sailing asked for, wherever it stands now; null when it is no longer there, or none was asked for. */
  named: CoLoadingBoardSailing | null;
  /** The one asked for was cancelled: `named` is null then. */
  namedCancelled?: true;
  minEarningPerWm: number | null;
}

/** A service on the board: what waits for a box, and how often it sails. */
export interface CoLoadingBoardService {
  id: string;
  name: string;
  /** weekly | bi_weekly | ad_hoc */
  frequency: string;
  /** Its shipments on no sailing yet: not cancelled, of the kind its box is for. */
  waiting: number;
  /** What they would bring into a box, added up (Council Outlay 19, K7): by the box's own rule, from their Dimensions lines and typed totals. */
  waitingCbm?: number;
  waitingKg?: number;
  /** Another open service that takes the same shipments, by its name (Test Council S1-13); left out when there is none. */
  sameLaneAs?: string;
  /** import | export, and who coordinates it, by user id: what the board is narrowed by (Council Outlay 19, K8). */
  direction: string;
  coordinatorIds: string[];
  /** How much of its handling agent waits for our answer (K4): bookings, proposed boxes, changes, charges and files; left out when it could not be counted. */
  agentWaiting?: number;
}

/** The sailings with a red mark, for the bell (Council Outlay 19, K5): how many, and the first few by name. */
export interface SailingsToLookAt {
  count: number;
  sailings: { sailingId: string; serviceId: string; sailing: string; service: string; marks: string[] }[];
}

/** The board: every open service's sailings still to come, and each service's waiting shipments. */
export interface CoLoadingBoard {
  /**
   * No departure date yet, or one of today or later; the soonest departure first, the undated last.
   * With them the slipped ones: a departure date - without one, a cut-off - in the last 60 days passed
   * while the stage still says Open or Closed for cargo (Test Council S1-09).
   */
  sailings: CoLoadingBoardSailing[];
  /**
   * The sailings on the water (Owl Council 2, L6): set to Departed or Arrived, not yet Devanned -
   * the last to leave first, at most 100. Most of an import box's work comes after it has left. An
   * export box leaves the list once it has Arrived (Test Council S1-Q3).
   */
  onTheWater: CoLoadingBoardSailing[];
  services: CoLoadingBoardService[];
  /**
   * The services with sailings whose departure date - without one, their cut-off - passed more than 60
   * days ago while their stage still says Open or Closed for cargo: counted, not listed (Test Council
   * S1-09). Left out by an older API.
   */
  slippedBefore?: { serviceId: string; sailings: number }[];
  /** Cancelled sailings (Council Outlay 19, K14) with customers still to tell, or something to put right by hand; left out when none. */
  cancelledToTell?: CancelledSailing[];
}

/**
 * What "Departed" would write, for its dialog (Test Council S1-01, S1-02, S1-04): the sailing's
 * Master Job and the ATD it carries, its houses that did not sail on it, the ATDs its shipments
 * already carry, and the shipments the person may not change. No money.
 */
export interface SailingDeparture {
  /** The sailing's Master Job; null when it has none. */
  masterJob: { mczNumber: string; actualDeparture: string | null } | null;
  /**
   * The Master Job's houses not marked Loaded on this sailing, whatever the dialog answered for them:
   * "short_shipped", "unmarked" (Booked or In hub: Loaded too once the rest is confirmed as loaded),
   * "other_sailing" (linked to another live sailing, named in `sailing`) or "off_sailing" (on no
   * sailing: whether it sailed in this box is asked). A cancelled house is none of them (Review
   * R1-M2, R1-m8). Through the Master Job they would get its ATD.
   */
  notSailed: { shipmentId: string; jobNumber: string; place: string; sailing?: string }[];
  /** The counted shipments on the sailing that carry an ATD already, by job number. */
  recorded: { shipmentId: string; jobNumber: string; actualDeparture: string }[];
  /**
   * The ATDs recorded that differ from the day asked, which are written over only with replaceAtd:
   * the Master Job's, or - while it has none - those of its houses that stay on it, and those of
   * the loaded shipments in no Master Job. `onMasterJob`: replacing it is the Master Job's own write,
   * so unticked, none of its houses takes the day (Review R1-m1).
   */
  differing?: { what: string; actualDeparture: string; onMasterJob: boolean }[];
  /** The job numbers of the shipments the step would change for the day, ticks and answers asked whose details the person may not change: writing the ATD is refused for them (Review R1-m10). */
  notYours: string[];
  /** The Master Job's cancelled houses: counted nowhere, but on it, so its save writes them - the dialog names them as cancelled (second review, Minor 4). */
  cancelledOnMasterJob?: string[];
  /** What a box we send ourselves has no record of as it leaves, in words - a container number, a seal, the VGM on export; "" for nothing. A manager goes ahead with a reason (Council Outlay 19, C3). */
  boxLacking?: string;
}

/** One thing of Co-Loading the main search found: a service, or a sailing. */
export interface SearchCoLoadingItem {
  /** "service" | "sailing" */
  kind: string;
  id: string;
  serviceId: string;
  /** The service's name, or the sailing's vessel and voyage: "WEEK 51", "MSC Anna 445W" */
  title: string;
  /** A sailing's service; "" for a service. */
  serviceLabel: string;
  /** The service's Service Name: ISHA */
  serviceName: string;
  /** A sailing's ports and dates; "" / null for a service. */
  pol: string;
  pod: string;
  cutoffDate: string | null;
  departureDate: string | null;
  /** The service is closed. */
  closed: boolean;
}

/** A linked shipment beside its sailing's facts (Council Outlay 14, A3): what "Copy to linked shipments" would write, and what differs and is not written. */
export interface SailingShipmentFacts {
  shipmentId: string;
  jobNumber: string;
  /** What the copy would change: the field, in words, with what the shipment holds now and what the sailing gives. */
  changes: { field: string; label: string; old: string; next: string }[];
  /** The ports that differ from the sailing's: shown, never copied. */
  mismatches: { label: string; shipment: string; sailing: string }[];
  /** Why the shipment is left alone (in a master job, cancelled, departed); null when it is not. */
  skipped: string | null;
  /** Left alone as it takes these from its master job, and still going: what differs is shown all the same. */
  fromMasterJob?: true;
}

/** What "Copy to linked shipments" did. */
export interface SailingCopyResult {
  /** The shipments written to. */
  copied: number;
  /** The shipments it could not write to, each with why (its Person in Charge only, a locked field). */
  refused: { jobNumber: string; reason: string }[];
}

/** What "The sailing moved" did (Council Outlay 19, K1): the copy to the shipments, its Master Job, and the lines in the chats. */
export interface SailingMovedResult extends SailingCopyResult {
  /** When it was asked for: whether the Master Job was changed, and why not. */
  masterJob?: { changed: boolean; reason?: string };
  /** When it was asked for: in how many shipments' chats a line was written, and the shipments it could not be. */
  told?: number;
  notTold?: string[];
}

/** One cargo line of a shipment in a sailing's box, for the Loading Planner: a Dimensions row, or the shipment's totals where it has none. Sizes in cm, weight in kg per piece. */
export interface SailingPlanLine {
  /** The package type ("Pallet"); "" when not given. */
  packageType: string;
  pieces: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightPerPcKg: number;
  stackable: boolean;
  dangerous: boolean;
  /** The UN number and class the line names; "" when it names none. */
  adrUn: string;
  adrClass: string;
}

/** A shipment of a sailing's box with its cargo lines, for the Loading Planner. */
export interface SailingPlanShipment {
  shipmentId: string;
  jobNumber: string;
  /** Its cargo lines; one line with no sizes when the shipment has totals only: a line to finish, never a guessed size. */
  lines: SailingPlanLine[];
  /** It has no Dimensions rows: its one line carries the typed totals, without sizes. */
  totalsOnly: boolean;
}

/** A sailing's box as the Loading Planner takes it (Council Outlay 14, C1): what it is called, its containers, and the cargo of its shipments, but for the cancelled and Short-shipped ones. */
export interface SailingPlanCargo {
  sailingId: string;
  serviceId: string;
  /** "WEEK 51 · Import from Shanghai": what a plan linked to it shows. */
  reference: string;
  containerType: string;
  containerCount: number;
  shipments: SailingPlanShipment[];
}

/** A shipment taken off a sailing: who took it off, when and why. */
export interface SailingRemovedShipment {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  /** When it was taken off. */
  removedAt: string;
  /** Who took it off, as named then; "" for one taken off before this was recorded. */
  removedByName: string;
  /** "removed" by hand, "moved" to another sailing, "cancelled" when the sailing was cancelled, "shipment_deleted" when the shipment itself was deleted, "" when not recorded. */
  reason: string;
  /** The reason typed when it was moved, or when it was taken off a sailing no longer Open; "" otherwise. */
  note: string;
  /** The sailing it was moved to, as it is named now ("WEEK 52"); "" when it was not moved. */
  movedTo: string;
  linkedByName: string;
  linkedAt: string;
}

/** What came of moving shipments to another sailing, and of what was asked with it (Owl Council 2, L4). */
export interface SailingMoveResult {
  moved: number;
  /** The shipments the new sailing's vessel and dates were written to. */
  copied: number;
  /** The shipments taken off the old sailing's Master Job. */
  leftMasterJob: number;
  /** What could not be done or was left as it is, each a sentence. */
  notes: string[];
}

/** A box's fill in short, for a list of sailings: both meters' percentages and how they stand. */
export interface BoxFill {
  /** null where the container type has no such meter (no volume for reefers and flat racks; none at all for a type without capacity). */
  volume: { pct: number; state: BoxMeterState } | null;
  weight: { pct: number; state: BoxMeterState } | null;
  /** The fuller meter's percentage. */
  fullPct: number | null;
  /** Counted shipments in the box. */
  shipments: number;
  /** Counted shipments with no weight or no volume: the percentages are too low by them. */
  missing: number;
  /** Handling agents' bookings that wait for us and are counted in the percentages, not among the shipments; left out when none. */
  waiting?: number;
  /** Containers over a limit of their own (Council Outlay 19, W5), while the sailing's together may be within theirs; left out when none. */
  containersOver?: number;
}

/** How a box's meter stands: room left, nearly full, over its limit, or beyond what the box can ever take. */
export type BoxMeterState = "room" | "nearly_full" | "over" | "beyond";

/** One meter of a box's fill (volume in cbm, weight in kg). */
export interface BoxMeter {
  used: number;
  /** What the box is planned to: its planning volume, or the weight any box of the type takes. */
  limit: number;
  /** The most the box can ever take: its inside volume, or the type's greatest weight. */
  max: number;
  /** used of limit as a whole percentage; never rounded up to 100, at least 101 when over. */
  pct: number;
  /** limit less used; negative when over. */
  free: number;
  state: BoxMeterState;
  /** The part of used that handling agents' waiting bookings take; left out when none. */
  waiting?: number;
  /**
   * On a volume meter with cargo nothing may stand on (Council Outlay 19, W8): the volume used with that cargo counted to
   * the roof, and its share of the limit. A figure to read; nothing is judged by it.
   */
  nonStackable?: { cbm: number; pct: number };
}

/** One container of a sailing with several, once the Master Job names who is in which (Council Outlay 19, W5). */
export interface ContainerFill {
  /** As the Master Job has it; "" while it has no number yet. */
  containerNumber: string;
  containerType: string;
  volume: BoxMeter | null;
  weight: BoxMeter | null;
  shipments: number;
  /** The job numbers in it and in another container too, whose part in this one nobody gave: not in its meters. */
  partUnknown: string[];
}

/** The rest of a shipment loaded in part (Council Outlay 19, W4): a note beside the box, nothing is counted by it. */
export interface RestOfShipment {
  /** How many colli did not go in. */
  colli: number;
  /** Null while it is open: nobody has said, or the sailing they said is gone. */
  decision: "sailing" | "other_way" | "not_coming" | null;
  /** With "sailing": which one. */
  sailing?: { id: string; name: string };
  /** It was to go on a sailing that is not there any more: open again. */
  sailingGone?: true;
  note: string;
  byName: string;
  /** ISO; null while it is open. */
  at: string | null;
}

/** The rest of a shipment that sails on another sailing, said to come on this one. */
export interface RestComing {
  shipmentId: string;
  jobNumber: string;
  colli: number;
  fromSailingId: string;
  /** "WEEK 51". */
  from: string;
}

/** A sailing that was cancelled, for its service's page and the board. */
export interface CancelledSailing {
  id: string;
  serviceId: string;
  /** "WEEK 51". */
  name: string;
  cutoffDate: string | null;
  departureDate: string | null;
  cancelledAt: string;
  byName: string;
  reason: string;
  /** How many customers are still to tell, and how much is to be put right by hand on it; each left out when it could not be counted. */
  notTold?: number;
  toPutRight?: number;
}

/** What came of cancelling a sailing. */
export interface SailingCancelResult {
  /** The shipments put on the other sailing, and those sent to the waiting list. */
  moved: number;
  waiting: number;
  notes: string[];
}

/** A handling agent's booking waiting in a box, as our people see it: no money. */
export interface BoxWaitingBooking {
  id: string;
  kind: "nominated" | "routed";
  /** Our shipment it names; "" for cargo we do not have yet. */
  jobNumber: string;
  shipper: string;
  consignee: string;
  reference: string;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  freightTons: number;
  dangerous: boolean;
  /** "UN 1263 Paint · class 3 · PG II"; "" when not dangerous. */
  adr: string;
  /** As on AgentBooking. */
  dangerousStated: boolean;
  bookedByName: string;
}

/** A waiting agent booking as our people decide on it: with its money. */
export interface AgentBookingToDecide extends BoxWaitingBooking {
  /** What the agent said beside the cargo; null on a booking from before it was asked. */
  more: AgentBookingMore | null;
  /** The agent's company; "" when it could not be read. */
  agentName: string;
  cargoDescription: string;
  charges: AgentCharge[];
  /** Every version of them, the oldest first; empty for a booking from before it was kept. */
  chargesLog: AgentChargesLogEntry[];
  /** Why it takes no room in the box ("The sailing has left"), or "". */
  notCounted: string;
  /** Our shipment it names, with the figures that shipment has itself: they count once it is accepted. null for cargo we do not have yet. */
  shipment: { id: string; colli: number; weightKg: number; volumeCbm: number } | null;
  /** That shipment is in this box already, linked by one of our people: accepting only says so to the agent, at any stage. */
  inBox: boolean;
  /** What accepting does with the dangerous goods the agent declared on that shipment (lib/coLoadingBooking declaredGoods). */
  declaredGoods: "none" | "write" | "mark" | "differs";
  /** The dangerous goods that shipment names itself: "UN 1263 · class 3". */
  ownAdr: string[];
  bookedAt: string;
  /** Sent back with the answer: one changed by the agent meanwhile is not decided unseen. */
  updatedAt: string;
}

/** A sailing with agent bookings waiting, for the bell. */
export interface AgentBookingsWaiting {
  sailingId: string;
  serviceId: string;
  /** "WEEK 2", "MSC OSCAR 412W" */
  sailing: string;
  service: string;
  waiting: number;
  /** How many of them are dangerous goods. */
  dangerous: number;
  /** When the longest waiting one was booked. */
  since: string;
}

/** A linked shipment's part in its sailing's box. */
/** What customs holds of a shipment, as Linked shipments shows it (Council Outlay 19, C5). */
export interface CoLoadingCustomsFacts {
  /** The customs status the shipment shows: it follows its papers. */
  status: string;
  /** As stored; "" for none. */
  mrn: string;
  /** The customs office of a T1, as typed; "" for none. */
  office: string;
}

export interface BoxUtilizationRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  status: string;
  /** False for a cancelled shipment: listed, not in the totals. */
  counted: boolean;
  colli: number;
  weightKg: number;
  volumeCbm: number;
  /** W/M: the greater of its tonnes and its cbm. */
  freightTons: number;
  weightMissing: boolean;
  volumeMissing: boolean;
  /** Its share of the box's weight and volume limits, in %, one decimal; null where the box has no such limit. */
  weightSharePct: number | null;
  volumeSharePct: number | null;
  notStackable: boolean;
  /** Marked dangerous on the shipment, or a cargo line names a UN number or a class. */
  dangerous: boolean;
  /** The dangerous goods its cargo lines name, each once: "UN 1263 · class 3". Empty when none is named. */
  adr: string[];
  outOfGauge: boolean;
  temperatureControlled: boolean;
  /** Why it is an odd one in this box: another mode ("Air Freight") or a container of its own ("Full Load"); null when it belongs. */
  odd: string | null;
  /** Bigger or heavier than the whole box, or a density no cargo has: a figure to check. */
  implausible: boolean;
  /** Why it was linked after the sailing was closed for cargo (Council Outlay 14, C3); "" or left out for one linked while it was open. */
  lateReason?: string;
  /** What its cargo has changed by since it was linked, in kg and cbm (Council Outlay 14, C4); null or left out for no change, and for a link from before this was remembered. */
  sinceLinked?: { weightKg: number; volumeCbm: number } | null;
  /** Only where the handling agent measured the cargo and we accepted it: the row's figures are the measured ones, and these the shipment's own. */
  declared?: { colli: number; weightKg: number; volumeCbm: number; weightMissing: boolean; volumeMissing: boolean };
  /** The package types its Cargo Details dimensions name ("Pallets, Cartons"), for papers where the shipment names none itself; left out for none. */
  packages?: string;
  /**
   * Where it stands in the box, marked by hand (Owl Council 2, L1): "booked", "in_hub", "loaded" or
   * "short_shipped". A sailing is set to Departed only once every counted shipment is loaded or
   * short_shipped; its "sailed" list and its load list go by this mark. A
   * short-shipped one is not in the box: it is listed, but takes no room in it and no share of its costs.
   */
  loadState?: "booked" | "in_hub" | "loaded" | "short_shipped";
  /**
   * The Booked or In hub above is our warehouse's word, not a mark given by hand (Council Outlay 19, W3): on the sailing's own
   * utilization read, for export cargo the warehouse has a record of. Left out otherwise.
   */
  hubFromWarehouse?: true;
  /** Why it was left behind, or how many of its colli were loaded, in words: "No space: 3 pallets too high", "6 of 10 colli"; "" or left out for neither. */
  loadNote?: string;
  /** Loaded in part: the colli that stayed behind, and where they went (Council Outlay 19, W4). Left out for any other. */
  rest?: RestOfShipment;
  /** Dangerous goods now, and not on the day it was linked (Owl Council 2, C10); false or left out otherwise, and for a link from before this was remembered. */
  dangerousSinceLinked?: boolean;
  /**
   * Where its cargo stands in our own warehouse (Owl Council 2, T14): only on the sailing's own utilization read, and
   * only while the box's `warehouseShown` is true; null when the warehouse has no live gate record of it.
   */
  warehouse?: CoLoadingWarehouseState | null;
  /** On the same read: its cargo is to go in the box and is not in the hub yet (Council Outlay 19, K6). Left out otherwise, and on export while the warehouse did not answer. */
  notInHub?: true;
  /** Dangerous goods whose UN number or class is missing (Council Outlay 19, C4): only a manager closes the box with it. Left out otherwise. */
  dangerousUnnamed?: true;
  /** On an export sailing: whether it has the MRN it leaves the country on (Council Outlay 19, C5); left out where none is wanted. */
  exportMrn?: "given" | "missing";
  /** On the sailing's own utilization only: its customs facts, null where customs does not clear it; left out while its files could not be read. */
  customs?: CoLoadingCustomsFacts | null;
  /** On the same read, of dangerous goods: the safety papers not on file, "MSDS" and "Dangerous Goods Declaration"; left out otherwise. */
  safetyPapersMissing?: string[];
}

/** Where a shipment's cargo stands in our own warehouse, as Co-Loading reads it (warehouse services/warehouseState). */
export interface CoLoadingWarehouseState {
  shipmentId: string;
  /** expected | at_gate | received | ready (for pick-up) | short | released */
  state: string;
  /** Received: what the pick-up still waits for, by the release lines' names (Owl Council 2, S9); [] otherwise. */
  waitingFor: string[];
  movementId: string;
  /** The warehouse position's reference (WCZ...). */
  ref: string;
  /** When it got there; null while only expected. */
  at: string | null;
  shortColli: number;
  /** The shipment has more live gate records than this one. */
  more: number;
  /** What the warehouse measured: the latest re-weigh (and whether beyond the tolerance), the remeasured lines' totals. */
  measured: {
    weighedKg: number | null;
    weighedVariancePct: number | null;
    weighedFlagged: boolean;
    remeasured: { colli: number; kg: number; cbm: number } | null;
  };
  /** Storage past free time while the cargo is still here; null otherwise. */
  storage: { chargeableDays: number; estimatedCzk: number } | null;
  /** The export container at the hub the cargo is planned or stuffed in, while it has not gone out (Test Council S5-05); null when in none. */
  box: { number: string; stuffed: boolean } | null;
  /** Export cargo at the hub that has not left it (Test Council S5-06). */
  stillAtHub: boolean;
  /** Part of the cargo is still to come in: another gate record of the shipment is only expected. */
  partExpected?: true;
  /** Ready by the release lines: whether the release's prepayment stop was asked - "not_asked" on Co-Loading's reads (S5-01). */
  payment: string;
  /** Who collects the cargo: customer | us | unknown (S5-02). */
  collection: string;
}

/** An export box the warehouse made from a Master Job, with the VGM as it was sent there (Test Council S5-Q4 (b)). */
export interface WarehouseVgmBox {
  /** The container's number as the warehouse holds it. */
  number: string;
  /** The VGM as it was sent: the gross weight, who sent it and when; null while not sent. */
  vgmSent: { kg: number; by: string; at: string } | null;
  /** Sent, and the box weighs another figure now: it is to be sent again. */
  sentDiffers: boolean;
  /** What the box weighs by the warehouse's records now; null while it is not known. */
  nowKg: number | null;
  /** ISO; null while the box has not gone out. */
  gateOutAt: string | null;
}

/** How full a Co-Loading sailing's box is (lib/boxUtilization). */
export interface BoxUtilization {
  /** The sailing's container type: "40' HC". */
  containerType: string;
  /** What the type takes; null for a type with no capacity figures. */
  capacity: {
    containerType: string;
    insideCbm: number | null;
    planningCbm: number | null;
    standardKg: number;
    heavyTestedKg: number | null;
    maxKg: number;
    /** The service's lower weight for the inland leg, in kg, when it is below the box's own limit; else null. */
    inlandKg: number | null;
    /** The share of the inside volume the planning volume is, in whole percent. */
    planningPct: number;
    /** How many containers the figures above are added up over. */
    containers: number;
    /** The sailing has left: the share and the inland weight are those it left with, not today's. Left out before. */
    asItLeft?: boolean;
  } | null;
  /** null where the type has no volume (reefers, flat racks) or no capacity at all. */
  volume: BoxMeter | null;
  weight: BoxMeter | null;
  /** The fuller meter's percentage: how full the box is. */
  fullPct: number | null;
  limitedBy: "volume" | "weight" | null;
  /** What is in the box or meant for it: neither the cancelled nor the Short-shipped shipments. */
  totals: { shipments: number; colli: number; weightKg: number; volumeCbm: number; freightTons: number };
  /** Shipments of those totals with no weight, and with no volume: the totals are too low by them. */
  missing: { weight: number; volume: number };
  /** Linked shipments not in the totals: the cancelled ones, and apart from them those that are Short-shipped. */
  notCounted: number;
  shortShipped: number;
  rows: BoxUtilizationRow[];
  /** Handling agents' bookings that wait for us: in the meters, not in the totals or the rows. Left out when none. */
  waiting?: BoxWaitingBooking[];
  /**
   * On the sailing's own utilization read only (Council Outlay 19, W5): each container's own meters, where the Master Job
   * names which shipment is in which, and the job numbers it names in none. Left out otherwise: the meters above are of all together.
   */
  perContainer?: { containers: ContainerFill[]; notPlaced: string[] };
  /** The same read: rests of shipments on other sailings said to come on this one (W4). In no figure. */
  restsComing?: RestComing[];
  /**
   * On the sailing's own utilization read only: whether the Warehouse column is shown - false when the warehouse did not
   * answer (Owl Council 2, T14).
   * Each row's `warehouse` is set while it is true.
   */
  warehouseShown?: boolean;
  /** With `warehouseShown`: the warehouse's tolerance on weight and volume, in percent (5 when it could not be read). */
  tolerancePct?: number;
}

/** An amount of a sailing's earnings: in CZK, and in EUR at the shipment's own rate (null when that is not known). */
export interface EarningsAmount {
  czk: number;
  eur: number | null;
}

/** A linked shipment's part in its sailing's earnings, from its own Costs Breakdown. */
export interface EarningsRow {
  shipmentId: string;
  jobNumber: string;
  customer: string;
  status: string;
  /** False for a cancelled shipment: listed, not in the totals. */
  counted: boolean;
  /** Short-shipped: it was not in the box, so it carries no share of its costs, and its selling and own costs are not in the totals. Left out when it was. */
  leftBehind?: boolean;
  /** W/M: the greater of its tonnes and its cbm. */
  freightTons: number;
  /** False when its money could not be read: the amounts below are then not known, not 0. */
  moneyKnown: boolean;
  /** Its selling lines ticked "Invoice", and what of them is invoiced. */
  selling: EarningsAmount;
  invoiced: EarningsAmount;
  /** Its inland delivery buying lines, and its other buying lines of its own. */
  inland: EarningsAmount;
  other: EarningsAmount;
  /** Selling less inland delivery and other costs: what it earns before the box is paid for. */
  beforeBox: EarningsAmount;
  /** Its own freight and local-charge buying lines, and a master job's shares: NOT counted, the box covers them. */
  ownBox: EarningsAmount;
  masterJob: EarningsAmount;
  /** Its selling that passes a Master Job's extra on (demurrage, storage, ...): counted in `selling` only by what it earns over the extra's cost (Owl Council 2, F2; Test Council S2-02). */
  passedOn?: EarningsAmount;
  /** What the Master Job's extras it passes on cost: taken off `passedOn` in `selling`. Left out by an older answer. */
  passedOnCost?: EarningsAmount;
  /** Its share of the box costs by W/M, and what it earns after it; null while no box cost is set or it has no share. */
  boxShare: EarningsAmount | null;
  profit: EarningsAmount | null;
  /** In the box, but with no weight and no volume: it carries no share of the box. */
  noShare: boolean;
  /** Its weight or its volume is missing: its W/M, and so its share of the box, may be too low. */
  cargoGap: "weight" | "volume" | null;
  /** Its cargo figures cannot be right (bigger or heavier than the box, a density no cargo has): its share is not to be trusted. */
  cargoImplausible: boolean;
  /** Not what this box is for ("Air Freight", "Full Load"); null when it belongs. */
  odd: string | null;
  /** Road freight lines typed by hand on it: the trunk haul to the hub belongs to the box's Origin Costs. */
  handRoadLines: number;
  /** It earns less per W/M before the box than the service's minimum (Council Outlay 14, B4): a mark, nothing more. */
  belowFloor?: boolean;
  noSelling: boolean;
  untickedLines: number;
  /** Selling lines whose invoice was credited in full: no revenue until they are invoiced again, as in Job Profit. Left out by an older answer. */
  creditedLines?: number;
  unrecognisedLines: number;
  missingCurrencies: string[];
  inMasterJob: boolean;
}

/** A Co-Loading sailing's earnings (lib/coLoadingEarnings). Managers only. */
/**
 * A sailing's profit with each box cost at its invoices, one not invoiced yet at its estimate (Council Outlay 19, F4).
 * `invoiced` of `costs` are invoiced in full; `allIn`: every one is, so it is the result and no estimate any more. The
 * profit is null while an amount has no exchange rate.
 */
export interface ProfitAtInvoiced {
  invoiced: number;
  costs: number;
  allIn: boolean;
  profit: EarningsAmount | null;
  marginPct: number | null;
}

export interface SailingEarnings {
  /** False when the shipments' money could not be read at all. */
  moneyKnown: boolean;
  /** False when an amount is left out (a currency with no rate) or a shipment's money is not known. */
  complete: boolean;
  totals: {
    /** All of these are what is in the box: without the cancelled and the Short-shipped ones (`shortShipped`). */
    shipments: number;
    freightTons: number;
    selling: EarningsAmount;
    invoiced: EarningsAmount;
    inland: EarningsAmount;
    other: EarningsAmount;
    beforeBox: EarningsAmount;
    /**
     * Its shipments' own freight and local charges, and their shares of a master job's costs: what is
     * on the shipments' own Costs for this box. Not counted in the profit - the box costs stand for
     * them - and shown beside the box costs, so the estimate meets what is booked (Owl Council 2, F1).
     */
    ownBox: EarningsAmount;
    masterJob: EarningsAmount;
    /**
     * Selling that passes a Master Job's extra on (demurrage, detention, storage, waiting, an inspection,
     * customs - what the box estimate never includes): counted in `selling` only by what it earns over
     * the extra's cost, `passedOnCost` (Owl Council 2, F2; Test Council S2-02).
     */
    passedOn: EarningsAmount;
    passedOnCost?: EarningsAmount;
    /** The box costs, and the profit after them; null while no box cost is set. */
    boxCosts: EarningsAmount | null;
    profit: EarningsAmount | null;
    /** Profit as a share of the revenue, in %, one decimal; null without revenue. */
    marginPct: number | null;
  };
  boxCosts: SailingBoxCosts;
  /**
   * The containers whose costs are still the service's defaults, written when the sailing was made:
   * nobody has confirmed them for this sailing (Owl Council 2, F9). Left out where it is not read.
   */
  unconfirmedContainers?: number[];
  /**
   * Each of those costs by itself (Test Council S2-05): a container's cost a person changed is
   * confirmed, its other defaults are not until someone confirms them ("Confirm as they are").
   * Left out where it is not read.
   */
  unconfirmedLines?: { containerNo: number; kind: BoxCostKind }[];
  /**
   * What of the box is invoiced, cost by cost, beside its estimate (Test Council S2-01, S2-03, S2-04):
   * the one rule the month-end accrual list follows too (lib/coLoadingBooked). Left out where it is
   * not read (the list of sailings).
   */
  booked?: BoxBooked;
  /** The profit once the box's invoices are counted (Council Outlay 19, F4). Left out while none of its costs is invoiced, or where that is not read. */
  atInvoiced?: ProfitAtInvoiced;
  /**
   * The revenue (Council Outlay 19, F3): what the customers of the shipments in the box are to be invoiced in all and what of it is, an
   * extra sold on at its full amount too. `openShipments`: how many are not invoiced in full, or are owed a credit note.
   */
  revenue?: { total: EarningsAmount; invoiced: EarningsAmount; toInvoice: EarningsAmount; openShipments: number };
  /** The box costs are set but no shipment has a W/M to share them by: the total carries them, no row does. */
  boxUnshared: boolean;
  /**
   * How many W/M must be sold to cover the box costs, at what the loaded shipments earn per W/M
   * before the box; null while no box cost is set, nothing is loaded, a loaded shipment is not
   * priced (`breakEvenWaitsFor`), a box cost could not be valued (`boxCosts.missingCurrencies`) or
   * is not set yet (`boxCosts.notSet`).
   */
  breakEven: {
    /** null when the loaded shipments earn nothing before the box: no load would cover it. */
    wm: number | null;
    loadedWm: number;
    /** The break-even as a share of what is loaded (0.766 = 76.6% of today's load); null with `wm`. */
    ofLoaded: number | null;
    reached: boolean;
    /** The break-even as a share of what the box is planned to take, in whole %; over 100 = more than the box takes. null with `wm` or without a capacity. */
    boxPct: number | null;
  } | null;
  /** How many loaded shipments are not priced yet (no selling lines, money not known, or an amount in a currency with no exchange rate): break-even is not worked out until none is. */
  breakEvenWaitsFor: number;
  /** The service's minimum earning per W/M before the box, in EUR, and how many rows are below it; null and 0 while the service has none. Left out where the sailing's earnings are worked out without the service. */
  minEarningPerWm?: number | null;
  belowFloor?: number;
  /** The space of the box not sold, in % of the box, and its share of the box costs; null without box costs or a capacity, or while a box cost could not be valued or is not set. */
  unsold: { pct: number; cost: EarningsAmount } | null;
  /** How many counted shipments each remark is about. */
  notes: {
    noSelling: number;
    unticked: number;
    /** Left out by an older answer. */
    credited?: number;
    ownBox: number;
    inMasterJob: number;
    unrecognised: number;
    noShare: number;
    cargoGap: number;
    cargoImplausible: number;
    odd: number;
    handRoad: number;
    missingCurrencies: string[];
  };
  /** Linked shipments not in the totals (cancelled), what they sell for, and what they cost of their own (a failed collection, storage). */
  notCounted: number;
  notCountedSelling: EarningsAmount;
  notCountedCosts: EarningsAmount;
  /** The Short-shipped ones, not in the totals either: what they sell for and cost of their own. Left out when there is none. */
  shortShipped?: { shipments: number; selling: EarningsAmount; costs: EarningsAmount };
  rows: EarningsRow[];
}

/** The three costs of a box: its origin charges, its ocean freight, its destination charges. */
export type BoxCostKind = "origin" | "ocean" | "destination";

/** One cost of one container: an estimate in its own currency; no amount = not set. */
export interface BoxCostLine {
  kind: BoxCostKind;
  amount: number | null;
  currency: string;
  note: string;
  /** Its value in CZK; null when not set or when its currency has no rate. */
  czk: number | null;
}

export interface BoxCostContainer {
  containerNo: number;
  lines: BoxCostLine[];
  total: EarningsAmount;
}

/** The costs of a sailing's boxes, per container and added up (lib/coLoadingBoxCosts). */
export interface SailingBoxCosts {
  /** False while no cost has an amount: no profit is shown then. */
  set: boolean;
  containers: BoxCostContainer[];
  total: EarningsAmount;
  /** CZK for one EUR, and the day whose ČNB rates value the costs; null when the rates could not be read. */
  eurRate: number | null;
  rateDate: string | null;
  /** The sailing's departure date, whose rates are asked for; null while it has none - then the latest rates are used. */
  departureDate: string | null;
  /** The rates may still move: the sailing has no departure date, or its day's fixing is not out yet. */
  rateProvisional: boolean;
  /**
   * The ČNB rates could not be read at all (the rates service did not answer): every cost not in CZK
   * is then in `missingCurrencies`, for that reason and not because the currency has no rate.
   */
  ratesNotRead: boolean;
  /** Currencies with no rate: their amounts are left out of the total. */
  missingCurrencies: string[];
  /** Costs still without an amount, once any is set. */
  notSet: { containerNo: number; kind: BoxCostKind }[];
  /** Containers the sailing no longer has whose costs are kept and not counted. */
  ignoredContainers: number[];
}

/** An amount in its own currency. */
export interface MoneyIn {
  currency: string;
  amount: number;
}

/**
 * A Co-Loading box's buying lines as Invoicing sums them (Test Council S2-01): of the sailing's Master
 * Job, or of its shipments' own Costs; by the box cost they stand for ("extra": what the box estimate
 * never includes - demurrage, detention, storage, waiting, an inspection, customs), by whether the
 * supplier's invoice is in (a real cost filled in, or the line on a supplier invoice) and by currency.
 */
export interface BoxBookingLine {
  kind: BoxCostKind | "extra";
  booked: boolean;
  currency: string;
  amount: number;
}

/** How one box cost of a sailing - its Origin Costs, Ocean Freight or Destination Costs, every container's together - stands against its invoices. */
export interface BoxCostBooking {
  kind: BoxCostKind;
  /**
   * Where its invoices are read: the sailing's Master Job once that has a line of it, else the
   * shipments' own Costs; "none" while neither has one. The Master Job's own lines, never the houses'
   * shares of them: a share follows its line only when the split is processed again, and never on a
   * house already invoiced to its customer.
   */
  source: "master_job" | "own" | "none";
  /**
   * - invoiced: its invoices are in: nothing is accrued; a difference from the estimate is a variance.
   * - part: some of its lines on the Master Job are invoiced, others are still estimates there: those are to accrue.
   *   Or its invoices are in, far below its estimate (`shortBy`, Review money M1): what it is short by is to accrue.
   * - not_invoiced: none of it is invoiced: its estimate is to accrue.
   * - not_set: no estimate on the sailing, and nothing of it on the Master Job or the shipments' own Costs.
   */
  state: "invoiced" | "part" | "not_invoiced" | "not_set";
  /** The sailing's estimate of it, by currency; empty while not set. */
  estimate: MoneyIn[];
  /** The containers with no estimate of it. */
  notSet: number[];
  /** What its invoices come to, by currency - with a house's own invoiced lines that count toward them (`ownInvoiced`). */
  booked: MoneyIn[];
  /** Its lines on the Master Job still without an invoice: estimates only. */
  estimatedOnMasterJob: MoneyIn[];
  /** Its lines with an estimate only, on the Master Job and on the shipments' own Costs: Accounts Payable's Expected list accrues them. */
  onExpected: MoneyIn[];
  /**
   * What is to accrue of it, by currency: its estimate while nothing of it is invoiced - the Master
   * Job's estimates where the sailing has none - or the Master Job's lines not invoiced yet, or what its
   * invoices are short of its estimate by (`shortBy`); less what Accounts Payable's Expected list
   * accrues of it already (`onExpected`, valued at the estimate's rates).
   */
  toAccrue: MoneyIn[];
  /** Only the Master Job has an estimate of it, the sailing none: it is accrued at the Master Job's, on Accounts Payable's Expected list (`onExpected`). */
  accruedAtMasterJob: boolean;
  /** The estimate and what is invoiced, in CZK and EUR at the estimate's rates (the departure day's); null for none, or while an amount has no rate. */
  estimateValue: EarningsAmount | null;
  bookedValue: EarningsAmount | null;
  /**
   * What it comes to as things stand (Council Outlay 19, F4): its invoices and, at the estimate, what is still to come of
   * it - in CZK and EUR at the estimate's rates; null while an amount has no rate. 0 where there is nothing of it.
   */
  comesTo: EarningsAmount | null;
  /** Invoiced, and every container estimated: what is invoiced less the estimate, at the estimate's rates - a price difference, never accrued; null otherwise. */
  variance: EarningsAmount | null;
  /**
   * Its invoices are in and come to far less than its estimate - more than a quarter less, or on a box of several
   * containers less by three quarters of its smallest container's estimate or more (Review money M1): one container's
   * invoice, or one supplier's, may be all that is in. What it is short by - in the estimate's currency where the
   * estimate and the invoices are all in that one, else in CZK at the estimate's rates - is to accrue, until the last
   * invoice is in. Empty otherwise.
   */
  shortBy: MoneyIn[];
  /**
   * Its invoiced lines on a counted shipment's own Costs that count toward what is invoiced of it, in `booked` (Review 2
   * money minor 1): the Master Job's invoices alone are far below the estimate, and its last invoice may be booked on a
   * house - so it is not accrued again. Named, as it may also be entered twice. Empty otherwise.
   */
  ownInvoiced: MoneyIn[];
  /**
   * Its invoices are in but could not be set against its estimate - an amount in a currency with no rate, or no rates read
   * (Review 2 money minor 2): it may still be short. Nothing of it is accrued, and the box stays on the list to be checked.
   */
  unvalued: boolean;
  /** Lines of it on the shipments' own Costs while the Master Job is where it is invoiced: maybe entered twice. */
  alsoOwn: MoneyIn[];
  /**
   * A manager's "All invoices are in" of it (Review 2 money M2): who, when (ISO) and what its invoices came to then. While
   * it holds, it counts as invoiced in full and nothing of it is accrued; `lapsed`: its invoices have changed since, so it
   * is judged again. Left out while it is not ticked.
   */
  invoicesIn?: InvoicesInTick;
}

/** A manager's "All invoices are in" of a box cost (Review 2 money M2): who, when (ISO), what its invoices came to then, and whether they have changed since (`lapsed`). Named, so the accrual list's answer can name it too: Encore reads no `X | undefined` type (such as `BoxCostBooking["invoicesIn"]`) in an answer. */
export interface InvoicesInTick {
  byName: string;
  at: string;
  invoiced: MoneyIn[];
  lapsed: boolean;
}

/** What of a sailing's box is invoiced, cost by cost, beside its estimate (lib/coLoadingBooked). */
export interface BoxBooked {
  /** False when it could not be read (Invoicing did not answer): nothing is judged then. */
  read: boolean;
  /** The Master Job whose lines are read: the sailing's own, else the one all its shipments are in; null for none. */
  masterJobId: string | null;
  /**
   * The sailing has no Master Job of its own and the one its shipments are on is not read (Review money minor 1):
   * it is another live sailing's own, or not every counted shipment is on it - so the box is read with none. "not_read":
   * whether it is another sailing's could not be read, so the box is not judged (`read` false): that read failing costs only the boxes that need it.
   * null otherwise.
   */
  masterJobLeftOut: "other_sailing" | "not_all" | "not_read" | null;
  costs: BoxCostBooking[];
  /** The Master Job's extras (demurrage, detention, storage, waiting, inspection, customs): no part of the box costs, left out of every figure above. Invoiced, and estimates only. */
  extras: { booked: MoneyIn[]; estimated: MoneyIn[] };
  /** The costs' figures together, in CZK and EUR at the estimate's rates; an amount with no rate is left out of them and its currency named. */
  totals: {
    estimate: EarningsAmount;
    booked: EarningsAmount;
    onExpected: EarningsAmount;
    toAccrue: EarningsAmount;
    alsoOwn: EarningsAmount;
    /** The invoiced costs' variances together; null while none can be said. */
    variance: EarningsAmount | null;
  };
  missingCurrencies: string[];
}

/** One kept change of a box cost. */
export interface BoxCostChange {
  id: string;
  /** The container whose cost changed; 0 for a change of the sailing itself. */
  containerNo: number;
  /**
   * A box cost, or a change of the sailing itself: "containers" (old and new number in the amounts), "departure" and
   * "cutoff" and "docs_cutoff" (old and new day in the notes, with the hour where there is one: "2026-12-20 14:00"), "vessel", "voyage", "pol", "pod", "hub", "container_type" (old and new words in the notes).
   * "invoices_in": a manager's "All invoices are in" of a box cost ticked (the cost and its invoices in the new note) or
   * taken back (in the old note) (Review 2 money M2).
   * "costs_checked": a manager checked the box costs for the departure date in the new note, and left them as they are.
   * "agent_booking": a handling agent's booking, the whole sentence in the new note. "load_state": shipments marked in the
   * box, how many in the new amount and the mark in the new note. "rest": where the rest of a shipment loaded in part went,
   * the whole sentence in the new note. "screening": the parties' screening as the box left, in the reason. "cancelled": why, in the new note.
   */
  kind: BoxCostKind | "containers" | "departure" | "cutoff" | "docs_cutoff" | "vessel" | "voyage" | "pol" | "pod" | "hub" | "container_type" | "stage" | "note" | "check" | "master_job" | "invoices_in" | "costs_checked" | "agent_booking" | "load_state" | "rest" | "screening" | "cancelled";
  oldAmount: number | null;
  oldCurrency: string;
  oldNote: string;
  newAmount: number | null;
  newCurrency: string;
  newNote: string;
  /** Why a box cost was changed after the sailing left; left out for every other change. */
  reason?: string;
  /** A box cost written as the service's default when the sailing was made: nobody set it. Left out for every other change. */
  serviceDefault?: boolean;
  changedByName: string;
  changedAt: string;
}

/** A sailing's profit at a glance, for the list of sailings. Managers only. */
export interface SailingProfit {
  sailingId: string;
  /** False when the shipments' money could not be read: no profit is known then. */
  moneyKnown: boolean;
  /** False while no box cost has an amount: no profit is shown then. */
  boxCostsSet: boolean;
  /** Profit after the box costs; null while no box cost is set or the money is not known. */
  profit: EarningsAmount | null;
  marginPct: number | null;
  /** False when an amount is left out or a shipment's money is not known. */
  complete: boolean;
  /** False when a box cost is still not set, or costs are kept for a container the sailing no longer has. */
  boxCostsComplete: boolean;
  /** False when a loaded shipment has no selling lines yet. */
  revenueComplete: boolean;
  /** The box costs' rate may still move. */
  provisional: boolean;
  /** No shipment is loaded: the profit is the box costs alone, which nobody carries yet. Left out otherwise. */
  nothingLoaded?: boolean;
  /** How many loaded shipments earn less per W/M than the service's minimum (Council Outlay 19, F6), as its Earnings tab marks them. Left out for none. */
  belowFloor?: number;
}

/** Who set a shipment's customs status to Customs Cleared/Released, for Warehouse's customs follow (Owl Council 2, C3). */
export interface CustomsClearedBy {
  /** Their name; "" when its history does not say. */
  name: string;
  /** When, as an ISO time; null with no name. */
  at: string | null;
}

/** A Master Job as a warehouse container reads it (Owl Council 2, L7 / W9): the box's one record. */
export interface MasterJobBox {
  id: string;
  mczNumber: string;
  /** Import / Export, as the Master Job holds it. */
  tradeDirection: string;
  freightMode: string;
  bookingNumber: string;
  masterBolNumber: string;
  vessel: string;
  voyage: string;
  pod: string;
  shippingLine: string;
  /** Its containers, with the houses (shipment ids) on each. */
  containers: { containerNumber: string; sealNumber: string; type: string; shipmentIds: string[] }[];
  /** The shipments on it, each once: the warehouse leaves the cancelled ones out of its counts and names a missing one by its job number. */
  houses?: { shipmentId: string; jobNumber: string; cancelled: boolean }[];
}

/** The seals of one container before a warehouse close wrote its own over them: the Master Job's line, and the houses that had another. */
export interface SealsBefore {
  seal: string;
  onShipments: { shipmentId: string; seal: string }[];
}

/** What a Master Job's container line held when the warehouse's seal was put on it or taken off. */
export interface SealBackAnswer {
  mczNumber: string;
  previous: string;
  /** Put on: the houses' own seals where they were others than the line's ("" for none). Taken off: the houses that have such a one again. */
  onShipments: { shipmentId: string; seal: string }[];
}

/** An exception recorded on a Trucking consignment of the job (Owl Council 3, S5). */
export interface TruckingExceptionToJob {
  shipmentId: string;
  exceptionId: string;
  /** DAMAGE | SHORTAGE | OVERAGE | FAILED_DELIVERY | WAITING_TIME | REDELIVERY | NO_SHOW | OTHER */
  kind: string;
  /** A failed delivery's reason: REFUSED_DAMAGED (the goods were refused as damaged) opens a claim as a damage does */
  failedReason: string | null;
  label: string;
  consignmentRef: string;
  pieces: number | null;
  note: string;
}

/** What came of an exception from Trucking on its job. */
export interface TruckingExceptionToJobResult {
  /** false when the job was told before (a send repeated) */
  posted: boolean;
  /** A damage or shortage: the job's cargo claim it opened or was added to; null for none. */
  claimId: string | null;
  /** true when that claim was opened by this exception (a send repeated says so again), false when it is the job's open one */
  claimOpened: boolean;
}

/** A job due at the warehouse (Warehouse's Due in list). */
export interface WarehouseDueInShipment {
  shipmentId: string;
  jobNumber: string;
  customerName: string;
  /** YYYY-MM-DD; "" for one listed by its sailing's cut-off alone. */
  etaWarehouse: string;
  /** The export sailing it is booked on, until that leaves, with the day and hour its cargo must be in by; `late`: that has passed. Left out for none. */
  sailing?: { name: string; hub: string; cutoffDate: string | null; cutoffTime: string; late: boolean };
  status: string;
  /** The declared cargo in one line: pieces and packing, weight, volume. "" when nothing is declared. */
  dimensionsSummary: string;
}

/** A Trucking consignment asked about for its job's cargo claims. */
export interface TruckingClaimConsignment {
  id: string;
  shipmentId: string;
  /** When it was delivered (ISO): the claim's deadlines count from here; null = not yet */
  deliveredAt: string | null;
}

/** What is said of one open cargo claim on one consignment, in the words of Shipments → Managers. */
export interface TruckingCargoClaimTag {
  consignmentId: string;
  claimId: string;
  text: string;
  urgent: boolean;
}

/** What a shipment could not pass on to the other modules for good, for the managers' "Send again". */
export interface ShipmentUnsent {
  shipmentId: string;
  jobNumber: string;
  /** The shipment is deleted, and it is the delete the others have not heard of. */
  deleted: boolean;
  /** In words: "Pick-Up Date to Trucking". */
  what: string[];
  /** The latest error, in our own wording. */
  lastError: string;
  /** When the oldest of them was made (ISO). */
  since: string;
}
