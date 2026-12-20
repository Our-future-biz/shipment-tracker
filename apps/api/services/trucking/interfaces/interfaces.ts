// Plain interfaces for controllers and the web client. Never import Drizzle table types here —
// Encore's parser cannot resolve the $inferSelect generic chain.

import type { ReturnRecord, TripCharges } from "../lib/tripCharges";
export type { ChargeMoney, ReturnRecord, TripChargeKind, TripCharges } from "../lib/tripCharges";
import type { AvizaceRecord, ConsignmentException, NoShowChoice, WarehouseExceptionItem } from "./avizace.interfaces";

export type ServiceLevelCode = "D1" | "D2" | "D3" | "D4" | "EXP_SAMEDAY" | "EXP_1000" | "EXP_1200" | "EXP_FIXED";

export interface ServiceLevelSetting {
  code: ServiceLevelCode;
  /** "+1 day", "Express by 10:00"… */
  label: string;
  /** D1..D4 = 1..4; EXP_SAMEDAY = 0; EXP_1000/EXP_1200 = 1; EXP_FIXED = 0 (date agreed per order) */
  workingDays: number;
  /** "HH:MM" Europe/Prague, order cut-off for that level */
  cutoff: string;
  active: boolean;
}

export interface VehicleTypeSetting {
  /** Stable key, a-z0-9_ (e.g. "tautliner_136") */
  code: string;
  /** "Tautliner 13.6 m" */
  label: string;
  /** > 0, at most 15.4 (mega trailers / road trains) */
  capacityLdm: number;
  /** > 0 */
  capacityKg: number;
  /** Whole number >= 0 */
  palletPlaces: number;
  tailLift: boolean;
  active: boolean;
}

export interface ChargeableFactors {
  /** Default 1750 */
  kgPerLdm: number;
  /** Default 250 */
  kgPerCbm: number;
  /** Default 400 */
  kgPerPalletPlace: number;
}

export interface MarginFloor {
  /** 0..100, default 8 */
  percent: number;
  /** >= 0, default 300 */
  minAmountCzk: number;
}

export interface TransportOrderTexts {
  /** May contain {orderRef}, {haulier}, {date} */
  emailSubject: string;
  emailBody: string;
}

/** Our warehouse (the hub every line haul starts or ends at). All empty = not set yet. */
export interface HubAddress {
  name: string;
  street: string;
  /** 5 digits ("11000") */
  postcode: string;
  city: string;
  country: "CZ";
}

/** Waiting at a stop free of charge before the WAITING_TIME surcharge counts (Phase 6). */
export interface WaitingFreeTime {
  /** Whole minutes, 0..1440; default 30 */
  ltlMinutes: number;
  /** Whole minutes, 0..1440; default 120 */
  ftlMinutes: number;
}

export interface TruckingSettings {
  /** Always all 8 codes, in the order of ServiceLevelCode */
  serviceLevels: ServiceLevelSetting[];
  vehicleTypes: VehicleTypeSetting[];
  factors: ChargeableFactors;
  marginFloor: MarginFloor;
  transportOrder: TransportOrderTexts;
  hub: HubAddress;
  waitingFreeTime: WaitingFreeTime;
  /** The company's named ADR safety adviser (Owl Council 3, C3): no ADR order goes out without one */
  adrSafetyAdviser: AdrSafetyAdviser;
  /** Our own carrier conditions (Owl Council 3, D27): accepted at Confirm once a text is set */
  carrierConditions: CarrierConditions;
  /** How long personal data is kept and the retention job's last run (Owl Council 3, D29). Read only, never saved. */
  retention: RetentionState;
  version: number;
  updatedAt: string | null;
  /** Display name */
  updatedBy: string | null;
  /**
   * The server can e-mail (it has a Resend key): Record as sent then e-mails the order to the
   * addresses in To; without it every send is recorded only. Read only, never saved.
   */
  emailConfigured: boolean;
}

export type CostSplitBasis = "chargeable_weight" | "ldm" | "pallet_places";
export type LaneServiceKind = "ANY" | "LTL" | "FTL" | "LINEHAUL";

export interface PreferredLane {
  id: string;
  /** 5-digit CZ PSČ, normalised; from <= to */
  originPostcodeFrom: string;
  originPostcodeTo: string;
  destPostcodeFrom: string;
  destPostcodeTo: string;
  serviceKind: LaneServiceKind;
  note: string;
}

export type HaulierIssueCode =
  | "blocked"
  | "missing_insurance"
  | "insurance_expired"
  | "insurance_expiring"
  | "missing_licence"
  | "licence_expired"
  | "licence_expiring"
  | "vat_unreliable"
  | "vat_check_due"
  /** A warning: no account published in the VAT register, so every invoice from the haulier is blocked */
  | "no_bank_account"
  /** Never approved by a manager with its certificates (Owl Council 3, D17): kept off trips */
  | "not_approved"
  /** Insurance, licence, ADR or lanes changed since the approval: a change for the worse counts at once, one for the better once a manager approves it */
  | "pending_approval"
  /** Approved before certificates were kept: one is missing */
  | "missing_certificate"
  /** Sanctions screening (Owl Council 3, C7): a match or a possible match blocks; not screened, due again or unread warns */
  | "screening_match"
  | "screening_possible_match"
  | "not_screened"
  | "screening_due"
  | "screening_unread";

/** The haulier's VAT id (DIČ) and country as the Customer Database had them when a manager approved the haulier (Test Council S7-03). */
export interface VettedVatIdentity {
  dic: string;
  country: string;
}

/** The fields a manager approves with the certificates (Owl Council 3, D17, H5), as approved. */
export interface VettedFields {
  /**
   * The VAT id and country the haulier was approved with (Test Council S7-03): the VAT register's rules for a Czech VAT
   * payer keep applying to its invoices when these are changed in the Customer Database, until a manager approves the
   * haulier again. Absent on a haulier approved before they were kept.
   */
  vatIdentity?: VettedVatIdentity;
  insurer: string;
  insurancePolicyNo: string;
  insuranceLimit: number | null;
  insuranceCurrency: HaulierCurrency;
  insuranceValidTo: string | null;
  licenceNo: string;
  licenceValidTo: string | null;
  licenceUnlimited: boolean;
  adrCapable: boolean;
  preferredLanes: { originPostcodeFrom: string; originPostcodeTo: string; destPostcodeFrom: string; destPostcodeTo: string; serviceKind: LaneServiceKind; note: string }[];
}

export type HaulierCertificateKind = "INSURANCE" | "LICENCE" | "ADR";

/** A certificate on file, as stored (the file in the trucking-documents bucket). */
export interface HaulierCertificate {
  id: string;
  kind: HaulierCertificateKind;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  /** ISO */
  uploadedAt: string;
  uploadedBy: string;
  uploadedByUserId: string | null;
}

/** A certificate as the haulier page shows it (no storage key). */
export type HaulierCertificateItem = Omit<HaulierCertificate, "storageKey" | "uploadedByUserId">;

export interface HaulierIssue {
  code: HaulierIssueCode;
  /** block = cannot be put on a trip */
  severity: "block" | "warn";
  /** Plain English, e.g. "Carrier liability insurance expired on 30 Sep 2026" */
  message: string;
}

export type HaulierStatus = "ok" | "warning" | "blocked";

/** The currencies a haulier is insured and paid in (the profile's CHECK holds the same two). */
export type HaulierCurrency = "CZK" | "EUR";

