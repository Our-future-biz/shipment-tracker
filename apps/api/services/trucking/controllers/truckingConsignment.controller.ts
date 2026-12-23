import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import { consignmentService } from "../services/consignment.service";
import type {
  ConsignmentCounts,
  ConsignmentDetail,
  ConsignmentListItem,
  ConsignmentPriceInput,
  ConsignmentStatus,
  ConsignmentScope,
  ConsignmentView,
  LastMile,
  LoadInput,
  PodCheckInput,
  PromiseCause,
  ServiceLevelCode,
  StampKind,
  StopInput,
} from "../interfaces/interfaces";

interface TruckingConsignmentListRequest {
  status?: ConsignmentStatus;
  view?: ConsignmentView;
  /** Ref, job number, customer, reference, city, postcode, trip ref or haulier - searched in the database */
  search?: string;
  shipmentId?: string;
  /** Only this customer's (its page in the Customer Database) */
  customerId?: string;
  /** FTL or LTL only; both when left out */
  scope?: ConsignmentScope;
  /** 1-based page (default 1) */
  page?: number;
  /** Consignments per page (default 500, at most 1000) */
  pageSize?: number;
}

interface TruckingConsignmentListResponse {
  /** One page: the view's consignments, or every one the status, job and search match, newest pick-up first */
  consignments: ConsignmentListItem[];
  /** Over every consignment still in work that the status, job and search match (ready to bill counted in the database), whatever the view */
  counts: ConsignmentCounts;
  /** How many consignments the view (or the status, job and search) match, over every page (Owl Council 3, T4) */
  total: number;
  page: number;
  pageSize: number;
  /**
   * Whether the public holidays at the stops abroad were read: false, a pick-up or delivery on one is not flagged in
   * Needs attention, and the list says the check was not made
   */
  stopDaysKnown: boolean;
  /** How many working days ahead the ADR and Express views look, as the list says it (lib/managersLimits SOON_WORKING_DAYS) */
  soonDays: number;
}

// The consignments worklist with its tiles and chips.
export const truckingConsignmentList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/consignments" },
  async (req: TruckingConsignmentListRequest): Promise<TruckingConsignmentListResponse> => {
    return consignmentService.list(requireRole(), req);
  },
);

interface TruckingConsignmentResponse {
  consignment: ConsignmentDetail;
}

interface TruckingConsignmentCreateRequest {
  /** null = a Road / Domestic job is created for the order */
  shipmentId: string | null;
  customerId: string;
  quoteNumber: string | null;
  serviceLevel: ServiceLevelCode | null;
  /** YYYY-MM-DD */
  pickupDate: string;
  /** "HH:MM" or null */
  pickupTime: string | null;
  pickup: StopInput;
  delivery: StopInput;
  load: LoadInput;
  price: ConsignmentPriceInput;
  /** Default FTL; cannot change after the create */
  scope?: ConsignmentScope;
  /** LTL: the customer brings the goods to our warehouse (no pick-up leg) */
  selfDelivered?: boolean;
  /** LTL: our delivery run (default) or a partner network */
  lastMile?: LastMile | null;
  /** LTL with a partner: the partner haulier when already known */
  partnerHaulierCustomerId?: string | null;
  /** Express fixed date: the delivery day agreed with the customer (YYYY-MM-DD), required for that level; ignored for the others */
  fixedDeliveryDate?: string | null;
}

// Creates a consignment (any user): priced from the tariff, a quote or an agreed price. A margin
// below the floor is saved; the transport order then waits for a manager's approval.
export const truckingConsignmentCreate = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments" },
  async (req: TruckingConsignmentCreateRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.create(requireRole(), req) };
  },
);

interface TruckingConsignmentGetRequest {
  id: string;
}

export const truckingConsignmentGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/consignments/:id" },
  async ({ id }: TruckingConsignmentGetRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.get(requireRole(), id) };
  },
);

