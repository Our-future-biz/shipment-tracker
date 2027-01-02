import type { MaxLen } from "encore.dev/validate";
import type { SailingBoxPlan } from "../../loadingPlanner/interfaces/interfaces";
// ---------- Containers ----------

export interface WarehouseContainerFields {
  number: string;
  equipment: string;
  seal: string;
  pieces: number | null;
  packages: string;
  weightKg: number | null;
  cbm: number | null;
  /** Unloading | Loading */
  direction: string;
  note: string;
  carrier: string;
  masterJob: string;
  dischargePort: string;
  /** YYYY-MM-DDTHH:MM */
  arrivedAt: string;
  houses: number | null;
  dockSlot: string;
  /** Scheduled | Arrived | Devanning | Devanned | Empty returned */
  scheduleStatus: string;
  yardState: string;
  /** YYYY-MM-DD */
  gatedIn: string;
  gatedOut: string;
  detentionExpiry: string;
  /** The expiry is the job's free time, not what was typed here. */
  detentionFromJob?: boolean;
  yardStatus: string;
  tareKg: number | null;
  cargoKg: number | null;
  vgmMethod: string;
  vgmDeclaredBy: string;
  /** YYYY-MM-DDTHH:MM */
  vgmDeclaredAt: string;
  /** "" | Draft | Submitted */
  vgmStatus: string;
  bookingNumber: string;
  mblNumber: string;
  vessel: string;
  voyage: string;
  /** The truck that takes the container away; sent to the shipments of its stuffed positions. */
  plate: string;
}

/** One position (house) in a container. */
export interface WarehouseContainerHouse {
  /** Id of the house (the link). */
  id: string;
  movementId: string;
  taskId: string | null;
  /** WCZ reference of the position. */
  positionRef: string;
  gateRef: string;
  customer: string;
  /** příjem | výdej */
  visit: string;
  operationType: string;
  /** Dangerous goods: the position's mark (from its shipment, or set at the gate). Shown on the tally and stuffing screens. */
  dangerous: boolean;
  /** The UN numbers / classes named ("UN 1263 · class 3"); "" when none or not dangerous. */
  unNumber: string;
  pod: string;
  etd: string;
  /** The shipment's closing date (cargo cut-off, YYYY-MM-DD); "" when none. */
  closingDate: string;
  /** Expected figures of the position (gate figures). */
  pieces: number;
  weightKg: number;
  cbm: number;
  sequence: number;
  addedBy: string;
  /** Lifecycle stage of the position (expected · arrived · received · in_warehouse · stuffed · ready · left) and its label. */
  stage: string;
  stageLabel: string;
  stuffedAt: string | null;
  stuffedBy: string;
  /** "" (not tallied) | received | short | not_arrived */
  tallyOutcome: string;
  tallyPieces: number | null;
  tallyCondition: string;
  tallyLocation: string;
  tallyNote: string;
  tallyReason: string;
  tickedAt: string | null;
  tickedBy: string;
  /** LCL: re-weighed before the tick (import) or the receipt (export). */
  needsReweigh: boolean;
  /** LCL cargo: it can be re-weighed (an import house is not held for it). */
  mayReweigh: boolean;
  /** The re-weighing that counts; null when none. */
  reweighKg: number | null;
  reweighFlagged: boolean;
  /** Open damage / short / over exceptions (the cargo is on hold). */
  openExceptions: number;
  /** A supervisor override lets the cargo move although exceptions are open (not on hold). */
  overridden: boolean;
  /** Its shipment is cancelled in Shipments: marked, and left out of the totals unless its cargo is in the container. */
  cancelled: boolean;
  /** The position is archived. */
  archived: boolean;
  /** What customs (or its cancelled job) still asks of a house of an export container, in words; [] when nothing or it is an import box. Said only: the gate-out checks it. */
  customsIssues: string[];
}

/** Pieces / kg / cbm of the houses against the capacity of the equipment type. */
export interface WarehouseContainerTotals {
  pieces: number;
  kg: number;
  cbm: number;
  /** The volume the box is planned to: its inside volume × the planning share (the app's one capacity table, as Co-Loading). */
  capacityCbm: number | null;
  /** The inside volume of the type; null without one (a flat rack, a type not measured). */
  insideCbm: number | null;
  /** The share of the inside volume planned to, in percent (the company's Co-Loading setting; 85 unless changed). */
  planningPct: number;
  capacityKg: number | null;
  fillCbmPct: number | null;
  fillKgPct: number | null;
  /** Over capacity by volume or weight (a warning; the plan may still be saved). */
  overCapacity: boolean;
}