export interface HaulierProfile {
  customerId: string;
  insurer: string;
  insurancePolicyNo: string;
  /** Carrier liability limit */
  insuranceLimit: number | null;
  insuranceCurrency: HaulierCurrency;
  /** YYYY-MM-DD */
  insuranceValidTo: string | null;
  /** Road transport licence (koncese) */
  licenceNo: string;
  /** YYYY-MM-DD; ignored when licenceUnlimited */
  licenceValidTo: string | null;
  /** A CZ koncese is usually issued without an end date */
  licenceUnlimited: boolean;
  adrCapable: boolean;
  /** VehicleTypeSetting.code values */
  vehicleTypes: string[];
  /** >= 0, default 30 */
  paymentDays: number;
  currency: HaulierCurrency;
  /** Nespolehlivý plátce DPH (manual for now) */
  vatUnreliable: boolean;
  /** Account published in the VAT register (manual for now) */
  bankAccountPublished: boolean;
  /** YYYY-MM-DD of the last manual check; older than 30 days gives vat_check_due (warn) */
  vatCheckedAt: string | null;
  /** Phase 6: the accounts published in the VAT register, normalised ("19-2000145399/0800" or an IBAN); manual for now */
  bankAccounts: string[];
  /** When an account was last added to bankAccounts (ISO) and by whom (name, user id); null = never. Set by the server. */
  bankAccountsChangedAt: string | null;
  bankAccountsChangedBy: string | null;
  bankAccountsChangedByUserId: string | null;
  /** How that account was confirmed (e.g. called back a number we already had) and who confirmed it; "" = not recorded. */
  bankAccountsConfirmation: string;
  bankAccountsConfirmedBy: string;
  /** ISO: 30 days after the last bank-account change; until then an exact-match invoice waits for a manager. null = never changed */
  bankChangeHoldUntil: string | null;
  /** Default chargeable_weight */
  costSplitBasis: CostSplitBasis;
  blocked: boolean;
  blockReason: string;
  blockedAt: string | null;
  /** Display name */
  blockedBy: string | null;
  /** Only FRAUD holds its payments, and only another manager lifts it (Owl Council 4, K23); null = not blocked, or blocked before kinds (its payments are held) */
  blockKind: BlockKind | null;
  blockedByUserId: string | null;
  notes: string;
  preferredLanes: PreferredLane[];
  /** What a manager approved with the certificates (Owl Council 3, D17): these values count, not the ones above; null = never */
  vetted: VettedFields | null;
  /** When and by whom; legacy = taken as approved as it stood when the approval step came in */
  approval: { at: string; by: string; legacy: boolean } | null;
  /** The approved fields changed since (in words): they count once a manager approves them */
  pendingApproval: string[];
  certificates: HaulierCertificateItem[];
  version: number;
}

/** Why a haulier is blocked: its work, its papers, or a fraud */
export type BlockKind = "QUALITY" | "PAPERS" | "FRAUD";

export interface HaulierListItem {
  customerId: string;
  /** From the Customer Database */
  companyName: string;
  ico: string;
  city: string;
  hasProfile: boolean;
  status: HaulierStatus;
  issues: HaulierIssue[];
  insuranceValidTo: string | null;
  licenceValidTo: string | null;
  /** An approved licence with no end date: "No end date" in the list. False when there is no licence at all (e.g. a profile made only by a block). */
  licenceUnlimited: boolean;
  adrCapable: boolean;
  vehicleTypes: string[];
  preferredLaneCount: number;
  /** The supplier rating from the Customer Database, 0–5 stars, null when not rated. Staff only: HaulierDetail, which the portal reads, has none. */
  rating: number | null;
  /** Why it was rated so, from the Customer Database ("" when none). Staff only, as the rating. */
  ratingReason: string;
  /** False when the Customer Database has it "Not in use": left out where a haulier is picked, still listed (D16). */
  inUse: boolean;
  /**
   * Waiting for a manager's approval, what it needs first (a paper, the sanctions screening), as the Approvals tab says
   * it; null when nothing waits, or a manager can answer it now. The Cockpit counts these as "Not ready to approve".
   */
  approvalWaitsFor: string | null;
}

export interface HaulierDetail {
  customerId: string;
  companyName: string;
  ico: string;
  dic: string;
  city: string;
  /** ISO country of the company, as the Customer Database has it ("" when not set): with dic, whether it is a Czech VAT payer */
  country: string;
  /** "" = approved in the Customer Database; "pending" or "declined" in its Company approval: such a haulier is not listed, and cannot be approved here */
  companyApproval: string;
  /** Defaults when none is saved yet (version 0) */
  profile: HaulierProfile;
  status: HaulierStatus;
  issues: HaulierIssue[];
}

/** A preferred lane as sent in a profile save; a lane without id is a new one. */
export interface PreferredLaneInput {
  id?: string;
  originPostcodeFrom: string;
  originPostcodeTo: string;
  destPostcodeFrom: string;
  destPostcodeTo: string;
  serviceKind: LaneServiceKind;
  note: string;
}

/**
 * A haulier's payment terms and VAT / bank details as the Customer Database keeps them (Council Outlay 7,
 * step 6b): edited there only, and Trucking's copy updated on every save there. A profile save here keeps them.
 */
export interface HaulierTerms {
  paymentDays: number;
  currency: HaulierCurrency;
  vatUnreliable: boolean;
  bankAccountPublished: boolean;
  /** YYYY-MM-DD */
  vatCheckedAt: string | null;
  bankAccounts: string[];
}

/** What a profile save may change (block, version and the customer are managed by the server). */
export interface HaulierProfileInput {
  insurer: string;
  insurancePolicyNo: string;
  insuranceLimit: number | null;
  insuranceCurrency: HaulierCurrency;
  insuranceValidTo: string | null;
  licenceNo: string;
  licenceValidTo: string | null;
  licenceUnlimited: boolean;
  adrCapable: boolean;
  vehicleTypes: string[];
  /**
   * paymentDays, currency, vatUnreliable, bankAccountPublished, vatCheckedAt and bankAccounts are the Customer
   * Database's (step 6b): a profile save here keeps them as stored, whatever it sends.
   */
  paymentDays: number;
  currency: HaulierCurrency;
  vatUnreliable: boolean;
  bankAccountPublished: boolean;
  vatCheckedAt: string | null;
  /** The published accounts (the whole list) */
  bankAccounts?: string[];
  costSplitBasis: CostSplitBasis;
  notes: string;
  preferredLanes: PreferredLaneInput[];
}

/** The settings parts a save sends (all of them). */
export interface TruckingSettingsInput {
  serviceLevels: ServiceLevelSetting[];
  vehicleTypes: VehicleTypeSetting[];
  factors: ChargeableFactors;
  marginFloor: MarginFloor;
  transportOrder: TransportOrderTexts;
  hub: HubAddress;
  waitingFreeTime: WaitingFreeTime;
  adrSafetyAdviser: AdrSafetyAdviser;
  carrierConditions: CarrierConditions;
}

/**
 * Our own one-page carrier conditions (Owl Council 3, C5 · H8, D27), checked by a lawyer: printed on
 * the order by reference and accepted by the haulier at Confirm, the version kept. text "" = none yet
 * (the order then refers to the SSL terms as before). Each change of the text is a new version.
 */
export interface CarrierConditions {
  text: string;
  /** 0 = none set yet */
  version: number;
  savedAt: string | null;
  savedBy: string;
}

/** What the retention job removed in one run for a company (Owl Council 3, D29). */
export interface RetentionRun {
  /** ISO */
  at: string;
  /** "the daily job" or the manager who ran it */
  by: string;
  /** Bookings whose stop contacts were removed */
  consignments: number;
  /** Trips whose driver's name and phone were removed */
  trips: number;
  /** History entries the personal data was taken out of */
  events: number;
  /** Portal logins whose IP address and browser were removed */
  sessions: number;
  /** Updates sent to the jobs long ago, removed; left out by a run before they were (Owl Council 4, K34) */
  updates?: number;
}

export interface RetentionState {
  /** The periods in words */
  lines: string[];
  lastRun: RetentionRun | null;
}

/** The ADR safety adviser (ADR 1.8.3) the company names; all empty = not named yet. */
export interface AdrSafetyAdviser {
  name: string;
  phone: string;
  email: string;
}

export interface TruckingHaulierResponse {
  haulier: HaulierDetail;
}

/** What "Check the VAT register now" did (Test Council S7-09): whether anything was written, and in words. */
export interface HaulierVatCheckOutcome {
  /** True when the register was read and the result written: the check date moved */
  checked: boolean;
  message: string;
}

