import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";
import type {
  ShipmentItem,
  ContainerLine,
  CargoItemLine,
  CargoDimensionLine,
  CommercialInvoiceLine,
  CostImportOutcome,
  CustomsPriority,
  QuotedSailingOutcome,
  QuoteLinkOutcome,
} from "../interfaces/interfaces";

interface ShipmentCreateRequest {
  /**
   * Not used: the shipment always gets the company's next CZ job number when it is stored
   * (see the response). Still accepted so clients that send the previewed number keep working.
   */
  jobNumber?: string;
  shipper?: string;
  consignee?: string;
  pol?: string;
  pod?: string;
  destination?: string;
  countryCode?: string;
  origin?: string;
  tradeDirection?: string;
  loadType?: string;
  status?: string;
  /** Why the job is cancelled: required when it is created as "Cancelled Shipment" ("Say why the shipment is cancelled"); stored trimmed. */
  // MaxLen counts bytes and a Czech letter takes two: the limit in characters is the service's.
  cancelReason?: string & MaxLen<4000>;
  customsStatus?: string;
  vessel?: string;
  voyage?: string;
  shippingLine?: string;
  bookingNumber?: string;
  typeOfPackages?: string;
  serviceName?: string;
  invoicingStatus?: string;
  personalReference?: string;
  agent?: string;
  hsCode?: string;
  cargoDescription?: string;
  dangerous?: string;
  outOfGauge?: string;
  temperatureControlled?: string;
  incotermOrigin?: string;
  incotermDestination?: string;
  houseBolNumber?: string;
  masterBolNumber?: string;
  houseBolType?: string;
  masterBolType?: string;
  pcs?: string;
  totalWeightTons?: string;
  totalVolumeCbm?: string;
  cargoOrigin?: string;
  commercialInvoiceValue?: string;

  // Meta
  shipmentsDate?: string;
  department?: string;
  personInCharge?: string;
  holidayCover?: string;

  // Customer
  customerId?: string;
  shipperId?: string;
  consigneeId?: string;
  /** The Agent picked from the Customer Database (any company). */
  agentId?: string;
  principalPartyId?: string;
  principalParty?: string;
  customer?: string;
  customerPic?: string;
  /**
   * The Customer Database contact the Customer's PIC is (one of the customer's live contacts): its
   * current name is stored as customerPic. Without it a customerPic name is matched to a contact.
   * null clears the Customer's PIC.
   */
  customerPicContactId?: string | null;
  customerReference?: string;

  // Commercial parties
  pickupAddress?: string;
  deliveryAddress?: string;
  // Structured pick-up / delivery place (see the update request).
  pickupSiteId?: string | null;
  pickupPostcode?: string | null;
  pickupCountry?: string | null;
  deliverySiteId?: string | null;
  deliveryPostcode?: string | null;
  deliveryCountry?: string | null;
  shipperContact?: string;
  consigneeContact?: string;
  /**
   * The contact of the shipper's / consignee's customer the Contact is: its current name is stored
   * as the Contact. Without it a Contact naming one of the party's contacts is linked to it; any
   * other name stays as typed, with no id.
   */
  shipperContactId?: string | null;
  consigneeContactId?: string | null;
  /** The Agent's Contact as a contact of the Agent; null for a typed name. */
  agentPicContactId?: string | null;
  shipperOpeningFrom?: string;
  shipperOpeningTo?: string;
  consigneeOpeningFrom?: string;
  consigneeOpeningTo?: string;

  // Status / mode
  freeComments?: string;
  freightPayableAt?: string;
  hub?: string;
  cfs?: string;
  freightMode?: string;

  // Agent
  agentPic?: string;
  serviceType?: string;

  // Insurance
  insurance?: string;

  // Dates
  estimatedDeparture?: string;
  estimatedArrival?: string;
  cargoReadinessDate?: string;
  pickupDate?: string;
  pickupTime?: string;
  closingDate?: string;
  vgmClosing?: string;
  siClosing?: string;
  closingTime?: string;
  vgmClosingTime?: string;
  siClosingTime?: string;
  amsDeadline?: string;
  amsDeadlineTime?: string;
  isfDeadline?: string;
  isfDeadlineTime?: string;
  releaseReference?: string;
  releaseDepot?: string;
  redeliveryReference?: string;
  redeliveryDepot?: string;
  etaWarehouse?: string;
  plannedDeliveryDate?: string;
  plannedDeliveryTime?: string;