export interface WarehouseContainerItem extends WarehouseContainerFields {
  id: string;
  movementId: string | null;
  /** The position this container belongs to (from its gate movement), empty when none. */
  warehouseTaskId: string | null;
  positionRef: string;
  customer: string;
  handling: string;
  /** Tare + cargo, when both are known. */
  vgmKg: number | null;
  /** Whole days on our yard (gate-in to gate-out or today); null when not gated in. */
  daysOnYard: number | null;
  /** import (Unloading: stripped, houses tallied) | export (Loading: stuffed from a plan) */
  kind: string;
  /** Expected · Arrived · Stripping · Stripped (import) · Planning · Stuffing · Closed (export) · Gone out */
  status: string;
  /** Container stamps (ISO), null while not stamped. */
  gateInAt: string | null;
  strippingStartedAt: string | null;
  /** Import: when the last house was accounted for; null while houses are open. */
  strippingCompletedAt: string | null;
  closedAt: string | null;
  closedBy: string;
  gateOutAt: string | null;
  /** The houses, in their order. */
  positions: WarehouseContainerHouse[];
  /**
   * How the number stands as a container number: "ok" (4 letters + 7 digits, the check digit right),
   * "check_digit" (that shape, the last digit wrong - usually a typing mistake), "not_iso" (another shape).
   */
  numberCheck: string;
  /**
   * The Master Job the box is (Owl Council 2, L7 / W9): made from one of its container lines; null for
   * a container made by hand. `line`: that line as the Master Job holds it now - its houses and seal;
   * null when the Master Job no longer lists the container, or could not be read.
   */
  fromMasterJob: ContainerMasterJob | null;
  /** The seal last sent back to the Master Job's container line; "" when none was sent. */
  masterSealSent: string;
  /** The VGM from the stuffed houses' re-weighs (C13 / W7), for an export container. */
  vgm: ContainerVgmItem;
  /** The customs step before an import box is stripped (C7). */
  customs: ContainerCustomsItem;
  /** What an export box may not leave without, in words (C5, C13); [] when nothing is missing or it is an import box. */
  gateOutIssues: string[];
  /**
   * Houses planned or stuffed in an export box that are no longer on the box's sailing or on its
   * Master Job's line (Test Council S5-05: rolled or taken off in Co-Loading since), in words; []
   * when none, or when Co-Loading could not be asked. The stuffed ones hold the close and the gate-out.
   * For an import box: its houses that are no longer on its Master Job's line (said only).
   */
  sailingIssues: string[];
  /**
   * For an import box: the shipments its Master Job's line has that are not among its houses, by name (said only);
   * [] when none, or while it is still expected and has no houses.
   */
  missingFromLine: string[];
  /**
   * What holds the close of an export box, in words: its stuffed houses among `sailingIssues`, and the
   * shipments its Master Job's line has that are not stuffed; [] once it is closed.
   */
  closeIssues: string[];
  /** The Co-Loading sailings its houses are booked on, each once (read-only, through the shipment); none when no house is on a sailing. */
  sailings: { sailingId: string; serviceId: string; name: string }[];
  totals: WarehouseContainerTotals;
  /** Shipment updates from this container's stamps not delivered yet (pending or failed). */
  shipmentUpdatesWaiting: number;
  events: { kind: string; label: string; at: string; by: string; detail?: string }[];
  createdAt: string;
  updatedAt: string;
}

/** Container stamps, in order: import gateIn → strippingStart → gateOut; export gateIn → close → gateOut. */
export type ContainerStampKind = "gateIn" | "strippingStart" | "close" | "gateOut";

/** The tally of one house at stripping. */
export interface ContainerTallyInput {
  /** received (tick off: the house is received) | short | not_arrived */
  outcome: string;
  /** Pieces counted. */
  pieces?: number | null;
  condition?: string & MaxLen<800>; // bytes; the service counts the characters
  location?: string & MaxLen<400>; // bytes; the service counts the characters
  note?: string & MaxLen<8000>; // bytes; the service counts the characters
  /** Required for short / not arrived. */
  reason?: string & MaxLen<2000>; // bytes; the service counts the characters
}

/** Stuff / ticks answer like stamps: what happened and a text for a toast. */
export interface ContainerActionOutcome {
  /** done · already_done (this request came before) · done_by_someone_else */
  outcome: "done" | "already_done" | "done_by_someone_else";
  notice: string;
}