export interface TruckingHaulierVatCheckResponse {
  haulier: HaulierDetail;
  check: HaulierVatCheckOutcome;
}

// ---------------------------------------------------------------------------------------------
// Phase 2a: tariffs and the rate engine.

/** BUY = a haulier's prices to us; SELL = our prices to a customer (no owner = the Standard list); INTERNAL = what Trucking charges Operations. */
export type TariffSide = "BUY" | "SELL" | "INTERNAL";
export type TariffScope = "LTL" | "FTL" | "LINEHAUL";
/** DISCOUNT = a customer's % off (negative = uplift) the Standard sell list. */
export type TariffMode = "MATRIX" | "DISCOUNT";
export type ZoneBy = "DESTINATION" | "ORIGIN";
/** TRIP = one price per trip/lane (line haul, FTL) */
export type BandBasis = "KG" | "PALLET" | "LDM" | "TRIP";
/** PER_UNIT = per kg / pallet / LDM of the basis */
export type PriceType = "FLAT" | "PER_UNIT" | "PER_100KG";
export type TariffVersionStatus = "DRAFT" | "SCHEDULED" | "ACTIVE" | "EXPIRED" | "SUPERSEDED";
export type SurchargeCode =
  | "FUEL"
  | "TOLL"
  | "ADR"
  | "TAIL_LIFT"
  | "AVIZACE"
  | "TIME_WINDOW"
  | "B2C"
  | "WAITING_TIME"
  | "REDELIVERY"
  | "INSURANCE"
  | "REMOTE_AREA"
  | "NON_STACKABLE";
export type SurchargeCalc = "PCT" | "FLAT" | "PER_KG" | "PER_PALLET" | "PER_HOUR" | "PCT_OF_VALUE" | "FUEL_INDEX";

/** A zone: a CZ postcode range, 5 digits, from <= to. Ranges may nest; the narrowest one wins. */
export interface TariffZone {
  code: string;
  label: string;
  postcodeFrom: string;
  postcodeTo: string;
  remote: boolean;
}

export interface TariffBand {
  /** Client-chosen, unique within the version ("b1", "b2"…) */
  id: string;
  basis: BandBasis;
  fromExcl: number;
  /** null = open top band */
  toIncl: number | null;
}

export interface TariffRate {
  serviceLevel: ServiceLevelCode;
  zoneCode: string;
  bandId: string;
  amount: number;
  priceType: PriceType;
}

export interface TariffMinCharge {
  serviceLevel: ServiceLevelCode;
  zoneCode: string;
  amount: number;
}

export interface TariffSurcharge {
  code: SurchargeCode;
  calc: SurchargeCalc;
  /** PCT: 12.5 = 12.5 %; FUEL_INDEX: ignored (the month's % comes from the fuel index) */
  value: number;
  /** Minimum amount of this surcharge */
  min: number | null;
  /** PCT / FUEL_INDEX base: false = freight only, true = freight + the other surcharges */
  onBasePlusSurcharges: boolean;
}

export interface TariffFactors {
  kgPerLdm: number;
  kgPerCbm: number;
  kgPerPalletPlace: number;
}

export interface TariffRounding {
  /** Chargeable weight is rounded up to this step, e.g. 1 */
  weightStepKg: number;
  /** Each price line is rounded to this step, e.g. 0.01 or 1 (whole CZK) */
  moneyStep: number;
}

export interface TariffVersionInput {
  /** YYYY-MM-DD */
  validFrom: string;
  validTo: string | null;
  factors: TariffFactors;
  rounding: TariffRounding;
  zones: TariffZone[];
  bands: TariffBand[];
  rates: TariffRate[];
  minCharges: TariffMinCharge[];
  surcharges: TariffSurcharge[];
  notes: string;
}

export interface ValidationFinding {
  severity: "error" | "warning";
  message: string;
  /** "Sheet D1, zone 3, band 1 001–1 500 kg" style text */
  where: string;
}

export interface TariffVersionSummary {
  id: string;
  versionNo: number;
  status: TariffVersionStatus;
  validFrom: string;
  validTo: string | null;
  createdAt: string;
  /** Display name */
  createdBy: string | null;
  /** Who uploaded it: another manager rejects their buy prices with a reason (Council Outlay 16, D26) */
  createdByUserId: string | null;
  activatedAt: string | null;
  /** Display name */
  activatedBy: string | null;
  serviceLevels: ServiceLevelCode[];
  zoneCount: number;
  warningCount: number;
  errorCount: number;
  /** The uploaded file the version was imported from; null when it was entered without one */
  sourceFileName: string | null;
}

export interface TariffListItem {
  id: string;
  side: TariffSide;
  scope: TariffScope;
  mode: TariffMode;
  name: string;
  /** null owner on SELL = "Standard" */
  ownerCustomerId: string | null;
  ownerName: string | null;
  currency: "CZK" | "EUR";
  zoneBy: ZoneBy;
  /** DISCOUNT mode only */
  discountPercent: number | null;
  activeVersion: TariffVersionSummary | null;
  /** Earliest SCHEDULED */
  nextVersion: TariffVersionSummary | null;
  draftCount: number;
}

export interface TariffDetail extends TariffListItem {
  /** Newest first */
  versions: TariffVersionSummary[];
  /** False when a buy tariff's haulier is "Not in use" in the Customer Database (shown beside its name); true otherwise */
  ownerInUse: boolean;
}

export interface TariffVersionDetail extends TariffVersionSummary {
  tariffId: string;
  input: TariffVersionInput;
  findings: ValidationFinding[];
}

export interface FuelIndexMonth {
  /** "YYYY-MM" */
  month: string;
  percent: number;
}

export interface RateExtras {
  adr: boolean;
  tailLift: boolean;
  avizace: boolean;
  timeWindow: boolean;
  b2c: boolean;
  nonStackable: boolean;
  waitingHours: number;
  declaredValueCzk: number | null;
}

export interface RateRequest {
  /** CZ, normalised server-side */
  fromPostcode: string;
  toPostcode: string;
  /** YYYY-MM-DD */
  pickupDate: string;
  /** "HH:MM" (Prague); null = before cut-off */
  pickupTime: string | null;
  scope: TariffScope;
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  cbm: number;
  extras: RateExtras;
  /** SELL: the customer's tariff, else Standard */
  customerId: string | null;
  /** null = all active levels */
  serviceLevels: ServiceLevelCode[] | null;
  includeBuy: boolean;
  includeInternal: boolean;
}

/** The rating's request: POST /trucking/rate, and the internal rating Sales calls through ~encore/clients. */
export interface TruckingRateRequest extends RateRequest {
  /**
   * true = only the service levels offered (switched on in Settings): the rate calculator and Sales'
   * road pricing. Unset = every named level, even one switched off since: Plan trip prices a consignment
   * booked on it, and the nightly quote tariff check re-rates a quote priced on it (its buy price still
   * followed, its road lines kept).
   */
  offeredOnly?: boolean;
}

export interface PriceLine {
  code: string;
  label: string;
  qty: number;
  unit: string;
  unitPrice: number;
  amount: number;
}

export interface PricedSide {
  tariffId: string;
  tariffName: string;
  tariffVersionId: string;
  versionNo: number;
  ownerCustomerId: string | null;
  ownerName: string | null;
  currency: "CZK" | "EUR";
  zoneCode: string;
  zoneLabel: string;
  bandLabel: string;
  /** explanation e.g. "1 250 kg (3 pallets × 400 kg beats 900 kg actual)" */
  chargeable: { basis: BandBasis; quantity: number; explanation: string };
  lines: PriceLine[];
  total: number;
  totalCzk: number;
  /** null when the currency is CZK */
  fx: { rate: number; date: string } | null;
  /** BUY only */
  preferred: boolean;
  /** What was priced on a fallback someone should look at (a missing or an earlier month's fuel index); absent when none */
  findings?: string[];
}

export interface Unpriced {
  /** e.g. "No zone for postcode 790 01 in Standard sell list" */
  reason: string;
}

