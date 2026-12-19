import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { exceptionService } from "../services/exception.service";
import type {
  DeliveryException,
  DeliveryExceptionListItem,
  ExceptionCause,
  ExceptionDecision,
  ExceptionKind,
  FailedNextStepKind,
  FailedReason,
} from "../interfaces/avizace.interfaces";
import type { PromiseCause } from "../interfaces/interfaces";

interface TruckingExceptionResponse {
  exception: DeliveryException;
}

interface TruckingExceptionCreateRequest {
  /** The consignment */
  id: string;
  kind: ExceptionKind;
  /** Required for FAILED_DELIVERY */
  failedReason: FailedReason | null;
  cause: ExceptionCause | null;
  description: string;
  pieces: number | null;
  /** Required for WAITING_TIME */
  waitingMinutes: number | null;
  /** null = none yet (waiting time: priced from the tariff when it can be) */
  amount: number | null;
  currency: "CZK" | "EUR" | null;
  /** The LTL leg it happened on */
  legId: string | null;
  /** A no-show: the trip of the haulier that did not come, when more than one was ordered for it (Test Council S9-04) */
  tripId?: string | null;
}

// Records a delivery exception (any user); it blocks the consignment's ready to bill until closed.
export const truckingExceptionCreate = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/consignments/:id/exceptions" },
  async ({ id, ...input }: TruckingExceptionCreateRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.create(requireRole(), id, input) };
  },
);

interface TruckingExceptionDecideRequest {
  id: string;
  decision: ExceptionDecision;
  cause: ExceptionCause | null;
  /** null = the exception's amount */
  amount: number | null;
  currency: "CZK" | "EUR" | null;
  /** 3 to 500 characters */
  reason: string;
  /** What we pay the haulier on top of its price, in the trip's currency (manager; Owl Council 3, R8); null = nothing */
  haulierExtra?: number | null;
}

// Decides an exception once: a manager for CHARGE_CUSTOMER, CLAIM_HAULIER or ABSORB above 0. An absorbed cost or a
// haulier's extra above the limit is kept as a proposal a second manager confirms.
export const truckingExceptionDecide = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/decide" },
  async ({ id, ...input }: TruckingExceptionDecideRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.decide(requireRole(), id, input) };
  },
);

interface TruckingExceptionConfirmRequest {
  id: string;
  /** The `at` of the proposal read: one decided anew since is refused (409) */
  at: string;
}

// Another manager confirms an absorbed cost or a haulier's extra above the limit (Owl Council 4, K21); only then is it booked.
export const truckingExceptionConfirm = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/confirm" },
  async ({ id, at }: TruckingExceptionConfirmRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.confirm(requireRole(), id, at) };
  },
);

interface TruckingExceptionHaulierExtraRequest {
  id: string;
  /** The extra as it should be, in the trip's currency; null or 0 takes it back */
  amount: number | null;
  /** 3 to 500 characters */
  reason: string;
}

// Puts right or takes back the extra a decided exception pays the haulier (manager, with a reason; Test Council
// S11-06), while the trip's haulier invoice is not approved.
export const truckingExceptionHaulierExtra = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/haulier-extra" },
  async ({ id, ...input }: TruckingExceptionHaulierExtraRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.changeHaulierExtra(requireRole(), id, input) };
  },
);

interface TruckingExceptionNextStepRequest {
  id: string;
  step: FailedNextStepKind;
  /** YYYY-MM-DD: needed for REDELIVER */
  day: string | null;
  /** At most 500 characters; needed for RETURN (why the goods go back) */
  note: string;
  /** Who asked for the new day, when the promised day moves with it; left out = it counts as ours */
  cause?: PromiseCause | null;
}

// What happens to the goods after a failed delivery (any user): redeliver on a day, back to the sender, or store them at our warehouse.
export const truckingExceptionNextStep = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/next-step" },
  async ({ id, ...input }: TruckingExceptionNextStepRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.setNextStep(requireRole(), id, input) };
  },
);

interface TruckingExceptionCloseRequest {
  id: string;
  note: string;
}

// Closes a decided exception (any user).
export const truckingExceptionClose = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/close" },
  async ({ id, note }: TruckingExceptionCloseRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.close(requireRole(), id, note) };
  },
);

interface TruckingExceptionPhotoRequest {
  id: string;
  fileName: string;
  fileBase64: string;
}

// Adds a photo or PDF (10 MB, the type from the bytes); downloaded as a consignment document.
export const truckingExceptionPhoto = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/exceptions/:id/photos", bodyLimit: 15 * 1024 * 1024 },
  async ({ id, fileName, fileBase64 }: TruckingExceptionPhotoRequest): Promise<TruckingExceptionResponse> => {
    return { exception: await exceptionService.addPhoto(requireRole(), id, { fileName, fileBase64 }) };
  },
);

interface TruckingExceptionListRequest {
  /** true = not closed, false = closed; left out = all */
  open?: boolean;
  kind?: ExceptionKind;
  consignmentId?: string;
}

interface TruckingExceptionListResponse {
  exceptions: DeliveryExceptionListItem[];
}

export const truckingExceptionList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/exceptions" },
  async (q: TruckingExceptionListRequest): Promise<TruckingExceptionListResponse> => {
    return { exceptions: await exceptionService.list(requireRole(), q) };
  },
);