export interface WarehouseContainerInput {
  movementId?: string | null;
  number?: string;
  equipment?: string;
  seal?: string;
  pieces?: number | null;
  packages?: string;
  weightKg?: number | null;
  cbm?: number | null;
  direction?: string;
  note?: string;
  carrier?: string;
  masterJob?: string;
  dischargePort?: string;
  arrivedAt?: string;
  houses?: number | null;
  dockSlot?: string;
  scheduleStatus?: string;
  yardState?: string;
  gatedIn?: string;
  gatedOut?: string;
  detentionExpiry?: string;
  yardStatus?: string;
  tareKg?: number | null;
  cargoKg?: number | null;
  vgmMethod?: string;
  vgmDeclaredBy?: string;
  vgmDeclaredAt?: string;
  vgmStatus?: string;
  bookingNumber?: string;
  mblNumber?: string;
  vessel?: string;
  voyage?: string;
  /** After the gate-out a new plate is sent to the shipments of the positions that left in it. */
  plate?: string;
  /**
   * Why the seal is changed: on the papers of an import container once it is gated in or its customs step
   * is recorded (Test Council S5-03), or of an export container closed and not gone out yet. A manager's
   * change, kept in the container's history.
   */
  sealChangeReason?: string;
  /** Why the number of an export container closed and not gone out yet is changed: a manager's change, kept in its history. */
  numberChangeReason?: string;
  /** The seal the form was opened with, sent with a changed one: another by now, the save is refused (aborted, details.seal). */
  expectedSeal?: string;
}

// ---------- Dock slots ----------