export interface RateLevelResult {
  serviceLevel: ServiceLevelCode;
  label: string;
  promisedDate: string | null;
  promisedTime: string | null;
  promiseNote: string;
  sell: PricedSide | Unpriced;
  /** Sorted: preferred first, then cheapest */
  buy: PricedSide[];
  /** Hauliers with a price that may not be used (blocked), with why */
  excluded: { customerId: string; name: string; issues: HaulierIssue[] }[];
  /** null when not requested */
  internal: PricedSide | Unpriced | null;
  marginCzk: number | null;
  marginPercent: number | null;
  belowFloor: boolean;
}

export interface RateResponse {
  request: RateRequest;
  ratedAt: string;
  results: RateLevelResult[];
}

// ---------------------------------------------------------------------------------------------
// Phase 2b: the Excel tariff template, the importer, the diff and the test lane.

export interface FileDownload {
  fileName: string;
  fileBase64: string;
  contentType: string;
}

export interface ImportSheetReport {
  sheet: string;
  read: "used" | "ignored" | "missing";
  rows: number;
  note: string;
}

export interface TariffImportResult {
  /** The new DRAFT; its findings include the problems met reading the file ("Sheet D2, row 7, column F") */
  version: TariffVersionDetail;
  sheets: ImportSheetReport[];
}

export interface DiffCell {
  serviceLevel: ServiceLevelCode;
  zoneCode: string;
  /** "1 001–1 500 kg", "Minimum charge" */
  bandLabel: string;
  /** null = absent */
  before: number | null;
  after: number | null;
  /** null when before or after is absent (or before is 0) */
  changePercent: number | null;
}

export interface TariffVersionDiff {
  /** null = nothing to compare with */
  against: TariffVersionSummary | null;
  changedCells: number;
  addedCells: number;
  removedCells: number;
  unchangedCells: number;
  averageChangePercent: number | null;
  maxIncreasePercent: number | null;
  maxDecreasePercent: number | null;
  zonesAdded: string[];
  zonesRemoved: string[];
  levelsAdded: ServiceLevelCode[];
  levelsRemoved: ServiceLevelCode[];
  /** Plain English, e.g. "Fuel surcharge: 12 % → fuel index" */
  surchargeChanges: string[];
  /** Changed, added and removed only; largest change first; at most 500 */
  cells: DiffCell[];
  /** null until Phase 3 */
  affectedOpenQuotes: number | null;
  /** null until Phase 4 */
  affectedOpenConsignments: number | null;
}

export interface TestLaneRequest {
  fromPostcode: string;
  toPostcode: string;
  /** YYYY-MM-DD */
  pickupDate: string;
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  cbm: number;
  extras: RateExtras;
}

export interface TestLaneLevel {
  serviceLevel: ServiceLevelCode;
  label: string;
  result: PricedSide | Unpriced;
}

// ---------------------------------------------------------------------------------------------
// Phase 4: consignments, FTL trips, transport orders, the haulier link and POD.

export type ConsignmentStatus =
  | "BOOKED"
  | "PLANNED"
  | "ORDERED"
  | "CONFIRMED"
  | "PICKED_UP"
  | "AT_HUB"
  | "ON_LINEHAUL"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "POD_RECEIVED"
  | "READY_TO_BILL"
  | "CANCELLED";
/** The haulier's acceptance of our carrier conditions at Confirm (Owl Council 3, D27). */
export interface ConditionsAcceptance {
  version: number;
  at: string;
  by: string;
}

/** A manager's release of a truck whose goods are worth more than its haulier's cover (Owl Council 3, D25). */
export interface CoverRelease {
  at: string;
  by: string;
  byUserId: string | null;
  reason: string;
  /** The goods value (CZK) it was given for: more goods since need a new release */
  goodsCzk: number;
  limitCzk: number;
}

/** A truck's goods against its haulier's approved cargo cover, in CZK at the ČNB rate (D25). */
export interface TripCover {
  /** The goods value of its loads given (0 when none was given); null when it cannot be worked out (no rate) */
  goodsCzk: number | null;
  /** The haulier's approved insurance limit; null when none */
  limitCzk: number | null;
  /** Loads on the truck without a goods value */
  missing: number;
  over: boolean;
  /** No ČNB rate to compare EUR amounts */
  unknown: boolean;
  /** A manager's release that covers these goods */
  released: CoverRelease | null;
  /** The haulier's approved insurance ends on this day, before the planned pick-up: the cover counts as none (Test Council S10-05) */
  insuranceEnds?: string;
}

/**
 * A copy of a transport order as it was sent (Owl Council 3, T8): the PDF without the pick-up PIN
 * and the haulier's link, kept with its SHA-256 fingerprint at each send.
 */
export interface OrderCopy {
  id: string;
  at: string;
  by: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  /** The fingerprint of the PDF the haulier was sent, with its PIN and link (Test Council S9-12); null for an order sent before it was kept */
  sentSha256: string | null;
  /** False when the documents store was down at the send: the order went out, its copy could not be kept (Test Council S9-13) */
  kept: boolean;
}

/** Who asked for a move of the promised day (Test Council S9-Q1): the customer, us, the haulier, or a booking mistake put right. */
export type PromiseCause = "CUSTOMER" | "US" | "HAULIER" | "CORRECTION";

/** A move of a consignment's promise after the first (Owl Council 3, D11): shown with its reason, the customer told. */
export interface PromiseChange {
  at: string;
  by: string;
  from: string | null;
  fromTime: string | null;
  to: string | null;
  toTime: string | null;
  reason: string;
  /** When someone recorded that the customer was told; null = not yet */
  toldAt: string | null;
  toldBy: string | null;
  /** Who asked for the move (Test Council S9-Q1); left out by a move before causes were kept, and by the system's own */
  cause?: PromiseCause | null;
  /** True when the move made a new first promise: the customer's, or a booking mistake corrected the same day */
  resetsFirst?: boolean;
}

/** Something the customer is to be told: a late or failed delivery, damage, a shortage, a refusal (Owl Council 4, K17). */
export interface CustomerToTell {
  key: string;
  /** "Late, promised Mon 16.11." / "Failed delivery: Nobody there" */
  text: string;
}

/** That the customer was told of it, recorded by one of us. */
export interface CustomerTold extends CustomerToTell {
  at: string;
  by: string;
}

export type TripStatus = "DRAFT" | "ORDERED" | "CONFIRMED" | "IN_TRANSIT" | "DONE" | "CANCELLED";

/**
 * Why a trip was cancelled or its haulier swapped before the pick-up (Owl Council 3, M2 · R6, D7):
 * HAULIER = the haulier let us down (no truck, turned it down, late) and counts on its scorecard;
 * CUSTOMER = the customer changed or called it off; OURS = our change (a better haulier or price, a
 * mistake); OTHER = none of these. Null on trips cancelled before the cause was asked and on trips
 * cancelled with their consignment.
 */
export type TripCancelCause = "HAULIER" | "CUSTOMER" | "OURS" | "OTHER";
export type StampKind = "confirmed" | "pickedUp" | "delivered" | "podReceived";

export interface StopInput {
  /** A Customer Database site, or null for an address typed in */
  siteId: string | null;
  name: string;
  street: string;
  /** CZ PSČ normalised to 5 digits ("11000"); other countries as typed */
  postcode: string;
  city: string;
  /** ISO 3166 alpha-2 */
  country: string;
  /** ISO datetime (Prague), optional */
  windowFrom: string | null;
  windowTo: string | null;
  contactName: string;
  contactPhone: string;
  avizaceRequired: boolean;
  reference: string;
  notes: string;
}

export interface Stop extends StopInput {
  id: string;
  kind: "PICKUP" | "DELIVERY";
  actualArrival: string | null;
  actualDeparture: string | null;
}