interface TruckingConsignmentUpdateRequest {
  id: string;
  quoteNumber: string | null;
  serviceLevel: ServiceLevelCode | null;
  pickupDate: string;
  pickupTime: string | null;
  pickup: StopInput;
  delivery: StopInput;
  load: LoadInput;
  price: ConsignmentPriceInput;
  /** Default FTL; cannot change after the create */
  scope?: ConsignmentScope;
  /** LTL: the customer brings the goods to our warehouse (no pick-up leg) */
  selfDelivered?: boolean;
  /** LTL: our delivery run (default) or a partner network */
  lastMile?: LastMile | null;
  /** LTL with a partner: the partner haulier when already known */
  partnerHaulierCustomerId?: string | null;
  /** Express fixed date: the delivery day agreed with the customer (YYYY-MM-DD), required for that level; ignored for the others */
  fixedDeliveryDate?: string | null;
  /** The version read */
  version: number;
  /** Price again from the price source; otherwise the stored price stays */
  reprice: boolean;
  /** Why the promised delivery day moves - required when it does (Owl Council 3, D11: the first promise is kept) */
  promiseReason?: string;
  /** Who asked for the move: CUSTOMER, US, HAULIER or CORRECTION (Test Council S9-Q1); nothing = it counts against us */
  promiseCause?: string;
}

// Edits a consignment with the version read (stale = 409). After the pick-up only notes and references.
export const truckingConsignmentUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/consignments/:id" },
  async ({ id, ...input }: TruckingConsignmentUpdateRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.update(requireRole(), id, input) };
  },
);

interface TruckingConsignmentReasonRequest {
  id: string;
  /** 3 to 500 characters */
  reason: string;
}

// Cancels a consignment (manager), refused after the pick-up; its trip and Trucking cost lines go with it.
export const truckingConsignmentCancel = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/cancel" },
  async ({ id, reason }: TruckingConsignmentReasonRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.cancel(requireRole(), id, reason) };
  },
);

// The goods go back to the sender after loading (any user, with the reason; Owl Council 3, R7 · H6).
export const truckingConsignmentReturn = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/return" },
  async ({ id, reason }: TruckingConsignmentReasonRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.returnToSender(requireRole(), id, reason) };
  },
);

// A return to the sender recorded by mistake is taken back (manager, with the reason; Test Council S11-07), while the
// goods are not delivered and no charge of the return is recorded.
export const truckingConsignmentReturnUndo = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/return-undo" },
  async ({ id, reason }: TruckingConsignmentReasonRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.undoReturn(requireRole(), id, reason) };
  },
);

interface TruckingConsignmentStopTimesRequest {
  id: string;
  stop: "PICKUP" | "DELIVERY";
  /** ISO; null = not known */
  arrival: string | null;
  /** ISO; null = not known */
  departure: string | null;
  /** The consignment's version as read */
  version: number;
}

// When the truck arrived at a stop and left it (any user; Owl Council 3, R8).
export const truckingConsignmentStopTimes = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/stop-times" },
  async ({ id, ...input }: TruckingConsignmentStopTimesRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.stopTimes(requireRole(), id, input) };
  },
);

interface TruckingConsignmentIdRequest {
  id: string;
}

// The customer was told the promised day moved (Owl Council 3, D11): Needs attention stops asking.
export const truckingConsignmentPromiseTold = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/promise-told" },
  async ({ id }: TruckingConsignmentIdRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.promiseTold(requireRole(), id) };
  },
);

interface TruckingConsignmentCustomerToldRequest {
  id: string;
  /** The keys of the consignment's customerToTell the customer was told of */
  keys: string[];
}

// The customer was told of a late or failed delivery, damage or a shortage (Owl Council 4, K17): Needs attention stops asking.
export const truckingConsignmentCustomerTold = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/customer-told" },
  async ({ id, keys }: TruckingConsignmentCustomerToldRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.customerTold(requireRole(), id, keys) };
  },
);