  // Commercial
  commercialInvoice?: string;
  creditCheck?: string;
  approvedBy?: string;
  bookingConfirmation?: string;
  customsProcedure?: string;
  customsOffice?: string;
  /** "" counts as Standard. */
  customsPriority?: CustomsPriority | "";
  customsDeadline?: string;
  equipmentDelivery?: string;
  equipmentDeliveryDate?: string;
  equipmentDeliveryTime?: string;
  supplierPic?: string;

  // Compliance
  vgm?: string;
  shippingInstructions?: string;
  ams?: string;
  isf?: string;
  bolDraft?: string;

  // Switch BoL
  switchBol?: string;
  switchBolApprovedBy?: string;
  switchBolNumber?: string;

  // Containers (4 sets)
  containerCount1?: string;
  containerLength1?: string;
  containerType1?: string;
  containerCount2?: string;
  containerLength2?: string;
  containerType2?: string;
  containerCount3?: string;
  containerLength3?: string;
  containerType3?: string;
  containerCount4?: string;
  containerLength4?: string;
  containerType4?: string;

  // Detail rows (containers + cargo lines)
  containers?: ContainerLine[] & MaxLen<500>;
  cargoItems?: CargoItemLine[] & MaxLen<2000>;
  cargoDimensions?: CargoDimensionLine[] & MaxLen<2000>;
  // Replaces the shipment's commercial invoices when present.
  commercialInvoices?: CommercialInvoiceLine[] & MaxLen<500>;

  // Quote
  salesNumber?: string;
  selling?: string;
  buying?: string;
  quoteValidity?: string;
  validityStatus?: string;
  salesPerson?: string;
  /**
   * The reference of the sales quote the shipment is created from. The quote becomes the
   * shipment's Sales Number and, unless salesPerson is sent, its owner the Sales Person; the
   * quote is linked to the shipment and marked Won, and its cost lines are copied into Costs
   * Breakdown. An unknown reference is refused. When a live shipment was already created from
   * the quote the request is refused with HTTP 409 and details { shipmentId, jobNumber } of that
   * shipment - unless allowSecondShipment is sent.
   */
  fromQuoteNumber?: string & MaxLen<50>;
  /**
   * With fromQuoteNumber: the dataVersion of the quote the values sent were read from. When the quote
   * was changed since, nothing is created and the request is refused (aborted, HTTP 409).
   */
  expectedQuoteDataVersion?: number;
  /** With fromQuoteNumber: create the shipment although the quote already has one. */
  allowSecondShipment?: boolean;
  /**
   * The House B/L a document reading (a pre-alert's house) creates the shipment for, stored as its
   * House BoL Number. A House B/L is one shipment: when a live shipment of the company has it
   * already (letters and digits compared, any case) nothing is created and the request is refused
   * with HTTP 409 and details { shipmentId, jobNumber } of that shipment - also for two at once.
   */
  fromHouseBol?: string & MaxLen<100>;
  /**
   * The master job (its id) the shipment is made on, in the same write: held to the rules of linking one
   * (Load Type, Freight Mode) before anything is created, and it takes the master job's values as a linked
   * shipment does. Its containers stay its own. Refused with code not_found for an unknown one, and aborted
   * when the master job is changed or deleted at that moment. Not with fromQuoteNumber.
   */
  masterJobId?: string;
  /**
   * The values were read off a document: a blank one is left out, and the values read are told in the
   * shipment's History and Tracking as an edit writing them would be.
   */
  fromReading?: boolean;

  // No claim: it is derived from the shipment's claims (shipmentClaim.repository), never set here.
  // No createdBy: the server stamps who created the shipment from the signed-in user.
}

interface ShipmentCreateResponse {
  shipment: ShipmentItem;
  /** With fromQuoteNumber: whether the quote was told about the shipment, and what that made of it. */
  quoteLink?: QuoteLinkOutcome;
  /** With fromQuoteNumber: how many of the quote's cost lines were copied into Costs Breakdown. */
  costImport?: CostImportOutcome;
  /** With fromQuoteNumber, when the quote named its Co-Loading sailing: whether the shipment is on it, and why not. */
  quotedSailing?: QuotedSailingOutcome;
  /** With fromQuoteNumber: why containers or cargo lines were not saved although the shipment was created. */
  detailRowsError?: string;
}

export const shipmentCreate = api(
  { expose: true, auth: true, method: "POST", path: "/shipments" },
  async (req: ShipmentCreateRequest): Promise<ShipmentCreateResponse> => {
    const { jobNumber, ...data } = req;
    const auth = getAuthData()!;
    return shipmentService.create(auth.companyID, data, auth.userID, { creatorRole: auth.role });
  },
);