export interface LoadInput {
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  cbm: number;
  adr: boolean;
  /** 4 digits when adr */
  adrUn: string;
  adrClass: string;
  adrPackingGroup: "" | "I" | "II" | "III";
  /**
   * What the ADR transport document says (ADR 5.4.1, Owl Council 3, C3): the proper shipping name,
   * the tunnel restriction code ("D/E", "-" for none) and the quantity ("4 drums, 800 l"). Required
   * for ADR goods; "" otherwise (and on loads booked before they were asked).
   */
  adrShippingName?: string;
  adrTunnelCode?: string;
  adrQuantity?: string;
  /**
   * What the goods are worth (Owl Council 3, C4 · M5 · H9, D25): compared with the haulier's cargo
   * cover; null when not given (the cover cannot be checked: goodsValueNotGiven says the customer gave none).
   */
  goodsValue?: number | null;
  goodsValueCurrency?: "CZK" | "EUR";
  /** Ticked "the customer gave none" (Owl Council 4, K1): without it or a value no transport order goes out */
  goodsValueNotGiven?: boolean;
  nonStackable: boolean;
  tailLift: boolean;
  b2c: boolean;
  description: string;
}

/** What was priced; never recomputed silently. */
export interface PriceSnapshot {
  source: "TARIFF" | "QUOTE" | "MANUAL";
  tariffId: string | null;
  tariffVersionId: string | null;
  versionNo: number | null;
  tariffName: string;
  serviceLevel: ServiceLevelCode | null;
  currency: "CZK" | "EUR";
  total: number;
  totalCzk: number;
  lines: PriceLine[];
  ratedAt: string;
  overrideReason: string | null;
  /** The engine's findings when it was priced (PricedSide.findings); absent when none */
  findings?: string[];
  /**
   * An internal consignment's price from the Internal tariff, worked out at booking (Owl Council 3, D20): its margin
   * and floor are on it; never the customer's price. Absent on every other price.
   */
  internal?: boolean;
}

/** Why a notice is on a consignment. */
export type ConsignmentNoticeCode =
  | "PRICE_CHANGE_AFTER_INVOICE"
  | "HAULIER_CREDIT"
  | "INTERNAL_NOT_PRICED"
  | "RETURNED_TO_SENDER"
  | "DELIVERED_ACROSS_MONTHS"
  // Test Council S8-Q3: a trip cancelled after the haulier confirmed it - the charges are recorded, or none
  | "CANCELLED_AFTER_CONFIRM"
  // Test Council S6-Q5: a job taken out of Billing by a voided POD
  | "OUT_OF_BILLING"
  // A job deleted in Shipments after the pick-up: the consignment is kept with no job to bill
  | "JOB_DELETED"
  // A job back with Road after an Internal tariff price (D20): the consignment needs a customer price
  | "CUSTOMER_PRICE_NEEDED";

/** Something that needs someone's look and no state shows; it stays in Needs attention until a manager clears it. */
export interface ConsignmentNotice {
  /** Unique on the consignment (what wrote it, so a retry never writes it twice) */
  key: string;
  code: ConsignmentNoticeCode;
  /** The Needs-attention text */
  text: string;
  /** ISO time it was written */
  at: string;
}

export interface ConsignmentListItem {
  id: string;
  /** "TCZ2026000001" */
  ref: string;
  shipmentId: string;
  jobNumber: string;
  customerId: string;
  customerName: string;
  /** The pick-up stop's reference: the customer's order number (the road job's customer reference); "" when none (user council E20) */
  reference: string;
  scope: ConsignmentScope;
  serviceLevel: ServiceLevelCode | null;
  status: ConsignmentStatus;
  pickupDate: string;
  pickupPostcode: string;
  pickupCity: string;
  deliveryPostcode: string;
  deliveryCity: string;
  promisedDate: string | null;
  /** The Express hour it is promised by ("10:00"), null for a level with none (Owl Council 3, R5 · S2) */
  promisedTime: string | null;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  chargeableKg: number | null;
  adr: boolean;
  tripId: string | null;
  tripRef: string | null;
  haulierName: string | null;
  sellCzk: number | null;
  /** The haulier cost the Reports use: real where an approved haulier invoice covers it, else the estimate */
  buyCzk: number | null;
  /** Every priced part of the buy is the real cost of an approved haulier invoice (false = estimate) */
  buyReal: boolean;
  /** The approved haulier invoices the real parts of the buy come from */
  buyInvoiceNumbers: string[];
  marginCzk: number | null;
  marginPercent: number | null;
  belowFloor: boolean;
  marginApproved: boolean;
  /** A manager said "Not at this price", and neither the price nor a note asks again since */
  marginRefused: boolean;
  podReceivedAt: string | null;
  /** Our team checked the POD (null = not yet; Billing and the haulier's payment wait for it) */
  podCheckedAt: string | null;
  /** Plain-English reasons, e.g. "Pick-up within 24 h and no trip" */
  needsAttention: string[];
  createdAt: string;
  /** Phase 6: the delivery must be announced to the consignee (B2C or the stop says so) */
  avizaceNeeded: boolean;
  /** An avizace is recorded */
  avizaceDone: boolean;
  /** Delivery exceptions not closed yet */
  openExceptions: number;
  /** The job belongs to another department: billed internally (no customer selling lines) */
  internal: boolean;
  /** When the goods were picked up and delivered (the stamps), for the job's Trucking tab */
  pickedUpAt: string | null;
  deliveredAt: string | null;
  /** The truck and driver of the trip shown (FTL: its trip; LTL: the leg under way); "" when not known */
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
}

export interface TruckingEventItem {
  id: string;
  kind: string;
  at: string;
  by: string;
  summary: string;
}

/** A haulier whose trip for this booking was cancelled or swapped away (Test Council S8-12): Plan trip does not offer it first again. */
export interface TakenOffHaulier {
  haulierCustomerId: string;
  /** ISO */
  at: string;
  /** "Trip LCZ… with HOPI cancelled (the haulier let us down): no truck" */
  summary: string;
}

/** An internal consignment's price: booked from the Internal tariff, and charged in the ledger (ConsignmentDetail.internalPrice). */
export interface InternalPriceView {
  /** With the delivery exceptions charged since, while the delivery itself is not charged yet */
  bookedCzk: number | null;
  /** The delivery exceptions counted in bookedCzk, which the internal ledger charged already; 0 when it counts none */
  exceptionsCzk: number;
  charged: { amount: number; notPriced: boolean } | null;
}