interface TruckingConsignmentPromiseMoveRequest {
  id: string;
  /** The new promised day, YYYY-MM-DD, today or later */
  date: string;
  /** Why it moves (3 to 500 characters); the customer is told */
  reason: string & MaxLen<2000>; // bytes; the service keeps the first 500 characters
  /** Who asked; left out = it counts as ours */
  cause?: PromiseCause;
}

// The promised day of LTL goods moved after their gate-in (Owl Council 4, K4); Needs attention then asks to tell the customer.
export const truckingConsignmentPromiseMove = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/promise" },
  async ({ id, ...input }: TruckingConsignmentPromiseMoveRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.movePromise(requireRole(), id, input) };
  },
);

// Approves a margin below the floor (manager), so the transport order may go out.
export const truckingConsignmentApproveMargin = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/margin-approval" },
  async ({ id, reason }: TruckingConsignmentReasonRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.approveMargin(requireRole(), id, reason) };
  },
);

// "Not at this price": refuses it (manager), with the reason told to whoever booked it (Owl Council 4, F7).
export const truckingConsignmentRefuseMargin = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/margin-refusal" },
  async ({ id, reason }: TruckingConsignmentReasonRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.refuseMargin(requireRole(), id, reason) };
  },
);

interface TruckingConsignmentStampRequest {
  id: string;
  /** confirmed | pickedUp | delivered | podReceived */
  kind: string;
  /** null = now; a past time within 7 days is allowed, never before the booking */
  at: string | null;
  /** POD received: how the POD came back (required for it; Owl Council 3, R9 · C2) */
  podCheck?: PodCheckInput | null;
  /** A manager's reason for stamping Confirmed or Picked up although the haulier's sanctions screening found a hit (Test Council S10-Q1) */
  overrideReason?: string;
}

// Sets a stamp once (any user; POD received without a POD document: a manager). Twice → 409 "Already stamped".
export const truckingConsignmentStamp = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/stamps/:kind" },
  async ({ id, kind, at, podCheck, overrideReason }: TruckingConsignmentStampRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.stamp(requireRole(), id, kind as StampKind, at ?? null, podCheck ?? undefined, overrideReason) };
  },
);

interface TruckingConsignmentPodCheckRequest extends PodCheckInput {
  id: string;
}

// Our team's check of a POD that is in (any user): clean, or with remarks, which open a delivery
// exception. Billing and the haulier's payment wait for it (Owl Council 3, R9 · C2).
export const truckingConsignmentPodCheck = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/pod-check" },
  async ({ id, ...check }: TruckingConsignmentPodCheckRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.checkPod(requireRole(), id, check) };
  },
);

interface TruckingConsignmentVoidStampRequest {
  id: string;
  kind: string;
  reason: string;
}

// Voids a stamp (manager) with the reason; the stamp's event is kept.
export const truckingConsignmentVoidStamp = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/stamps/:kind/void" },
  async ({ id, kind, reason }: TruckingConsignmentVoidStampRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.voidStamp(requireRole(), id, kind as StampKind, reason) };
  },
);

interface TruckingConsignmentClearNoticeRequest {
  id: string;
  /** The notice's key (ConsignmentDetail.notices) */
  key: string;
  /** How it was dealt with */
  reason: string;
}

// Clears a notice (manager, with how it was dealt with): it leaves Needs attention; the event stays.
export const truckingConsignmentClearNotice = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/notices/clear" },
  async ({ id, key, reason }: TruckingConsignmentClearNoticeRequest): Promise<TruckingConsignmentResponse> => {
    return { consignment: await consignmentService.clearNotice(requireRole(), id, key, reason) };
  },
);

interface TruckingDepartmentRefreshResponse {
  /** Consignments looked at: not cancelled, before the POD or without a department */
  checked: number;
  /** Consignments whose department (and side) was written */
  written: number;
}

// Manager: refreshes every consignment's department from Shipments (the one-off backfill of
// consignments made before departments were recorded; safe to run again).
export const truckingDepartmentRefresh = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/departments/refresh" },
  async (): Promise<TruckingDepartmentRefreshResponse> => {
    return consignmentService.refreshAllDepartments(requireRole());
  },
);
