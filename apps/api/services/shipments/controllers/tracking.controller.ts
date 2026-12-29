import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { MasterJobTrackingHouse, ShipmentTracking, TrackingReadingPreview, TrackingVesselChange } from "../interfaces/interfaces";
import { trackingService, type FreeTimeInput, type KeptFact, type KeptFile, type TrackingActor } from "../services/tracking.service";

const actor = (): TrackingActor => {
  const { userID, companyID, role } = getAuthData()!;
  return { userID, companyID, role };
};

// A shipment's Tracking tab: its milestones, its events, the logged changes of its dates, what
// needs a look, its ticks and its tax date.
export const shipmentTracking = api(
  { expose: true, auth: true, method: "GET", path: "/shipments/:shipmentId/tracking" },
  async ({ shipmentId }: { shipmentId: string }): Promise<ShipmentTracking> => {
    return trackingService.get(shipmentId, actor());
  },
);

interface TrackingEventRecordRequest {
  shipmentId: string;
  kind: string & MinLen<1>;
  /** YYYY-MM-DD */
  occurredOn: string;
  /** HH:MM in Prague; left out when not known. */
  occurredTime?: string;
  // MaxLen counts bytes and a Czech letter takes two: the limits in characters are the service's.
  place?: string & MaxLen<800>;
  containerNumber?: string & MaxLen<20>;
  note?: string & MaxLen<4000>;
  /** The checklist tick this event comes with. */
  taskKey?: string;
  /**
   * The day the shipment has now in the date this sets, as the person was shown it ("" for none): another
   * one by now refuses the recording (aborted). Left out, nothing is compared.
   */
  replaces?: string;
}

// A person records a dated fact. One that sets a shipment field goes through the normal update.
export const trackingEventRecord = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/events" },
  async ({ shipmentId, ...input }: TrackingEventRecordRequest): Promise<{ id: string }> => {
    const row = await trackingService.record(shipmentId, actor(), input);
    return { id: row.id };
  },
);

interface TrackingEventRequest {
  shipmentId: string;
  eventId: string;
}

interface TrackingEventConfirmRequest extends TrackingEventRequest {
  /**
   * The day the shipment has now, when the person was shown it and wants it replaced (the event's
   * `replaces`). Without it a date that would replace another day is refused (failed_precondition).
   */
  replaces?: string;
}

// A person confirms a date a source proposed: only now does it reach the shipment.
export const trackingEventConfirm = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/events/:eventId/confirm" },
  async ({ shipmentId, eventId, replaces }: TrackingEventConfirmRequest): Promise<{ ok: boolean }> => {
    await trackingService.confirm(shipmentId, eventId, actor(), replaces);
    return { ok: true };
  },
);

// A person turns a proposed date down.
export const trackingEventDismiss = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/events/:eventId/dismiss" },
  async ({ shipmentId, eventId }: TrackingEventRequest): Promise<{ ok: boolean }> => {
    await trackingService.dismiss(shipmentId, eventId, actor());
    return { ok: true };
  },
);

// Closes an exception by hand.
export const trackingEventResolve = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/events/:eventId/resolve" },
  async ({ shipmentId, eventId }: TrackingEventRequest): Promise<{ ok: boolean }> => {
    await trackingService.resolve(shipmentId, eventId, actor());
    return { ok: true };
  },
);

interface TrackingEventStrikeRequest extends TrackingEventRequest {
  // MaxLen counts bytes and a Czech letter takes two: the limit in characters is the service's.
  reason: string & MinLen<1> & MaxLen<2000>;
}

// Takes back what somebody recorded by mistake, with a reason. `customsKept`: a struck "Customs cleared" whose customs
// status stays cleared, as the event did not set it or somebody changed it since.
export const trackingEventStrike = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/events/:eventId/strike" },
  async ({ shipmentId, eventId, reason }: TrackingEventStrikeRequest): Promise<{ ok: boolean; customsKept: boolean }> => {
    const { customsKept } = await trackingService.strike(shipmentId, eventId, reason, actor());
    return { ok: true, customsKept };
  },
);

interface TrackingReadingPreviewRequest {
  shipmentId: string;
  /** What document reading got from the notice. */
  extracted: Record<string, string>;
}

// What a read document says about this shipment, for a person to look over. Nothing is kept yet.
export const trackingReadingPreview = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/reading/preview" },
  async ({ shipmentId, extracted }: TrackingReadingPreviewRequest): Promise<TrackingReadingPreview> => {
    return trackingService.previewReading(shipmentId, actor().companyID, extracted);
  },
);

interface LastFreeDayOfBoxes {
  day: string;
  containerIds: string[];
  /** The carrier's day the boxes had, as the person was shown it ("" for none): another one by now refuses the keeping. */
  replaces?: string;
}

interface TrackingReadingKeepRequest {
  shipmentId: string;
  /** One per container for what happened to the containers, so as many as a shipment may have. */
  facts: KeptFact[] & MaxLen<500>;
  /** The document itself, when it was a file: filed on the shipment as a Carrier notice. */
  file?: KeptFile;
  vesselChange?: TrackingVesselChange;
  /** The last free days it states, each for the boxes chosen. */
  lastFreeDays?: LastFreeDayOfBoxes[] & MaxLen<50>;
}

// Keeps what a person chose of a read document: ATA and ATD wait to be confirmed, the rest goes by the rule.
export const trackingReadingKeep = api(
  { expose: true, auth: true, method: "POST", path: "/shipments/:shipmentId/tracking/reading/keep", bodyLimit: 50 * 1024 * 1024 },
  async ({ shipmentId, facts, file, vesselChange, lastFreeDays }: TrackingReadingKeepRequest): Promise<{ ok: boolean }> => {
    await trackingService.keepReading(shipmentId, actor(), { facts, file, vesselChange, lastFreeDays });
    return { ok: true };
  },
);

// A master job's houses, each with where it stands.
export const masterJobTracking = api(
  { expose: true, auth: true, method: "GET", path: "/master-jobs/:masterJobId/tracking" },
  async ({ masterJobId }: { masterJobId: string }): Promise<{ houses: MasterJobTrackingHouse[] }> => {
    return { houses: await trackingService.masterJobHouses(masterJobId, actor().companyID) };
  },
);

interface TrackingFreeTimeRequest extends FreeTimeInput {
  shipmentId: string;
}

// The free time a booking gives a shipment's boxes.
export const trackingFreeTimeSet = api(
  { expose: true, auth: true, method: "PUT", path: "/shipments/:shipmentId/tracking/free-time" },
  async ({ shipmentId, ...input }: TrackingFreeTimeRequest): Promise<{ ok: boolean }> => {
    await trackingService.setFreeTime(shipmentId, actor(), input);
    return { ok: true };
  },
);