export interface ConsignmentDetail extends ConsignmentListItem {
  /** A cancelled FTL consignment: the trip cancelled with it (tripId is null then), for its lifecycle and History; else null */
  lastTripId: string | null;
  /** LTL: the customer brings the goods to our warehouse (no pick-up leg) */
  selfDelivered: boolean;
  /** LTL only (null for FTL) */
  lastMile: LastMile | null;
  partnerHaulierCustomerId: string | null;
  /** LTL legs in order (FTL: []) */
  legs: Leg[];
  /** The gate-in at our warehouse confirmed by the warehouse (LTL) */
  gateInAt: string | null;
  /**
   * The company's own days off (Calendar → Public holidays) from a few weeks back to two weeks ahead: the
   * working days the page counts ("waiting for the POD") skip them, as Needs attention does
   */
  daysOff: string[];
  /** false = the promised date is an estimate until the warehouse confirms the gate-in (LTL) */
  promisedFinal: boolean;
  /**
   * The first promise, kept when the promise moves: on-time is measured against it (Owl Council 3,
   * M4 · H10, D11). null until there is a final promise (an LTL one: the gate-in).
   */
  firstPromise: { date: string; time: string | null } | null;
  /** Each move of the promise after the first, with its reason and whether the customer was told */
  promiseChanges: PromiseChange[];
  /** What the customer is still to be told, and what they were told, oldest first */
  customerToTell: CustomerToTell[];
  customerTold: CustomerTold[];
  /** The agreed pick-up time "HH:MM"; null = any time that day (the promised delivery day is worked out from it) */
  pickupTime: string | null;
  /** The job's department as last read from Shipments ("" when none); another department's job is billed internally */
  department: string;
  /**
   * An internal consignment's price (Owl Council 3, D20); null for a Road consignment. `bookedCzk`: from the Internal
   * tariff at booking, the margin's sell (null for one booked before internal consignments were priced so). `charged`:
   * its charges in the internal ledger, every month together - the job's one internal line; null before any is written.
   */
  internalPrice: InternalPriceView | null;
  pickup: Stop;
  delivery: Stop;
  /** When the stop contacts were removed after the retention period (Owl Council 3, D29); null while kept */
  personalDataClearedAt: string | null;
  /** The goods went back to the sender after loading (Owl Council 3, R7 · H6); null otherwise */
  returned: ReturnRecord | null;
  load: LoadInput;
  /** The customer's price; null when not priced, and for an internal consignment (billed from the Internal tariff) */
  sell: PriceSnapshot | null;
  quoteNumber: string | null;
  stamps: Record<StampKind, { at: string; by: string } | null>;
  /** Our team's check of the POD (Owl Council 3, R9 · C2); null until a person checked it */
  podCheck: PodCheck | null;
  marginApproval: { byName: string; at: string; reason: string; marginCzk: number } | null;
  /** The last refusal of its margin; whether it still stands is `marginRefused` */
  marginRefusal: { byName: string; at: string; reason: string; marginCzk: number | null } | null;
  /** The lowest margin that needs no approval at this sell price (CZK); null without a price */
  marginFloorCzk: number | null;
  /**
   * Above how many CZK a cost the reader absorbs, or an extra they pay the haulier, waits for a second manager (an EUR
   * amount by the day's ČNB rate); null when the reader's decision is booked at once (a superadmin)
   */
  secondManagerAboveCzk: number | null;
  /**
   * Whether the public holidays at its stops abroad were read: false, a pick-up or delivery on one is not flagged in its
   * Needs attention, and the page says the check was not made (true with no stop abroad: nothing to read)
   */
  stopDaysKnown: boolean;
  version: number;
  /** Newest first */
  events: TruckingEventItem[];
  /** The hauliers taken off this booking, newest first; [] when none (Test Council S8-12) */
  takenOff: TakenOffHaulier[];
  permissions: {
    /** Any user, before the pick-up (Owl Council 3, D7) */
    canCancel: boolean;
    /** A manager who neither booked the consignment nor planned its trip: nobody approves their own margin */
    canApproveMargin: boolean;
    /** The viewer booked the consignment or planned its trip: another manager approves its margin */
    ownMargin: boolean;
    /** A manager: voids any stamp */
    canVoidStamp: boolean;
    /** Any user: voids the haulier's confirmation before the pick-up */
    canVoidConfirmation: boolean;
    /** Any user: a full truck picked up, not delivered, goes back to the sender (Owl Council 3, R7 · H6) */
    canReturn: boolean;
  };
  /** Phase 6: the avizace recorded last (null = none) */
  avizace: AvizaceRecord | null;
  /** Newest first */
  exceptions: ConsignmentException[];
  /**
   * Whom "Haulier did not come" on it can name - the haulier on order, or one taken off before - or why nobody
   * (Test Council S9-04): the New exception dialog's choice
   */
  noShowChoice: NoShowChoice;
  /** The Warehouse's OSD exceptions of the job at our hub (LTL), read-only */
  warehouseExceptions: WarehouseExceptionItem[];
  /** What needs a look until a manager clears it (also shown in needsAttention) */
  notices: ConsignmentNotice[];
}

export interface TransportOrderState {
  number: string;
  sentAt: string | null;
  sentBy: string | null;
  recordedOnly: boolean;
  confirmedAt: string | null;
  confirmedVia: "LINK" | "USER" | null;
  /**
   * The haulier confirmed the order and our own change of a detail then cleared that: the confirmation stays on the
   * order's copy while the haulier has said no since to none (lib/orderCopies confirmationKept). The order runs, as one
   * confirmed now does: a block lets it go out and print again (lib/haulierOpenWork orderRunning).
   */
  confirmationKept: boolean;
  rejectedAt: string | null;
  rejectReason: string | null;
  pinPrinted: boolean;
  podLinkExpiresAt: string | null;
}

export interface TripDetail {
  id: string;
  /** "LCZ2026000001" */
  ref: string;
  kind: TripKind;
  status: TripStatus;
  haulierCustomerId: string;
  haulierName: string;
  haulierStatus: HaulierStatus;
  haulierIssues: HaulierIssue[];
  vehicleTypeCode: string | null;
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  plannedPickupDate: string;
  /** LTL: when our warehouse expects the trip on that day, "HH:MM" (the hour entered, else the usual one); null for FTL */
  warehouseTime: string | null;
  consignmentIds: string[];
  /** Haulier tariff or agreed price (source MANUAL + reason) */
  buy: PriceSnapshot | null;
  /** From the rate engine at assignment, for audit */
  buyCandidates: PricedSide[];
  transportOrder: TransportOrderState | null;
  version: number;
  events: TruckingEventItem[];
  /** LTL trips: the legs carried, in stop order (FTL: []) */
  legs: TripLeg[];
  /** Leg ids in the order of the stops */
  stopOrder: string[];
  capacity: TripCapacity | null;
  fill: TripFill;
  warnings: string[];
  stamps: { departed: { at: string; by: string } | null; arrived: { at: string; by: string } | null };
  /** The order changed after it was sent and is to be sent again: when, and what changed (Owl Council 3, R5 · S2) */
  orderChanged: { at: string; changes: string[] } | null;
  /** A copy of each order sent, oldest first (T8) */
  orderCopies: OrderCopy[];
  /** Its goods against the haulier's cargo cover (D25); null when it could not be read */
  cover: TripCover | null;
  /** The haulier has a portal user who can log in: its orders carry no link, it confirms and uploads the POD in its portal (D27); null when it could not be read */
  haulierUsesPortal: boolean | null;
  /** Our carrier conditions the haulier accepted at Confirm (D27); null when none were set, or before */
  conditionsAccepted: ConditionsAcceptance | null;
  /** When the driver's name and phone were removed after the retention period (D29); null while kept */
  personalDataClearedAt: string | null;
  /** What we pay the haulier on top of the buy price (waiting time, a second delivery: Owl Council 3, R8); [] = none */
  extras: { label: string; amount: number; currency: string; by: string }[];
  /**
   * What the haulier is paid in all: the buy price, a return's charge and the extras (lib/tripCharges chargedPrice), and
   * that in CZK at the price's rate; null = no buy price
   */
  toPay: { total: number; currency: string; totalCzk: number } | null;
  /** What the haulier and the customer are charged for a cancelled trip or a return (Owl Council 3, R7 · H6); null = none */
  charges: TripCharges | null;
  /** A manager may record charges now: a cancelled FTL trip, or one whose goods went back after loading */
  canCharge: boolean;
  /** Set once the trip is cancelled: who, when, why and the cause (null when not asked) */
  cancellation: { at: string; by: string; reason: string; cause: TripCancelCause | null } | null;
}

export interface TripListItem {
  id: string;
  ref: string;
  kind: TripKind;
  status: TripStatus;
  haulierCustomerId: string;
  haulierName: string;
  haulierStatus: HaulierStatus;
  haulierIssues: HaulierIssue[];
  vehicleTypeCode: string | null;
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  plannedPickupDate: string;
  /** LTL: when our warehouse expects the trip on that day, "HH:MM" (the hour entered, else the usual one); null for FTL */
  warehouseTime: string | null;
  consignmentIds: string[];
  buy: PriceSnapshot | null;
  transportOrder: TransportOrderState | null;
  version: number;
  consignmentRefs: string[];
  /** Against the vehicle type's capacity (FTL: its consignment's load) */
  fill: TripFill;
  /** LTL only, never blocking; [] for FTL */
  warnings: string[];
}

/** The Trips tab's work queues, over every trip (not only the newest listed). */
export interface TripQueueCounts {
  draft: number;
  /** Trips ordered, not confirmed by the haulier yet (a rejected order too; LTL runs too): the Trips tab's count */
  notConfirmed: number;
  /** On the road, or ordered or confirmed for pick-up today (the company's day, Prague) */
  inTransitToday: number;
}

