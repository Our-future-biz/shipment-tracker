import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { tripService } from "../services/trip.service";
import type { ConsignmentDetail, TripDetail, TripListItem, TripPriceInput, TripQueueCounts, TripStatus } from "../interfaces/interfaces";

interface TruckingTripCreateFtlRequest {
  consignmentId: string;
  /** null = the rate engine's first candidate (preferred lane, then cheapest) */
  haulierCustomerId: string | null;
  vehicleTypeCode: string | null;
  price: TripPriceInput;
}

interface TruckingTripCreateFtlResponse {
  trip: TripDetail;
  consignment: ConsignmentDetail;
}

// Puts a booked consignment on a new FTL trip with a usable haulier (a blocked one is refused with its issues).
export const truckingTripCreateFtl = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/ftl" },
  async (req: TruckingTripCreateFtlRequest): Promise<TruckingTripCreateFtlResponse> => {
    return tripService.createFtl(requireRole(), req);
  },
);

interface TruckingTripResponse {
  trip: TripDetail;
}

interface TruckingTripGetRequest {
  id: string;
}

export const truckingTripGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/trips/:id" },
  async ({ id }: TruckingTripGetRequest): Promise<TruckingTripResponse> => {
    return { trip: await tripService.get(requireRole(), id) };
  },
);

interface TruckingTripListRequest {
  status?: TripStatus;
  /** Ref, haulier, plate, driver or consignment ref */
  search?: string;
  /** Only this haulier's trips (its customer id): read by the server, so its older trips are among them */
  haulier?: string;
}

interface TruckingTripListResponse {
  trips: TripListItem[];
  /** How many of the newest trips of the status (and the haulier, when given) were read (at most 1000), before the search */
  listed: number;
  /** How many trips the status (and the haulier, when given) matches, listed or not */
  total: number;
  /** More trips match than were read: the oldest are not listed */
  truncated: boolean;
  /** The work queues over every trip, not only those listed */
  counts: TripQueueCounts;
}

export const truckingTripList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/trips" },
  async (req: TruckingTripListRequest): Promise<TruckingTripListResponse> => {
    return tripService.list(requireRole(), req);
  },
);

interface TruckingTripUpdateRequest {
  id: string;
  vehicleTypeCode: string | null;
  /** Normalised upper case without spaces */
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  /** LTL: when our warehouse expects the trip, "HH:MM"; null = the usual hour; left out = kept */
  warehouseTime?: string | null;
  version: number;
}

// Vehicle, plates and driver of a trip, with the version read. A new tractor plate is written to the job.
export const truckingTripUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/trips/:id" },
  async ({ id, ...input }: TruckingTripUpdateRequest): Promise<TruckingTripResponse> => {
    return { trip: await tripService.update(requireRole(), id, input) };
  },
);

interface TruckingTripCoverReleaseRequest {
  id: string;
  /** Why the goods may go above the haulier's cover (extra cover bought, say): 3 to 500 characters */
  reason: string;
}

// A manager releases a truck whose goods are worth more than its haulier's approved cargo cover (Owl Council 3, D25).
export const truckingTripCoverRelease = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/cover-release" },
  async ({ id, reason }: TruckingTripCoverReleaseRequest): Promise<TruckingTripResponse> => {
    return { trip: await tripService.releaseCover(requireRole(), id, reason) };
  },
);

interface TruckingTripChargesRequest {
  id: string;
  /** What the haulier invoices: instead of the price (a cancelled trip) or on top of it (a return); null = nothing */
  haulier?: { amount: number; currency: "CZK" | "EUR" } | null;
  /** What we charge the customer; null = nothing */
  customer?: { amount: number; currency: "CZK" | "EUR" } | null;
  /** 3 to 500 characters */
  reason: string;
  /** The trip's version as read */
  version: number;
}

// A manager records what a cancelled full-truck trip or a return after loading costs (Owl Council 3, R7 · H6).
export const truckingTripCharges = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/charges" },
  async ({ id, ...input }: TruckingTripChargesRequest): Promise<TruckingTripResponse> => {
    return { trip: await tripService.setCharges(requireRole(), id, input) };
  },
);

interface TruckingTripCancelRequest {
  id: string;
  reason: string;
  /** HAULIER | CUSTOMER | OURS | OTHER: HAULIER counts on the haulier's scorecard */
  cause: string;
  /** The haulier is taken off to put another one on (FTL): the consignment is planned again */
  swap?: boolean;
  /** The haulier did not come: its no-show is recorded with this cancel or swap, on this trip (cause HAULIER; Test Council S9-04) */
  noShow?: boolean;
}

// Cancels a trip or takes its haulier off to swap it (any user, Owl Council 3, D7), refused after
// the pick-up: the consignment goes back to BOOKED.
export const truckingTripCancel = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/trips/:id/cancel" },
  async ({ id, reason, cause, swap, noShow }: TruckingTripCancelRequest): Promise<TruckingTripResponse> => {
    return { trip: await tripService.cancel(requireRole(), id, reason, cause, swap === true, noShow === true) };
  },
);