export interface WarehouseDockSlotItem {
  id: string;
  /** Gate movement (position) the slot is for; null only on slots booked before the link existed. */
  movementId: string | null;
  /** Position of the movement: its WCZ reference, customer and gate visit (příjem / výdej). */
  warehouseTaskId: string | null;
  positionRef: string;
  customer: string;
  visit: string;
  /** YYYY-MM-DD (Prague) */
  date: string;
  /** HH:MM (Prague) */
  time: string;
  /** Minutes the dock door is booked for (15–480, in steps of 15). */
  durationMin: number;
  /** HH:MM (Prague) the slot ends; "" when unknown. */
  end: string;
  /** ISO; null on old slots whose date / time could not be read. */
  startsAt: string | null;
  endsAt: string | null;
  dock: string;
  /** IN | OUT — follows the position (příjem = IN, výdej = OUT). */
  direction: string;
  reference: string;
  party: string;
  vehicle: string;
  /** Booked | In progress | Completed | Overdue | Cancelled */
  status: string;
  note: string;
  /** The Trucking trip that booked the slot ("" when booked by hand). */
  tripRef: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A new slot needs `movementId` (the position), date, time and dock; reference, party and vehicle
 * default to the position's WCZ reference, customer and plate. The same dock door cannot be
 * booked twice for overlapping times (409 with the clashing slot named).
 */
export interface WarehouseDockSlotInput {
  movementId?: string | null;
  date?: string;
  time?: string;
  /** 15–480 minutes in steps of 15; default 60. */
  durationMin?: number;
  dock?: string;
  direction?: string;
  reference?: string;
  party?: string;
  vehicle?: string;
  status?: string;
  note?: string;
}

// ---------- Shift roster ----------

export interface WarehouseStaffItem {
  id: string;
  name: string;
  role: string;
  shift: string;
  area: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseStaffInput {
  name?: string;
  role?: string;
  shift?: string;
  area?: string;
  status?: string;
}

// ---------- Equipment ----------

export interface WarehouseEquipmentItem {
  id: string;
  code: string;
  kind: string;
  status: string;
  operator: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseEquipmentInput {
  code?: string;
  kind?: string;
  status?: string;
  operator?: string;
  note?: string;
}

// ---------- Claims ----------

export interface WarehouseClaimItem {
  id: string;
  ref: string;
  job: string;
  against: string;
  type: string;
  value: string;
  raised: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseClaimInput {
  job?: string;
  against?: string;
  type?: string;
  value?: string;
  raised?: string;
  status?: string;
}

// ---------- Report library ----------

export interface WarehouseSavedReportItem {
  id: string;
  name: string;
  owner: string;
  frequency: string;
  format: string;
  distribution: string;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseSavedReportInput {
  name?: string;
  owner?: string;
  frequency?: string;
  format?: string;
  distribution?: string;
}

// ---------- Calculated reports ----------

export interface ThroughputWeek {
  /** ISO week label, e.g. "W33" */
  week: string;
  receivedCbm: number;
  dispatchedCbm: number;
}

export interface TopCustomer {
  customer: string;
  jobs: number;
  cbm: number;
  /** Chargeable weight/measure: the greater of cbm and tonnes, per position. */
  wm: number;
  /** Share of this month's received volume, 0–100. */
  share: number;
}

export interface MonthlySummary {
  /** YYYY-MM, the current month marked by `monthToDate`. */
  month: string;
  monthToDate: boolean;
  receipts: number;
  cbmIn: number;
  dispatches: number;
  cbmOut: number;
  consolPositions: number;
  containersLoaded: number;
  fclStuffed: number;
  fclStripped: number;
  yardContainerDays: number;
}

export interface LaneFill {
  lane: string;
  containers: number;
  avgCbm: number;
  capacityCbm: number;
  /** Average fill, 0–100 */
  fill: number;
  avgPieces: number;
  /** Healthy ≥ 80 · Acceptable ≥ 60 · Below target */
  verdict: string;
}

export interface QualityMetrics {
  /** Damaged pieces / surveyed pieces this year, percent; null without surveys. */
  damageRate: number | null;
  /** Completed outbound dock slots that were not overdue, percent; null without slots. */
  onTimeDispatch: number | null;
  surveyedPieces: number;
  damagedPieces: number;
}

/** Cargo in the warehouse now, from the one storage calculation (gate records). */
export interface StorageSummary {
  /** Records whose storage clock runs (received, not released / gone out). */
  inWarehouse: number;
  /** Within the last 2 free days. */
  expiring: number;
  chargeable: number;
  /** Estimated storage charge to date of the chargeable records, CZK. */
  estimatedCzk: number;
}

/** Shipment updates the gate still owes (health line). */
export interface ShipmentUpdateHealth {
  /** Being retried. */
  pending: number;
  /** Stopped: need a hand in Shipments. */
  failed: number;
  /** Pending updates held back behind a stopped one of the same shipment (sent in order). */
  blockedByFailed: number;
  /** Oldest pending update (ISO); null when none. */
  oldestPendingAt: string | null;
}

export interface WarehouseReportSummary {
  throughput: ThroughputWeek[];
  topCustomers: TopCustomer[];
  monthly: MonthlySummary[];
  lanes: LaneFill[];
  quality: QualityMetrics;
  storage: StorageSummary;
  shipmentUpdates: ShipmentUpdateHealth;
}

export interface SearchGateRecordsRequest {
  /** What was typed; a reference is looked for from 4 characters (spaces left out). */
  q: string & MaxLen<200>;
  /** Rows to give: 5 when left out, 1 to 50. */
  limit?: number;
}

/** A Warehouse gate record the main search found by its warehouse reference (WCZ…). */
export interface SearchGateRecordItem {
  /** The gate record (its Gate Log page). */
  id: string;
  /** Its warehouse reference (WCZ…), else its gate reference. */
  reference: string;
  jobNumber: string;
  customer: string;
}

export interface SearchGateRecordsResponse {
  /** The newest matching records, at most `limit`. */
  items: SearchGateRecordItem[];
  /** How many records match in all. */
  total: number;
}

/** A warehouse container's Master Job (Owl Council 2, L7 / W9). */
export interface ContainerMasterJob {
  id: string;
  mczNumber: string;
  /**
   * The Master Job's container line of this number: the houses on it, its seal, and its type when that is another
   * than the container's ("" when it is the same); null when it lists no such container or could not be read -
   * and, on the containers list, for a box that has gone out (its Master Job is read on its own page only).
   */
  line: { shipmentIds: string[]; sealNumber: string; otherType: string } | null;
  /** The shipments on the Master Job that are cancelled: the picker marks them and never ticks them. */
  cancelledShipmentIds: string[];
  /**
   * The houses (shipment ids) on the Master Job's OTHER container lines (Test Council S5-07): one
   * Master B/L over two boxes - the picker never offers the other box's houses as this box's. [] when
   * it has no other line or could not be read.
   */
  otherLineShipmentIds: string[];
  /**
   * The vessel, voyage, booking, Master B/L, Port of Discharge, carrier and Trade Direction as the Master Job holds them now
   * (Test Council S5-10: the box kept them as they were on the day it was made); null when the Master Job could not be read, or
   * was not (a gone-out box on the containers list).
   */
  now: { vessel: string; voyage: string; bookingNumber: string; masterBolNumber: string; pod: string; shippingLine: string; tradeDirection: string } | null;
}

/** The VGM of an export container, worked out from its stuffed houses (Owl Council 2, C13 / W7). */
export interface ContainerVgmItem {
  /** Each stuffed house's weight: its re-weigh, else its gate record's ("gate"). */
  houses: { movementId: string; ref: string; kg: number; source: "reweigh" | "gate" }[];
  /** Stuffed houses not re-weighed: their gate record's weight counts. */
  notReweighed: number;
  cargoKg: number;
  dunnageKg: number;
  tareKg: number | null;
  /** Tare + cargo + dunnage; null while the tare is not known. */
  vgmKg: number | null;
  /** When it was sent, by whom and the gross weight sent; null when not sent. */
  sent: { at: string; by: string; kg: number } | null;
  /** Sent, and the box weighs another figure now. */
  sentDiffers: boolean;
}

/** The customs step before an import box is stripped (Owl Council 2, C7). */
export interface ContainerCustomsItem {
  /** The T1 the box came under; "" when none was recorded. */
  t1Mrn: string;
  /** The seal as it arrived on the door; "" until recorded. */
  sealArrived: string;
  /** The seal on the door is not the one on the papers. */
  sealDiffers: boolean;
  /**
   * The seal on the papers the door seal is judged against (Test Council S5-03): as it stood when the
   * customs step was recorded, once it is; the container's own seal before.
   */
  sealOnPapers: string;
  /** Who said customs let us unload, how and when; null until recorded. */
  unload: { at: string; by: string; how: string; label: string; note: string } | null;
}

/** A Master Job as the "From a master job" form shows it: its facts and container lines, and whether each is in the warehouse already. */
export interface MasterJobBoxItem {
  id: string;
  mczNumber: string;
  tradeDirection: string;
  bookingNumber: string;
  masterBolNumber: string;
  vessel: string;
  voyage: string;
  pod: string;
  /** `houses`: the shipments on the line, without the cancelled ones (`cancelled` of them). */
  containers: { containerNumber: string; sealNumber: string; type: string; houses: number; cancelled: number; inWarehouse: string | null }[];
}

/** A warehouse export container made from a Master Job, as the desk's Master Job card reads it (Test Council S5-Q4). */
export interface WarehouseMasterJobBox {
  masterJobId: string;
  /** The container's number as the warehouse holds it. */
  number: string;
  /** The VGM as it was sent: the gross weight, who sent it and when; null while not sent. */
  vgmSent: { kg: number; by: string; at: string } | null;
  /** Sent, and the box weighs another figure now (houses stuffed or taken out since, a new re-weigh, tare or dunnage changed): it is to be sent again. */
  sentDiffers: boolean;
  /** What the box weighs by the warehouse's records now, whatever was sent; null while it is not known. */
  nowKg: number | null;
  /** ISO; null while the box has not gone out. */
  gateOutAt: string | null;
}

/** Where a warehouse container made from a Master Job stands, for the Master Job's Tracking tab (Council Outlay 17, B3). */
export interface MasterJobBoxStanding {
  id: string;
  /** The container's number as the warehouse holds it. */
  number: string;
  kind: "import" | "export";
  /** The words of the Containers tab: Expected, Arrived, Stripping ... Gone out */
  status: string;
  /** ISO; null while it has not come, has not left. */
  gateInAt: string | null;
  gateOutAt: string | null;
  /** Its shipments, and those accounted for: tallied out of an import box, stuffed into an export one. */
  houses: number;
  housesDone: number;
  /** Export: ISO, null while not sent. `vgmDiffers`: the box weighs another figure since. */
  vgmSentAt: string | null;
  vgmDiffers: boolean;
  /** Import: the seal on the door was another than on the papers; both "" when not. */
  sealOnPapers: string;
  sealArrived: string;
}

/** A warehouse container made from a Master Job, as Shipments names it when the Master Job is to be deleted. */
export interface MasterJobContainer {
  id: string;
  masterJobId: string;
  /** The container's number as the warehouse holds it. */
  number: string;
  /** ISO; null while the container has not gone out. */
  gateOutAt: string | null;
}

/** The loading plan of a container's box (Council Outlay 19, W7): the one saved last on the Co-Loading sailing its houses are booked on. */
export interface ContainerLoadingPlan {
  containerId: string;
  number: string;
  /** "40' HC". */
  equipment: string;
  /** Any of its houses is booked on a sailing; without one there is no plan to look for. */
  onSailing: boolean;
  /** Its houses are booked on several sailings and no single one has most of them: no plan is shown then. */
  severalSailings?: true;
  /** Null while nobody made a plan of the sailing's box. */
  box: SailingBoxPlan | null;
}