/** What the haulier sees via the link: no prices of the customer. */
export interface PublicTransportOrder {
  orderNumber: string;
  haulierName: string;
  ourCompany: string;
  plannedPickupDate: string;
  pickup: Omit<Stop, "id" | "siteId">;
  delivery: Omit<Stop, "id" | "siteId">;
  /**
   * The stops' windows in our words and in Prague time, as the transport order prints them ("16 Oct
   * 2026, 08:00–12:00"; "" for none). An Express fixed date's delivery with no window says the day
   * agreed with the customer ("21 Oct 2026"; with its "by" time "21 Oct 2026, by 14:00").
   */
  windowText: { pickup: string; delivery: string };
  load: LoadInput;
  /** The BUY price only */
  agreedPrice: { total: number; currency: string } | null;
  status: "AWAITING_CONFIRMATION" | "CONFIRMED" | "REJECTED" | "DELIVERED";
  podUploaded: boolean;
  linkExpiresAt: string;
  /** Our carrier conditions to accept at Confirm (D27); null while none are set */
  conditions: { version: number; text: string } | null;
  /** The truck and driver as we have them (prefilled at Confirm) */
  vehicle: { tractorPlate: string; trailerPlate: string; driverName: string; driverPhone: string };
  /** The stop contacts are no longer shown: 14 days after the delivery, or cancelled (Owl Council 3, C9) */
  contactsHidden: boolean;
  /** The order was changed after it was sent: no Confirm until the new order comes (Test Council S10-01) */
  orderChanged: boolean;
  /** When the order shown was sent (ISO): sent back with a Confirm, so one from a page opened before a re-send is refused (S8-11) */
  sentAt: string | null;
}

/**
 * podMissing = delivered more than 2 working days ago without POD; openFtl = booked FTL not yet on a trip;
 * pickupPassed = the pick-up day gone and the truck not ordered yet (BOOKED / PLANNED; mock council R23),
 * not groupage the customer brings to our warehouse (it gets no pick-up truck)
 */
export type ConsignmentView =
  | "attention"
  | "pickupToday"
  | "deliveryToday"
  | "podMissing"
  | "readyToBill"
  | "avizacePending"
  | "openExceptions"
  | "openFtl"
  | "pickupPassed"
  | "pickupNext"
  | "notConfirmed"
  | "late"
  // What the tiles of Trucking → Managers open (Council Outlay 16, step 2)
  | "onRoad"
  | "atWarehouse"
  | "adrSoon"
  | "expressSoon";

export interface ConsignmentCounts {
  attention: number;
  pickupToday: number;
  deliveryToday: number;
  podMissing: number;
  readyToBill: number;
  openFtlWithoutHaulier: number;
  avizacePending: number;
  openExceptions: number;
  /** The "Pick-up date passed" tile (mock council R23) */
  pickupPassed: number;
  /** Pick-ups on the days up to the next working day - a Friday sees Monday (Owl Council 3, R3) */
  pickupNext: number;
  /** FTL consignments whose transport order is sent and not confirmed (a rejected one too) */
  notConfirmed: number;
  /** Promised day passed, not delivered */
  late: number;
}

export type ConsignmentPriceInput =
  | { source: "TARIFF" }
  | { source: "QUOTE" }
  | { source: "MANUAL"; total: number; currency: "CZK" | "EUR"; reason: string };

export type TripPriceInput = { source: "TARIFF" } | { source: "MANUAL"; total: number; currency: "CZK" | "EUR"; reason: string };

/** The consignment fields a create and an update send. */
export interface ConsignmentFields {
  /** Default FTL; cannot change after the create */
  scope?: ConsignmentScope;
  /** LTL: the customer brings the goods to our warehouse */
  selfDelivered?: boolean;
  /** LTL: own delivery run or a partner network (default OWN_RUN) */
  lastMile?: LastMile | null;
  /** LTL with lastMile PARTNER: the partner haulier, when already known */
  partnerHaulierCustomerId?: string | null;
  quoteNumber: string | null;
  serviceLevel: ServiceLevelCode | null;
  /** YYYY-MM-DD */
  pickupDate: string;
  /** "HH:MM" (Prague) or null */
  pickupTime: string | null;
  pickup: StopInput;
  delivery: StopInput;
  load: LoadInput;
  price: ConsignmentPriceInput;
  /** Express fixed date: the delivery day agreed with the customer (YYYY-MM-DD), required for that level and stored as the promised date; ignored for the others */
  fixedDeliveryDate?: string | null;
}

/** ADR_DOCUMENT: the ADR transport document (5.4.1) of dangerous goods - no ADR order goes out without it (Owl Council 3, C3) */
export type TruckingDocumentKind = "POD" | "CMR" | "DELIVERY_NOTE" | "ADR_DOCUMENT" | "OTHER";

/** How a POD came back: no remarks on the CMR / delivery note, or with remarks (damage, shortage, …). */
export type PodCondition = "CLEAN" | "REMARKS";

export interface TruckingDocumentItem {
  id: string;
  kind: TruckingDocumentKind;
  fileName: string;
  uploadedAt: string;
  uploadedBy: string;
  source: "USER" | "HAULIER";
  /** A POD the haulier uploaded: its own word on it (null for a user's upload, or one before it was asked) */
  haulierCondition: PodCondition | null;
  haulierRemarks: string;
}

/** The kinds of exception a POD's remarks open (Owl Council 3, R9 · C2). */
export type PodRemarkKind = "DAMAGE" | "SHORTAGE" | "OTHER";

/**
 * Our team's check of a POD: a person looked at it. With remarks, what they are about and in a few
 * words - that opens a delivery exception, which holds Billing until it is closed.
 */
export interface PodCheckInput {
  condition: PodCondition;
  /** With remarks: what the remarks are about */
  remarkKind?: PodRemarkKind | null;
  /** With remarks: what the POD says (3 to 1,000 characters) */
  remarks?: string | null;
  /**
   * Why, in a few words (3 to 500 characters; Test Council S6-Q1, S6-Q2): asked when the check says Clean although the
   * haulier said its POD has remarks, and when a manager stamps POD received without a POD file. Kept in the history.
   */
  reason?: string | null;
  /** The POD file the check was made on (Test Council S6-04): refused when another file is on record by then */
  documentId?: string | null;
}

/** The check of a consignment's POD (null until our team checked it). */
export interface PodCheck {
  at: string;
  by: string;
  /** null: checked before the check was asked (the POD received then counts as checked) */
  condition: PodCondition | null;
  remarks: string;
}

export type DocLanguageCode = "cs" | "en" | "both";

// ---------------------------------------------------------------------------------------------
// Phase 5: LTL groupage - legs, pick-up runs, line hauls, delivery runs, planning.

export type ConsignmentScope = "FTL" | "LTL";
export type LastMile = "OWN_RUN" | "PARTNER";
export type TripKind = "FTL" | "PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN";
export type LtlTripKind = Exclude<TripKind, "FTL">;
export type LegKind = "PICKUP" | "LINEHAUL" | "DELIVERY";
export type LegStatus = "OPEN" | "PLANNED" | "DONE";

export interface Leg {
  id: string;
  consignmentId: string;
  seq: number;
  kind: LegKind;
  fromText: string;
  toText: string;
  tripId: string | null;
  /** The trip's ref when on a trip */
  tripRef: string | null;
  /** The trip's haulier, or the partner of a partner delivery */
  haulierCustomerId: string | null;
  /**
   * That haulier's name: the trip's, or the partner's from the Customer Database. Null with no haulier, or when the
   * partner's name could not be read (the page says so).
   */
  haulierName: string | null;
  /** The partner's depot (a Customer Database site) of a partner delivery; null = our warehouse */
  depotSiteId: string | null;
  /** A partner delivery's price (partner's BUY tariff, scope LTL, or an agreed price) */
  buy: PriceSnapshot | null;
  /** This leg's share of its trip's buy price (CZK) */
  costShareCzk: number | null;
  status: LegStatus;
}

