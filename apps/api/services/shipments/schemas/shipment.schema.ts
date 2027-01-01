import { sql } from "drizzle-orm";
import { pgTable, text, numeric, date, uuid, boolean, index, uniqueIndex, check, jsonb } from "drizzle-orm/pg-core";
import { defaultTableColumns, defaultTableIndexes, tenantColumns, tenantIndex } from "../../../lib/db/defaults";
import { masterJobTable } from "./masterJob.schema";
import type { CargoDimensionLine, CustomsPriority, CustomsReceivedOverride } from "../interfaces/interfaces";

export const shipmentTable = pgTable(
  "shipment",
  {
    ...defaultTableColumns,
    ...tenantColumns,
    jobNumber: text("job_number").notNull(),
    shipper: text("shipper").notNull().default(""),
    consignee: text("consignee").notNull().default(""),
    personalReference: text("personal_reference").notNull().default(""),
    typeOfPackages: text("type_of_packages").notNull().default(""),
    serviceName: text("service_name").notNull().default(""),
    invoicingStatus: text("invoicing_status").notNull().default(""),
    bookingNumber: text("booking_number").notNull().default(""),
    loadType: text("load_type").notNull().default(""),
    shippingLine: text("shipping_line").notNull().default(""),
    // The SCAC of the carrier shippingLine names; never typed, "" when it names none we know (lib/carriers).
    carrierCode: text("carrier_code").notNull().default(""),
    pol: text("pol").notNull().default(""),
    pod: text("pod").notNull().default(""),
    destination: text("destination").notNull().default(""),
    hsCode: text("hs_code").notNull().default(""),
    cargoDescription: text("cargo_description").notNull().default(""),
    // Yes / No, picked in the shipments grid.
    dangerous: text("dangerous").notNull().default(""),
    outOfGauge: text("out_of_gauge").notNull().default(""),
    temperatureControlled: text("temperature_controlled").notNull().default(""),
    houseBolNumber: text("house_bol_number").notNull().default(""),
    masterBolNumber: text("master_bol_number").notNull().default(""),
    houseBolType: text("house_bol_type").notNull().default(""),
    // Who released the house BoL and when; empty until it is released.
    houseBolRelease: text("house_bol_release").notNull().default(""),
    masterBolType: text("master_bol_type").notNull().default(""),
    // The shipment's own release; on a master job the carrier's is kept there (masterJob.schema, D6 of Council Outlay 17).
    // The import's B/L in hand (D31): the day the original bills arrived, the day the telex release
    // came, and the day the delivery order was issued; null until then.
    originalsReceivedDate: date("originals_received_date", { mode: "string" }),
    telexReleaseReceivedDate: date("telex_release_received_date", { mode: "string" }),
    deliveryOrderDate: date("delivery_order_date", { mode: "string" }),
    vessel: text("vessel").notNull().default(""),
    voyage: text("voyage").notNull().default(""),
    pcs: text("pcs").notNull().default(""),
    totalWeightTons: numeric("total_weight_tons", { precision: 14, scale: 4 }),
    totalVolumeCbm: numeric("total_volume_cbm", { precision: 14, scale: 4 }),
    cargoOrigin: text("cargo_origin").notNull().default(""),
    countryCode: text("country_code").notNull().default(""),
    origin: text("origin").notNull().default(""),
    estimatedDeparture: date("estimated_departure", { mode: "string" }),
    estimatedArrival: date("estimated_arrival", { mode: "string" }),
    actualDeparture: date("actual_departure", { mode: "string" }),
    actualArrival: date("actual_arrival", { mode: "string" }),
    tradeDirection: text("trade_direction").notNull().default(""),
    agent: text("agent").notNull().default(""),
    incotermOrigin: text("incoterm_origin").notNull().default(""),
    incotermDestination: text("incoterm_destination").notNull().default(""),
    commercialInvoiceValue: numeric("commercial_invoice_value", { precision: 14, scale: 2 }),
    status: text("status").notNull().default("active"),
    customsStatus: text("customs_status").notNull().default(""),
    masterJobId: uuid("master_job_id").references(() => masterJobTable.id, { onDelete: "set null" }),

    // — Meta —
    shipmentsDate: date("shipments_date", { mode: "string" }),
    department: text("department").notNull().default(""),
    personInCharge: text("person_in_charge").notNull().default(""),
    holidayCover: text("holiday_cover").notNull().default(""),
    // The user Handled By / Holiday Cover names, by id (auth service, another database: no FK). Never
    // typed: set on every write of the e-mail when it is an active user of the company (lib/userLinks),
    // and filled for older rows by the daily backfill (crons/shipmentUserLinks.cron.ts). It outlives a
    // deactivation, so the cockpit can tell a user who left from a name that was never one.
    personInChargeUserId: uuid("person_in_charge_user_id"),
    holidayCoverUserId: uuid("holiday_cover_user_id"),
    // Why the job was cancelled (D22): required in the write that sets status Cancelled Shipment; kept when it is un-cancelled.
    cancelReason: text("cancel_reason").notNull().default(""),

    // — Customer —
    // Links the party fields to CRM customers (crm/customers service). Cross-database,
    // so these are plain uuids (no FK reference).
    customerId: uuid("customer_id"),
    shipperId: uuid("shipper_id"),
    consigneeId: uuid("consignee_id"),
    // The Agent as picked from the Customer Database (any company); null for a typed name.
    agentId: uuid("agent_id"),
    /** The party customs clears the shipment for; linked to a CRM customer like the others. */
    principalPartyId: uuid("principal_party_id"),
    principalParty: text("principal_party").notNull().default(""),
    customer: text("customer").notNull().default(""),
    customerPic: text("customer_pic").notNull().default(""),
    // The Customer Database contact the Customer's PIC names (customers service: no FK). The name
    // above stays as text for search and export; it follows renames of this contact.
    customerPicContactId: uuid("customer_pic_contact_id"),
    customerReference: text("customer_reference").notNull().default(""),

    // — Commercial Parties —
    pickupAddress: text("pickup_address").notNull().default(""),
    deliveryAddress: text("delivery_address").notNull().default(""),
    // Structured pick-up / delivery place for road freight. The site ids point at Customer
    // Database sites (customers service, another database: plain uuids, no FK). Postcode and
    // country (ISO 3166 alpha-2) are kept on the shipment so it can be priced and planned on
    // its own; the address text above stays what is shown.
    pickupSiteId: uuid("pickup_site_id"),
    pickupPostcode: text("pickup_postcode"),
    pickupCountry: text("pickup_country"),
    deliverySiteId: uuid("delivery_site_id"),
    deliveryPostcode: text("delivery_postcode"),
    deliveryCountry: text("delivery_country"),
    shipperContact: text("shipper_contact").notNull().default(""),
    consigneeContact: text("consignee_contact").notNull().default(""),
    // The contact of the shipper's / consignee's customer the Contact names, when it is one (a
    // typed name of somebody not in the Customer Database has none). No FK: customers database.
    shipperContactId: uuid("shipper_contact_id"),
    consigneeContactId: uuid("consignee_contact_id"),
    // The Agent's Contact as a contact of the Agent in the Customer Database; null for a typed name.
    agentPicContactId: uuid("agent_pic_contact_id"),
    shipperOpeningFrom: text("shipper_opening_from").notNull().default(""),
    shipperOpeningTo: text("shipper_opening_to").notNull().default(""),
    consigneeOpeningFrom: text("consignee_opening_from").notNull().default(""),
    consigneeOpeningTo: text("consignee_opening_to").notNull().default(""),
    // Who to call at delivery and the time window / unloading notes, beside the Delivery Address; an
    // approved Import Instructions form fills them while empty, and a Trucking order from the job starts
    // from them (User Council E5).
    deliveryPhone: text("delivery_phone").notNull().default(""),
    deliveryNotes: text("delivery_notes").notNull().default(""),

    // — Status / mode —
    freeComments: text("free_comments").notNull().default(""),
    freightPayableAt: text("freight_payable_at").notNull().default(""),
    hub: text("hub").notNull().default(""),
    cfs: text("cfs").notNull().default(""),
    freightMode: text("freight_mode").notNull().default(""),

    // — Agent —
    agentPic: text("agent_pic").notNull().default(""),
    serviceType: text("service_type").notNull().default(""),

    // — Insurance —
    insurance: text("insurance").notNull().default(""),

    // — Dates (ISO YYYY-MM-DD) —
    cargoReadinessDate: date("cargo_readiness_date", { mode: "string" }),
    pickupDate: date("pickup_date", { mode: "string" }),
    pickupTime: text("pickup_time").notNull().default(""),
    closingDate: date("closing_date", { mode: "string" }),
    vgmClosing: date("vgm_closing", { mode: "string" }),
    siClosing: date("si_closing", { mode: "string" }),
    // The exact time of a closing / deadline when known, "HH:MM"; "" = the date only.
    closingTime: text("closing_time").notNull().default(""),
    vgmClosingTime: text("vgm_closing_time").notNull().default(""),
    siClosingTime: text("si_closing_time").notNull().default(""),
    // AMS / ISF filing deadlines as the carrier gives them; without one, Needs Attention
    // counts 4 working days before departure.
    amsDeadline: date("ams_deadline", { mode: "string" }),
    amsDeadlineTime: text("ams_deadline_time").notNull().default(""),
    isfDeadline: date("isf_deadline", { mode: "string" }),
    isfDeadlineTime: text("isf_deadline_time").notNull().default(""),
    etaWarehouse: date("eta_warehouse", { mode: "string" }),
    // Set by the warehouse Gate Log: gate-in sets the received date, the cargo leaving the
    // warehouse sets the released date; null until then.
    warehouseReceivedDate: date("warehouse_received_date", { mode: "string" }),
    warehouseReleasedDate: date("warehouse_released_date", { mode: "string" }),
    // The warehouse position reference (WCZ…), written by the Gate Log at gate-in.
    warehouseReference: text("warehouse_reference").notNull().default(""),
    // The Colli, kg and m³ of the shipment's own House B/L as Document Reading read them (JSON, lib/houseBlFigures); '' until read.
    houseBlFigures: text("house_bl_figures").notNull().default(""),
    // Licence plate of the truck carrying the shipment.
    plateNumber: text("plate_number").notNull().default(""),
    plannedDeliveryDate: date("planned_delivery_date", { mode: "string" }),
    plannedDeliveryTime: text("planned_delivery_time").notNull().default(""),
    // When the goods were delivered (road): written by Trucking when the delivery is stamped; null until then.
    actualDeliveryDate: date("actual_delivery_date", { mode: "string" }),

    // — Commercial —
    commercialInvoice: text("commercial_invoice").notNull().default(""),
    creditCheck: text("credit_check").notNull().default(""),
    approvedBy: text("approved_by").notNull().default(""),
    bookingConfirmation: text("booking_confirmation").notNull().default(""),
    customsProcedure: text("customs_procedure").notNull().default(""),
    // The office of a T1 procedure, its code and name as one text; "" under any other procedure.
    customsOffice: text("customs_office").notNull().default(""),
    /** How soon customs has to clear the shipment: Standard | Urgent. */
    customsPriority: text("customs_priority").$type<CustomsPriority>().notNull().default("Standard"),
    /** When an Urgent shipment has to be cleared, local wall time "YYYY-MM-DD HH:mm"; "" for Standard. */
    customsDeadline: text("customs_deadline").notNull().default(""),
    /** Movement Reference Number issued by customs. */
    mrn: text("mrn").notNull().default(""),
    /**
     * Customs "received" flags. Empty = follow the shipment's documents
     * automatically; "yes"/"no" = set manually by a customs officer.
     */
    csRecvInvoice: text("cs_recv_invoice").$type<CustomsReceivedOverride>().notNull().default(""),
    csRecvPacking: text("cs_recv_packing").$type<CustomsReceivedOverride>().notNull().default(""),
    equipmentDelivery: text("equipment_delivery").notNull().default(""),
    releaseReference: text("release_reference").notNull().default(""),
    releaseDepot: text("release_depot").notNull().default(""),
    redeliveryReference: text("redelivery_reference").notNull().default(""),
    redeliveryDepot: text("redelivery_depot").notNull().default(""),
    equipmentDeliveryDate: date("equipment_delivery_date", { mode: "string" }),
    equipmentDeliveryTime: text("equipment_delivery_time").notNull().default(""), // "HH:MM"; "" = the date only
    supplierPic: text("supplier_pic").notNull().default(""),

    // — Compliance —
    vgm: text("vgm").notNull().default(""),
    shippingInstructions: text("shipping_instructions").notNull().default(""),
    ams: text("ams").notNull().default(""),
    isf: text("isf").notNull().default(""),
    bolDraft: text("bol_draft").notNull().default(""),

    // — Switch BoL —
    switchBol: text("switch_bol").notNull().default(""),
    switchBolApprovedBy: text("switch_bol_approved_by").notNull().default(""),
    switchBolNumber: text("switch_bol_number").notNull().default(""),

    // — Containers (4 sets) —
    containerCount1: text("container_count_1").notNull().default(""),
    containerLength1: text("container_length_1").notNull().default(""),
    containerType1: text("container_type_1").notNull().default(""),
    containerCount2: text("container_count_2").notNull().default(""),
    containerLength2: text("container_length_2").notNull().default(""),
    containerType2: text("container_type_2").notNull().default(""),
    containerCount3: text("container_count_3").notNull().default(""),
    containerLength3: text("container_length_3").notNull().default(""),
    containerType3: text("container_type_3").notNull().default(""),
    containerCount4: text("container_count_4").notNull().default(""),
    containerLength4: text("container_length_4").notNull().default(""),
    containerType4: text("container_type_4").notNull().default(""),

    // — Quote —
    salesNumber: text("sales_number").notNull().default(""),
    // Set only by the server when the shipment is created from the quote in salesNumber: the one
    // fact that lets a later retry mark that quote Won (shipmentQuoteLink, markWon).
    createdFromQuote: boolean("created_from_quote").notNull().default(false),
    // Booked Dimensions (owner's answer 22 Nov): the package lines of the quote it was made from, set
    // only by the server and never edited (lib/bookedDimensions), so Cargo Details holds the shipment's
    // Dimensions against what was booked. [] for none; null until a shipment made from a quote before
    // there were Booked Dimensions has them filled from its quote (on its first read, shipment.service).
    bookedDimensions: jsonb("booked_dimensions").$type<CargoDimensionLine[]>().default(sql`'[]'::jsonb`),
    // Made from a Sea LCL quote that named its sailing and not put on it: why, for Co-Loading's waiting list (Council
    // Outlay 19, S6). Set once, only by the server (coLoadingQuoted.service); "" for none.
    quotedSailingNote: text("quoted_sailing_note").notNull().default(""),
    // Set only by the server, under the shipment's write turn, when Invoicing takes the Internal
    // Reference for an invoice number: from then on its letters no longer follow the Freight Mode
    // and Load Type (lib/jobNumber). Never cleared - a credited invoice keeps its number.
    jobNumberFinal: boolean("job_number_final").notNull().default(false),
    // Money as exact numeric rather than text. Drizzle's default string mode keeps the
    // API type a string (matching the rest of the money handling) while letting Postgres
    // SUM/compare these properly.
    selling: numeric("selling", { precision: 14, scale: 2 }).notNull().default("0"),
    buying: numeric("buying", { precision: 14, scale: 2 }).notNull().default("0"),
    quoteValidity: text("quote_validity").notNull().default(""),
    validityStatus: text("validity_status").notNull().default(""),
    salesPerson: text("sales_person").notNull().default(""),

    // — Claim —
    // Yes | No — derived from the shipment's claims (see syncShipmentFlag), not edited by hand.
    // The claims themselves live in shipment_claim.
    claim: text("claim").notNull().default("No"),

    // — Other —
    createdBy: text("created_by").notNull().default(""),
  },
  (table) => [
    ...defaultTableIndexes("shipment", table),
    tenantIndex("shipment", table),
    // Job numbers are a per-company sequence, unique within a company among live rows.
    uniqueIndex("shipment_company_job_number_unique")
      .on(table.companyId, table.jobNumber)
      .where(sql`deleted_at IS NULL`),
    index("shipment_customer_id_idx").on(table.customerId),
    // The Customer Database's change events find the copies of a customer or contact by its id.
    index("shipment_shipper_id_idx").on(table.companyId, table.shipperId),
    index("shipment_consignee_id_idx").on(table.companyId, table.consigneeId),
    index("shipment_agent_id_idx").on(table.companyId, table.agentId),
    index("shipment_principal_party_id_idx").on(table.companyId, table.principalPartyId),
    index("shipment_customer_pic_contact_id_idx").on(table.companyId, table.customerPicContactId),
    index("shipment_shipper_contact_id_idx").on(table.companyId, table.shipperContactId),
    index("shipment_consignee_contact_id_idx").on(table.companyId, table.consigneeContactId),
    index("shipment_agent_pic_contact_id_idx").on(table.companyId, table.agentPicContactId),
    index("shipment_status_idx").on(table.status),
    index("shipment_master_job_id_idx").on(table.masterJobId),
    check("shipment_customs_priority_check", sql`${table.customsPriority} IN ('Standard', 'Urgent')`),
    check("shipment_cs_recv_invoice_check", sql`${table.csRecvInvoice} IN ('', 'yes', 'no')`),
    check("shipment_cs_recv_packing_check", sql`${table.csRecvPacking} IN ('', 'yes', 'no')`),
  ],
);

export type ShipmentRecord = typeof shipmentTable.$inferSelect;
export type NewShipmentRecord = typeof shipmentTable.$inferInsert;