export interface TripCapacity {
  vehicleTypeCode: string;
  label: string;
  ldm: number;
  kg: number;
  palletPlaces: number;
  tailLift: boolean;
}

/** How full a trip is; the fullest of LDM, kg and pallet places drives the colour. Percentages null without a vehicle. */
export interface TripFill {
  ldm: number;
  kg: number;
  palletPlaces: number;
  ldmPercent: number | null;
  kgPercent: number | null;
  /** Shown next to the LDM bar whenever the vehicle has pallet places; null without a vehicle or places (mock council S6-1) */
  palletPlacesPercent: number | null;
}

/** A leg on a trip, with what the trip page and the planning board show of its consignment. */
export interface TripLeg {
  legId: string;
  kind: LegKind;
  status: LegStatus;
  consignmentId: string;
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  customerName: string;
  fromText: string;
  toText: string;
  fromPostcode: string;
  fromCity: string;
  toPostcode: string;
  toCity: string;
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  chargeableKg: number | null;
  adr: boolean;
  tailLift: boolean;
  promisedDate: string | null;
  costShareCzk: number | null;
}

export type Deadline = "overdue" | "today" | "tomorrow" | "later";

/** An unplanned leg on the planning board, with its consignment's basics. */
export interface PlanningLeg {
  legId: string;
  kind: LegKind;
  status: LegStatus;
  seq: number;
  consignmentId: string;
  consignmentRef: string;
  jobNumber: string;
  customerName: string;
  fromText: string;
  toText: string;
  fromPostcode: string;
  fromCity: string;
  toPostcode: string;
  toCity: string;
  /**
   * The leg's own far end, as the server rates it (ratedEnds): the pick-up for a pick-up leg, the depot for a line
   * haul, the consignee for a delivery. toPostcode stays the consignee's for every leg.
   */
  endPostcode: string;
  /** The tariff zone of the leg's far end (where the run goes), "" when no zone */
  zoneLabel: string;
  serviceLevel: ServiceLevelCode | null;
  pieces: number;
  palletPlaces: number;
  ldm: number;
  weightKg: number;
  chargeableKg: number | null;
  adr: boolean;
  tailLift: boolean;
  pickupDate: string;
  promisedDate: string | null;
  promisedFinal: boolean;
  deadline: Deadline;
}

export interface PlanningTrip {
  id: string;
  ref: string;
  kind: LtlTripKind;
  status: TripStatus;
  date: string;
  haulierCustomerId: string;
  haulierName: string;
  haulierStatus: HaulierStatus;
  vehicleTypeCode: string | null;
  capacity: TripCapacity | null;
  fill: TripFill;
  warnings: string[];
  /** The legs in stop order */
  stops: TripLeg[];
  buyTotal: number | null;
  buyCurrency: "CZK" | "EUR" | null;
  buyTotalCzk: number | null;
  transportOrderSent: boolean;
  version: number;
}

export interface PlanningBoard {
  date: string;
  kind: LtlTripKind;
  unplanned: PlanningLeg[];
  trips: PlanningTrip[];
}

// ---- Customer Database names kept by id (POST /trucking/links/normalize) --------------------------

/** A copied name the backfill left as it is: its customer is deleted or unknown in the Customer Database. */
export interface TruckingUnmatchedName {
  /** Where it is kept: "consignment.customerName" or "trip.haulierName". */
  field: string;
  /** The name as stored. */
  value: string;
  /** How many consignments / trips hold it there. */
  count: number;
}

/** What the backfill did to the company's live consignments and trips. */
export interface TruckingLinksNormalizeResult {
  /** Copied names looked at (one per consignment and one per trip). */
  checked: number;
  /** Names rewritten to the Customer Database's current name. */
  changed: number;
  /** The names left as they are, most frequent first. */
  unmatched: TruckingUnmatchedName[];
}

// ==== Shipments → Managers: Trucking's facts by job (Council Outlay 11, step 5; POST /internal/trucking/operations-facts) ====

/** What Trucking judges wrong with a consignment now. */
export type TruckingIssueKind =
  | "no_haulier"
  // The trip is planned and its transport order has not gone out (the Trucking cockpit counts it with "no trip").
  | "order_not_sent"
  | "haulier_not_confirmed"
  | "not_picked_up"
  // Test Council S8-02: the worklist's same-day no-show, late and "changed after sending" reach the cockpit too.
  | "no_show"
  | "late"
  | "order_changed"
  | "failed_delivery"
  | "exception_open"
  | "pod_missing"
  // Owl Council 4, K27: the two legal stops are said there as Trucking says them, URGENT.
  | "adr_stopped"
  | "screening_hit";

export interface TruckingIssue {
  kind: TruckingIssueKind;
  /** In Trucking's words, e.g. "Pick-up today and no trip", "Delivered 3 working days ago — POD missing" */
  text: string;
  urgent: boolean;
  /** Since when it stands: an ISO time, or the day (YYYY-MM-DD) where only the day is known (a missed pick-up); null when not known */
  since: string | null;
}

/** A consignment still in play: not cancelled; without its POD, or (POD in or Ready to bill) with a delivery exception not closed. */
export interface TruckingConsignmentFacts {
  id: string;
  /** TCZ… */
  ref: string;
  /** As the Trucking pages show it: "Booked", "Ordered", "Picked up", "At our warehouse", … */
  status: string;
  /** Planned pick-up day */
  pickupDate: string | null;
  /** Promised (planned) delivery day */
  deliveryDate: string | null;
  /** Trucking's own judgement of what is wrong now; empty when nothing is */
  issues: TruckingIssue[];
}

export interface TruckingShipmentFacts {
  shipmentId: string;
  consignments: TruckingConsignmentFacts[];
  /** The refs of its consignments when every one of them is cancelled (Council Outlay 16, D35); else empty */
  cancelledRefs: string[];
  /** Trucking's updates to this job pending longer than its stale limit (10 min); null when the updates could not be read */
  updatesWaiting: number | null;
  /** …and those that failed for good (a manager can send them again); null when not read */
  updatesFailed: number | null;
}

export interface TruckingOperationsFacts {
  /** The jobs asked that have a consignment in play, only cancelled ones, or an update waiting / failed, in the order asked; the others are left out */
  shipments: TruckingShipmentFacts[];
  /** What could not be read, in plain words; its issues / figures are not given */
  notKnown: string[];
  /** The consignments, trips and delivery exceptions were all read: the issues are complete (the holidays aside, see notKnown) */
  issuesRead: boolean;
  /** The updates to the jobs were read: a job left out has none waiting or failed */
  updatesRead: boolean;
}

// ==== end of Shipments → Managers: Trucking's facts by job ====

/**
 * A line of the Trucking bell (Owl Council 3, M7), for the user who sent the transport order and
 * for the managers: the haulier rejected it on its link, or has not confirmed it by 14:00 the day
 * before the pick-up (at once on the day).
 */
export interface TruckingBellNotice {
  /** "tripId:kind" */
  id: string;
  /**
   * SELL_LIST_ENDING (Owl Council 3, S8): tripId is the tariff, tripRef its name, haulierName the customer, pickupDate the day it ends.
   * ANSWERED (Council Outlay 16, D15): a manager's answer - tripId is its event, tripRef its title, haulierName who answered, pickupDate "".
   */
  kind: "REJECTED" | "NOT_CONFIRMED" | "SELL_LIST_ENDING" | "ANSWERED";
  tripId: string;
  tripRef: string;
  /** Where the line opens, when not the trip (a tariff) */
  href?: string;
  /** FTL: the trip's consignment, where the haulier is swapped; null on an LTL run */
  consignmentId: string | null;
  haulierName: string;
  pickupDate: string;
  text: string;
  /** When it happened: the rejection, else when the order was sent */
  at: string;
  /** On the pick-up day (or after it), or rejected */
  urgent: boolean;
  read: boolean;
}
