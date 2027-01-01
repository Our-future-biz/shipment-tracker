import { api, type Query } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { mainSearchInput } from "../../../lib/mainSearch";
import { requireRole } from "../../../lib/rbac";
import type { BoxCostChange, CancelledSailing, SailingCancelResult, BoxUtilization, CoLoadingBoard, CoLoadingSailingItem, SearchCoLoadingItem, SearchMasterJobsRequest, SailingDeparture, SailingEarnings, SailingLog, SailingMasterJob, SailingMessages, SailingMovedResult, SailingMoveResult, SailingStatusResult, SailingTodo, SailingProfit, SailingCopyResult, SailingCustomerNotices, SailingPlanCargo, SailingRemovedShipment, SailingShipmentFacts, ShipmentSailing } from "../interfaces/interfaces";
import { coLoadingDepartureService } from "../services/coLoadingDeparture.service";
import { coLoadingRollService } from "../services/coLoadingRoll.service";
import { coLoadingCancelService } from "../services/coLoadingCancel.service";
import { coLoadingRestService } from "../services/coLoadingRest.service";
import { coLoadingCopyService } from "../services/coLoadingCopy.service";
import { coLoadingLookService } from "../services/coLoadingLook.service";
import { coLoadingLogService } from "../services/coLoadingLog.service";
import { coLoadingMasterJobService } from "../services/coLoadingMasterJob.service";
import { coLoadingMovedService } from "../services/coLoadingMoved.service";
import { coLoadingStatusService } from "../services/coLoadingStatus.service";
import { coLoadingTodoService } from "../services/coLoadingTodo.service";
import { coLoadingNoticesService } from "../services/coLoadingNotices.service";
import { coLoadingSailingService as service } from "../services/coLoadingSailing.service";
import type { MonthAccruals } from "../lib/coLoadingAccruals";
import type { BoxCostBooking, SailingsForQuote, SailingsToLookAt, SailingToSell } from "../interfaces/interfaces";
import type { SailingScreening } from "../lib/coLoadingScreening";

// A Co-Loading service's sailings (lib/coLoadingSailing), for everyone in the company.

// The service's sailings its page shows, the last one made first; the page orders them by departure. Those still to come, on
// the water or with something open are always there, and the last `left` of the others; `older`: how many more there are.
export const coLoadingSailingList = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/sailings" },
  async ({ id, left }: { id: string; left?: Query<number> }): Promise<{ data: CoLoadingSailingItem[]; older: number }> => {
    return service.list(id, getAuthData()!.companyID, left);
  },
);

// One sailing, opened from the service's Sailings list: with the marks the board gives it (its customers still to tell,
// its short-shipped cargo) and its service's direction, so its header says what the board says.
export const coLoadingSailingGet = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id" },
  async ({ id }: { id: string }): Promise<CoLoadingSailingItem> => {
    return service.page(id, getAuthData()!.companyID);
  },
);

// A manager cancels a sailing that will not sail (Council Outlay 19, K14), before it has left: its shipments go to another
// sailing of the service, or - `toSailingId` null - to the waiting list, with one reason. It stays in the record, off the board,
// the schedule and the quotes.
export const coLoadingSailingCancel = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/cancel" },
  async ({ id, reason, toSailingId, copyFacts }: { id: string; reason: string & MaxLen<1200>; toSailingId: string | null; copyFacts?: boolean }): Promise<SailingCancelResult> => {
    return coLoadingCancelService.cancel(id, { reason, toSailingId, copyFacts: copyFacts ?? true }, requireRole("superadmin", "admin", "manager"));
  },
);

// The service's cancelled sailings, the last one first, each with how many customers are still to tell. For everyone; no money.
export const coLoadingCancelledSailings = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/cancelled-sailings" },
  async ({ id }: { id: string }): Promise<{ data: CancelledSailing[] }> => ({ data: await coLoadingCancelService.list(id, getAuthData()!.companyID) }),
);

interface CoLoadingRestRequest {
  id: string;
  shipmentId: string;
  /** "sailing" (with `toSailingId`), "other_way" or "not_coming"; "" takes the word back */
  decision: string & MaxLen<20>;
  toSailingId?: string;
  note?: string & MaxLen<1200>;
  /** When the page showed that it was said last (the row's rest.at), null for an open one: said again since, it is refused */
  seenAt: string | null;
}

// Where the rest of a shipment loaded in part went (Council Outlay 19, W4). For everyone; nothing is counted by it.
export const coLoadingSailingRest = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/shipments/:shipmentId/rest" },
  async ({ id, shipmentId, ...asked }: CoLoadingRestRequest): Promise<void> => {
    await coLoadingRestService.say(id, shipmentId, asked, getAuthData()!);
  },
);

// Box utilization: how full the sailing's box is by volume and by weight, with each linked shipment's part - and,
// where each one's cargo stands in our own warehouse.
export const coLoadingSailingUtilization = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/utilization" },
  async ({ id }: { id: string }): Promise<BoxUtilization> => {
    return service.utilization(id, getAuthData()!.companyID);
  },
);

// The parties the sailing carries and how each stands in sanctions screening (Owl Council 2, C9): each
// counted shipment's Customer, Shipper and Consignee. For everyone: no money.
export const coLoadingSailingScreening = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/screening" },
  async ({ id }: { id: string }): Promise<SailingScreening> => {
    return service.screening(id, getAuthData()!.companyID);
  },
);

// The month-end accrual list (Owl Council 2, F10): the sailings of every service whose box's tax date is
// in the month - an import box by its arrival, an export box by its departure (Test Council S2-Q1) - with
// what of each box is still to accrue, cost by cost and currency by currency. Managers only.
export const coLoadingAccruals = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/accruals" },
  async ({ month }: { month: string & MaxLen<7> }): Promise<MonthAccruals> => {
    return service.accruals(month, requireRole("superadmin", "admin", "manager").companyID);
  },
);

// Earnings: what the sailing's shipments sell for and cost of their own, from their Costs Breakdown.
// For managers and admins only (Council Outlay 13, decision D14).
export const coLoadingSailingEarnings = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/earnings" },
  async ({ id }: { id: string }): Promise<SailingEarnings> => {
    return service.earnings(id, requireRole("superadmin", "admin", "manager").companyID);
  },
);

// The profit of each sailing the list shows (the same `left`), for the list of sailings. Managers and admins only (D19).
export const coLoadingSailingProfits = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/sailing-profits" },
  async ({ id, left }: { id: string; left?: Query<number> }): Promise<{ data: SailingProfit[] }> => {
    return { data: await service.profits(id, requireRole("superadmin", "admin", "manager").companyID, left) };
  },
);

interface BoxCostsRequest {
  id: string;
  /** Which of the sailing's containers: 1 up to its number of containers. */
  containerNo: number;
  /** Its Origin Costs ("origin"), Ocean Freight ("ocean") and Destination Costs ("destination"); no amount = not set. */
  lines: { kind: string; amount: number | null; currency: string; note: string }[] & MaxLen<3>;
  /** The three costs as the dialog showed them when it opened: a save over costs changed since then is refused. */
  expected?: { kind: string; amount: number | null; currency: string; note: string }[] & MaxLen<3>;
  /** "Confirm as they are" (Test Council S2-05): a service's default sent unchanged is written with the person's name too. */
  confirm?: boolean;
  /** Why a figure changes once the sailing has left: refused without it then (owner's decision, 29 Dec 2026). */
  reason?: string & MaxLen<1200>;
}

// Sets one container's box costs: estimates, for managers and admins, also on a closed service (D14, D17).
export const coLoadingSailingBoxCostsSave = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/box-costs" },
  async ({ id, containerNo, lines, expected, confirm, reason }: BoxCostsRequest): Promise<void> => {
    await service.saveBoxCosts(id, containerNo, lines, expected ?? null, requireRole("superadmin", "admin", "manager"), confirm === true, reason ?? "");
  },
);

// Every change of the sailing's box costs, the last one first (D16). Managers and admins.
export const coLoadingSailingBoxCostChanges = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/box-cost-changes" },
  async ({ id }: { id: string }): Promise<{ data: BoxCostChange[] }> => {
    return { data: await service.boxCostChanges(id, requireRole("superadmin", "admin", "manager").companyID) };
  },
);

// A manager checked the box costs after the departure date was moved, and they stay as they are: `departureDate` is the
// date as the screen showed it (YYYY-MM-DD, null for none); refused when it was moved again since.
export const coLoadingSailingCostsChecked = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/costs-checked" },
  async ({ id, departureDate }: { id: string; departureDate: (string & MaxLen<10>) | null }): Promise<void> => {
    await service.costsChecked(id, departureDate, requireRole("superadmin", "admin", "manager"));
  },
);

interface InvoicesInRequest {
  id: string;
  /** The box cost: "origin", "ocean" or "destination". */
  kind: string & MaxLen<20>;
  /** True ticks "All invoices are in"; false takes it back. */
  confirmed: boolean;
  /** What the cost's invoices came to as the person saw them, in each currency: a tick over invoices changed since is refused. */
  invoiced: { currency: string & MaxLen<3>; amount: number }[] & MaxLen<20>;
}

// A manager's "All invoices are in" of one box cost (Review 2 money M2, the owner's answer "Yes, add the tick"): nothing
// more of it is accrued while its invoices stay as they are. Managers and admins, as every figure of the money.
export const coLoadingSailingInvoicesIn = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/invoices-in" },
  async ({ id, kind, confirmed, invoiced }: InvoicesInRequest): Promise<BoxCostBooking> => {
    return service.setInvoicesIn(id, kind, confirmed, invoiced, requireRole("superadmin", "admin", "manager"));
  },
);

// The shipments taken off the sailing, the last one first: who took each off, when and why.
export const coLoadingSailingRemoved = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/removed" },
  async ({ id }: { id: string }): Promise<{ data: SailingRemovedShipment[] }> => {
    return { data: await service.removed(id, getAuthData()!.companyID) };
  },
);

interface CoLoadingSailingLinkRequest {
  id: string;
  /** At most 200 (lib/coLoadingSailing LINK_AT_ONCE_MAX): more is refused, never cut short */
  shipmentIds: string[] & MaxLen<200>;
  /** Why they still go on a sailing that is closed for cargo or at a later stage; asked only then */
  reason?: string & MaxLen<1200>;
  /** On a sailing that has left, needed: the mark they start with, "loaded" or "short_shipped"; a Loaded one takes the day it left as its ATD (Review R1-m5). On one still to come, they start Booked */
  loadState?: string & MaxLen<20>;
  /** With "short_shipped", needed: why, as with a mark (coLoadingSailingLoadStates) */
  shortReason?: string & MaxLen<20>;
  shortNote?: string & MaxLen<1200>;
}

// Links shipments to the sailing (its box), all or none: the service's own (its Service Name), each on
// no sailing yet. Refused while the service is closed; a sailing closed for cargo takes them with a reason,
// and one that has left only with their mark (Test Council S1-07, Review R1-m5). `notes`: what could not be written with it.
export const coLoadingSailingLinkShipments = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/shipments" },
  async ({ id, shipmentIds, reason, loadState, shortReason, shortNote }: CoLoadingSailingLinkRequest): Promise<{ linked: number; notes: string[]; filled: number; differs: string[] }> => {
    return coLoadingRollService.link(id, shipmentIds, getAuthData()!, reason, loadState, undefined, { reason: shortReason, note: shortNote });
  },
);

interface CoLoadingSailingStageRequest {
  id: string;
  stage: string & MaxLen<20>;
  /** On setting it to Departed or a later stage: mark the shipments not yet marked Loaded or Short-shipped as Loaded, in the same turn */
  markLoaded?: boolean;
  /** With markLoaded: how many shipments the dialog showed as not marked - a different count now is refused (Test Council S1-12) */
  unmarked?: number;
  /** On leaving (Departed, Arrived or Devanned from Open or Closed for cargo): the day it left, YYYY-MM-DD, not after today. The sailing's departure date becomes it; unless writeAtd is false it is written to the sailing's Master Job and its loaded shipments (the answer's `atd` says how that went) */
  actualDeparture?: string & MaxLen<10>;
  /** With actualDeparture: false keeps it off the Master Job and the shipments; left out, it is written */
  writeAtd?: boolean;
  /** With actualDeparture: write it over an ATD already recorded that differs; left out, theirs stays and is named (Test Council S1-02) */
  replaceAtd?: boolean;
  /** With actualDeparture: the houses of the Master Job that did not sail in the box to take off it first, as the dialog showed them; any other stays, and while one does (but for a Short-shipped one, which keeps its own dates) the Master Job's ATD is not written (Test Council S1-01, Review R1-M2) */
  leaveMasterJobIds?: string[] & MaxLen<200>;
  /** With actualDeparture: the houses of the Master Job on no sailing that sailed in this box, as the caller says: they get the ATD through the Master Job (Review R1-M2) */
  sailedInBoxIds?: string[] & MaxLen<200>;
  /** On a manager's set-back of a sailing that has left: clear the ATD where it is still its departure date (Test Council S1-08). Such a set-back must send true or false; left out, it is refused (the page did not know the sailing had left) */
  clearAtd?: boolean;
  /** A manager's reason to close it for cargo or let it leave while a party aboard matched in sanctions screening, kept in its record (Test Council S2-Q2) */
  screeningReason?: string & MaxLen<1200>;
  /** With markLoaded: why the shipments with no export MRN it marks are loaded all the same; asked where there are such, kept in its record (Council Outlay 19, C5) */
  noMrnReason?: string & MaxLen<1200>;
  /** As it leaves: the status to set its loaded shipments to, one of the Shipment Status list (Council Outlay 19, K2). Each keeps its own rules; the answer's `statuses` names those it could not be set on. Left out, no status is changed */
  shipmentStatus?: string & MaxLen<120>;
}

// Sets the sailing's stage by hand (Council Outlay 14, C3): open, closed (for cargo), departed, arrived or devanned.
// Refused while the service is closed. The change is kept in the sailing's record of changes. It leaves only once every
// counted shipment is marked Loaded or Short-shipped (markLoaded marks the rest); once it has left, only managers and
// admins set it back (Owl Council 2, L1, C11). With a screening match aboard, closing it or letting it leave is a
// manager's step with a reason (Test Council S2-Q2).
export const coLoadingSailingStage = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/stage" },
  async ({ id, stage, markLoaded, unmarked, actualDeparture, writeAtd, replaceAtd, leaveMasterJobIds, sailedInBoxIds, clearAtd, screeningReason, noMrnReason, shipmentStatus }: CoLoadingSailingStageRequest): Promise<CoLoadingSailingItem> => {
    return coLoadingDepartureService.setStage(id, stage, { markLoaded: markLoaded === true, unmarkedSeen: unmarked, actualDeparture, writeAtd, replaceAtd, leaveMasterJobIds, sailedInBoxIds, clearAtd, screeningReason, noMrnReason, shipmentStatus }, getAuthData()!);
  },
);

interface CoLoadingSailingDepartureRequest {
  id: string;
  /** The day the dialog holds, YYYY-MM-DD; left out, none */
  actualDeparture?: string & MaxLen<10>;
  /** The rest is to be confirmed as loaded, as the stage change would say */
  markLoaded?: boolean;
  /** "Replace" is ticked */
  replaceAtd?: boolean;
  /** The houses the dialog would take off the Master Job first; at most 200, as the stage change takes */
  leaveMasterJobIds?: string[] & MaxLen<200>;
  /** The houses on no sailing the dialog says sailed in this box; at most 200, as the stage change takes */
  sailedInBoxIds?: string[] & MaxLen<200>;
}

// What "Departed" would write, for its dialog (Test Council S1-01, S1-02, S1-04): the Master Job's ATD, its houses that did
// not sail, the ATDs already recorded, those that differ from the day and the shipments the caller may not change - for the
// day, ticks and answers the dialog holds, as the stage change would weigh them (Review R1-m10). For everyone; nothing is written.
export const coLoadingSailingDeparture = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/departure" },
  async ({ id, actualDeparture, markLoaded, replaceAtd, leaveMasterJobIds, sailedInBoxIds }: CoLoadingSailingDepartureRequest): Promise<SailingDeparture> => {
    return coLoadingDepartureService.preview(id, getAuthData()!, { actualDeparture, markLoaded, replaceAtd, leaveMasterJobIds, sailedInBoxIds });
  },
);

interface CoLoadingSailingLoadStatesRequest {
  id: string;
  /** At most 200, each on this sailing: more is refused, never cut short */
  shipmentIds: string[] & MaxLen<200>;
  /** "booked", "in_hub", "loaded" or "short_shipped" */
  state: string & MaxLen<20>;
  /** With "short_shipped": also take them off the sailing's Master Job, where they are on it (Test Council S1-01). Left out while one is on it, the mark is refused: the page did not ask */
  leaveMasterJob?: boolean;
  /** With "short_shipped", needed: why, one of lib/coLoadingAgentRecord SHORT_REASONS, with words of at most 300 characters. The handling agent reads it */
  shortReason?: string & MaxLen<20>;
  shortNote?: string & MaxLen<1200>;
  /** With "loaded" and one shipment: how many of its colli went in, when not all did; null for all */
  loadedColli?: number | null;
  /** With "loaded" on an export sailing: why those with no export MRN are loaded all the same; asked where there are such (Council Outlay 19, C5) */
  noMrnReason?: string & MaxLen<1200>;
}

// Marks where these shipments stand in the sailing's box, all or none (Owl Council 2, L1). Anyone; refused while the service is closed.
// Once it has left, Booked and In hub are a manager's (Test Council S1-06).
export const coLoadingSailingLoadStates = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/load-states" },
  async ({ id, shipmentIds, state, leaveMasterJob, shortReason, shortNote, loadedColli, noMrnReason }: CoLoadingSailingLoadStatesRequest): Promise<{ marked: number; leftMasterJob: number; notes: string[] }> => {
    return coLoadingRollService.mark(id, shipmentIds, state, leaveMasterJob, getAuthData()!, undefined, { reason: shortReason, note: shortNote, loadedColli, noMrnReason });
  },
);

// Takes a shipment off the sailing - with leaveMasterJob, off its Master Job too (Test Council S1-01, S2-06). Refused while
// the service is closed; once the sailing is no longer Open, the reason is asked (Owl Council 2, C11). Kept for pages
// opened before: the reason goes in the address here, so the app now sends one shipment to remove-shipments too, in the body.
export const coLoadingSailingUnlinkShipment = api(
  { expose: true, auth: true, method: "DELETE", path: "/co-loading/sailings/:id/shipments/:shipmentId" },
  async ({ id, shipmentId, reason, leaveMasterJob }: { id: string; shipmentId: string; reason?: string & MaxLen<1200>; leaveMasterJob?: boolean }): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> => {
    return coLoadingRollService.remove(id, [shipmentId], reason, leaveMasterJob === true, getAuthData()!, true);
  },
);

interface CoLoadingSailingDetailsRequest {
  id: string;
  /** How many containers of its type the sailing has: 1 to 20 */
  containerCount: number;
  /** The day cargo must be in the hub by, YYYY-MM-DD, or null for none */
  cutoffDate: string | null;
  /** Its hour, "HH:MM", or "" for the whole day; left out, it stays with its day */
  cutoffTime?: string & MaxLen<5>;
  /** The day the documents must be in by, YYYY-MM-DD, or null for none, and its hour; left out, they stay as they are */
  docsCutoffDate?: string | null;
  docsCutoffTime?: string & MaxLen<5>;
  /** The day the sailing leaves, YYYY-MM-DD, or null for none; left out, it stays as it is */
  departureDate?: string | null;
  /** The vessel's name, or the week it sails ("WEEK 44"); left out, it stays as it is */
  vessel?: string & MaxLen<400>;
  /** Left out, it stays as it is; "" only with a week in vessel */
  voyage?: string & MaxLen<160>;
  /** Port of Loading; left out, it stays as it is */
  pol?: string & MaxLen<200>;
  /** Port of Discharge; left out, it stays as it is */
  pod?: string & MaxLen<200>;
  /** HUB; left out, it stays as it is */
  hub?: string & MaxLen<200>;
  /** "40' HC"; left out, it stays as it is */
  containerType?: string & MaxLen<20>;
  /** The sailing as the form showed it when it opened: a save over a colleague's change since then is refused, nothing written */
  expected?: {
    vessel: string & MaxLen<400>;
    voyage: string & MaxLen<160>;
    pol: string & MaxLen<200>;
    pod: string & MaxLen<200>;
    hub: string & MaxLen<200>;
    containerType: string & MaxLen<20>;
    containerCount: number;
    cutoffDate: string | null;
    departureDate: string | null;
    /** Left out, these are not compared */
    cutoffTime?: string & MaxLen<5>;
    docsCutoffDate?: string | null;
    docsCutoffTime?: string & MaxLen<5>;
    /** The containers it showed with box costs: taking off one that got costs since is refused, nothing written. Left out, it is not judged */
    costedContainers?: number[];
  };
}

// "Edit sailing": its vessel, voyage, ports, HUB and container type, its number of containers, its two cut-offs and its
// departure date (Council Outlay 14, A2). Refused while the service is closed.
export const coLoadingSailingDetails = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id" },
  async ({ id, containerCount, cutoffDate, cutoffTime, docsCutoffDate, docsCutoffTime, departureDate, vessel, voyage, pol, pod, hub, containerType, expected }: CoLoadingSailingDetailsRequest): Promise<{ sailing: CoLoadingSailingItem }> => {
    const facts = Object.fromEntries(Object.entries({ vessel, voyage, pol, pod, hub, containerType }).filter(([, v]) => v !== undefined));
    return { sailing: await service.setDetails(id, { containerCount, cutoffDate, cutoffTime, docsCutoffDate, docsCutoffTime, ...(departureDate !== undefined ? { departureDate } : {}), ...facts }, getAuthData()!, expected ?? null) };
  },
);

// Removes a sailing made by mistake: managers and admins, while it holds no shipment and no box cost (Council Outlay 14, D4).
export const coLoadingSailingRemove = api(
  { expose: true, auth: true, method: "DELETE", path: "/co-loading/sailings/:id" },
  async ({ id }: { id: string }): Promise<void> => {
    await service.remove(id, getAuthData()!);
  },
);

// A shipment's place in Co-Loading, for its own page: the sailing it is on and the ones it could go on. No money.
export const coLoadingShipmentSailing = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/shipments/:shipmentId/sailing" },
  async ({ shipmentId }: { shipmentId: string }): Promise<ShipmentSailing> => {
    return service.ofShipment(shipmentId, getAuthData()!.companyID);
  },
);

interface CoLoadingSailingMoveRequest {
  id: string;
  shipmentId: string;
  /** Another sailing of the same service */
  toSailingId: string;
  /** Why the shipment is left behind here */
  reason: string & MaxLen<1200>;
  /** Also write the new sailing's vessel, voyage, departure and cut-off to the shipment */
  copyFacts?: boolean;
  /** Also take the shipment off the Master Job of the sailing it leaves, where it is on it */
  leaveMasterJob?: boolean;
}

// "Move to another sailing": the shipment leaves this sailing for another of the service, with the reason. With it, when
// asked: the new sailing's vessel and dates onto the shipment, and off the old sailing's Master Job; its Person in Charge
// and Sales Person are told in its chat (Owl Council 2, L4, S2).
export const coLoadingSailingMoveShipment = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/shipments/:shipmentId/move" },
  async ({ id, shipmentId, toSailingId, reason, copyFacts, leaveMasterJob }: CoLoadingSailingMoveRequest): Promise<SailingMoveResult> => {
    return coLoadingRollService.move(id, [shipmentId], toSailingId, reason, { copyFacts: copyFacts === true, leaveMasterJob: leaveMasterJob === true }, getAuthData()!, true);
  },
);

interface CoLoadingSailingMoveSeveralRequest {
  id: string;
  /** At most 200, each on this sailing: more is refused, never cut short */
  shipmentIds: string[] & MaxLen<200>;
  /** Another sailing of the same service */
  toSailingId: string & MaxLen<40>;
  /** Why they are left behind here: needed, at most 300 characters */
  reason: string & MaxLen<1200>;
  /** Also write the new sailing's vessel, voyage, departure and cut-off to the shipments */
  copyFacts?: boolean;
  /** Also take the shipments off the Master Job of the sailing they leave, where they are on it */
  leaveMasterJob?: boolean;
}

// Moves several shipments to another sailing of the service with one reason, all or none (Council Outlay 14, A9), with
// what is asked with it as for one (Owl Council 2, L4, S2).
export const coLoadingSailingMoveShipments = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/move-shipments" },
  async ({ id, shipmentIds, toSailingId, reason, copyFacts, leaveMasterJob }: CoLoadingSailingMoveSeveralRequest): Promise<SailingMoveResult> => {
    return coLoadingRollService.move(id, shipmentIds, toSailingId, reason, { copyFacts: copyFacts === true, leaveMasterJob: leaveMasterJob === true }, getAuthData()!);
  },
);

// Takes several shipments off the sailing, all or none (Council Outlay 14, A9) - with leaveMasterJob, off its Master Job
// too (Test Council S1-01, S2-06). Refused while the service is closed; once the sailing is no longer Open, the reason is
// asked (Owl Council 2, C11).
export const coLoadingSailingUnlinkShipments = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/remove-shipments" },
  async ({ id, shipmentIds, reason, leaveMasterJob }: { id: string; shipmentIds: string[] & MaxLen<200>; reason?: string & MaxLen<1200>; leaveMasterJob?: boolean }): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> => {
    return coLoadingRollService.remove(id, shipmentIds, reason, leaveMasterJob === true, getAuthData()!);
  },
);

interface CoLoadingSailingCreateRequest {
  id: string;
  /** The vessel's name, or the week it sails ("WEEK 44") while the vessel is not known */
  vessel: string & MaxLen<400>;
  /** Needed with a vessel's name; may be left out with a week */
  voyage?: string & MaxLen<160>;
  pol: string & MaxLen<200>;
  pod: string & MaxLen<200>;
  hub: string & MaxLen<200>;
  /** A container type as quotes and shipments name it: "40' HC" */
  containerType: string & MaxLen<20>;
  /** How many containers of that type: 1 to 20; 1 when left out */
  containerCount?: number;
  /** The day cargo must be in the hub by, YYYY-MM-DD; none when left out. Its hour, "HH:MM", or "" for the whole day */
  cutoffDate?: string | null;
  cutoffTime?: string & MaxLen<5>;
  /** The day the documents must be in by, and its hour; none when left out */
  docsCutoffDate?: string | null;
  docsCutoffTime?: string & MaxLen<5>;
  /** The day the sailing leaves, YYYY-MM-DD; none when left out */
  departureDate?: string | null;
}

// "Create new sailing" on the service's page. Refused while the service is closed.
export const coLoadingSailingCreate = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/sailings" },
  async ({ id, ...input }: CoLoadingSailingCreateRequest): Promise<{ sailing: CoLoadingSailingItem }> => {
    return { sailing: await service.create(id, input, getAuthData()!) };
  },
);

interface CoLoadingSailingsCreateRequest {
  id: string;
  /** The sailings, at most 12, each with its departure date */
  sailings: Omit<CoLoadingSailingCreateRequest, "id">[];
}

// "Create several" on the service's page (Council Outlay 19, K9): all or none, without those the service has already. For
// whoever creates one. Refused while the service is closed.
export const coLoadingSailingsCreate = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/sailings/several" },
  async ({ id, sailings }: CoLoadingSailingsCreateRequest): Promise<{ created: CoLoadingSailingItem[]; skipped: number }> => {
    return service.createSeveral(id, sailings, getAuthData()!);
  },
);

/** How many sailings a quote shows. */
const ON_A_QUOTE = 3;

// What a Sea LCL quote shows of its Co-Loading service while it is open, read again without saving the quote (Council
// Outlay 19, S6-S8): the next sailings, the one it names, and the least a shipment should earn. No box costs, no profit.
export const coLoadingSailingsForQuote = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/next-sailings" },
  async ({ id, sailing }: { id: string; sailing?: Query<string> }): Promise<SailingsForQuote> => {
    return service.forQuote(id, sailing, getAuthData()!.companyID, ON_A_QUOTE);
  },
);

// The LCL space there is to sell, for the card on Sales' Quotes page (Council Outlay 19, S8).
export const coLoadingFreeSpace = api({ expose: true, auth: true, method: "GET", path: "/co-loading/free-space" }, async (): Promise<{ data: SailingToSell[] }> => {
  return { data: await service.freeSpace(getAuthData()!.companyID) };
});

// The board of all services: their sailings still to come and the shipments waiting for a box (Council Outlay 14, A6). No money.
export const coLoadingBoard = api({ expose: true, auth: true, method: "GET", path: "/co-loading/board" }, async (): Promise<CoLoadingBoard> => {
  return service.board(getAuthData()!.companyID);
});

/** The bell: the sailings with a red mark on the board, for managers and the coordinators of their services; none for anyone else. No money. */
export const coLoadingToLookAt = api({ expose: true, auth: true, method: "GET", path: "/co-loading/to-look-at" }, async (): Promise<SailingsToLookAt> => {
  return coLoadingLookService.forBell(getAuthData()!);
});

// The profit of the board's sailings. Managers and admins.
export const coLoadingBoardProfits = api({ expose: true, auth: true, method: "GET", path: "/co-loading/board/profits" }, async (): Promise<{ data: SailingProfit[] }> => {
  return { data: await service.boardProfits(requireRole("superadmin", "admin", "manager").companyID) };
});

// The main search (the top bar) in Co-Loading: services and sailings. Fewer than 2 characters give nothing.
export const searchCoLoading = api(
  { expose: true, auth: true, method: "GET", path: "/search/co-loading" },
  async (req: SearchMasterJobsRequest): Promise<{ items: SearchCoLoadingItem[]; total: number }> => {
    const input = mainSearchInput(req.q, req.limit);
    if (!input) return { items: [], total: 0 };
    const auth = getAuthData()!;
    return service.searchMain(auth.companyID, auth.role, input.q, input.limit);
  },
);

// The sailing's shipments beside its facts: what "Copy to linked shipments" would change, and the ports that differ (Council Outlay 14, A3).
export const coLoadingSailingShipmentFacts = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/shipment-facts" },
  async ({ id }: { id: string }): Promise<{ data: SailingShipmentFacts[] }> => {
    return { data: await coLoadingCopyService.facts(id, getAuthData()!.companyID) };
  },
);

// "Copy to linked shipments": the sailing's vessel, voyage, departure (ETD), cut-off (Closing Date) and the ETA worked out written to the shipments
// picked. Each through its own rules: one that refuses is named. Refused while the service is closed.
export const coLoadingSailingCopyToShipments = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/copy-to-shipments" },
  async ({ id, shipmentIds }: { id: string; shipmentIds: string[] & MaxLen<200> }): Promise<SailingCopyResult> => {
    return coLoadingCopyService.copy(id, shipmentIds, getAuthData()!);
  },
);

interface CoLoadingSailingMovedRequest {
  id: string;
  /** The shipments of no Master Job to write the sailing's facts to; may be none when the Master Job is changed */
  shipmentIds: string[] & MaxLen<200>;
  /** Change the sailing's Master Job too: the differences as the dialog showed them, others by now are refused (coLoadingSailingMasterJobFacts) */
  masterJob?: { field: string & MaxLen<30>; old: string & MaxLen<400>; next: string & MaxLen<400> }[] & MaxLen<10>;
  /** Write a line in the chat of each shipment that was changed, to its Person in Charge and Sales Person */
  chat?: boolean;
}

// "The sailing moved" (Council Outlay 19, K1): its new vessel and dates on its Master Job, its shipments and in their chats, in one
// step. Each through its own rules: what refuses is named, the rest is done. Refused while the service is closed.
export const coLoadingSailingMoved = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/moved" },
  async ({ id, shipmentIds, masterJob, chat }: CoLoadingSailingMovedRequest): Promise<SailingMovedResult> => {
    return coLoadingMovedService.carry(id, { shipmentIds, masterJob, chat: chat === true }, getAuthData()!);
  },
);

// Sets one status on several shipments of the sailing (Council Outlay 19, K2): each through its own rules, one that refuses is
// named. Not Cancelled. Refused while the service is closed.
export const coLoadingSailingShipmentStatus = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/shipment-status" },
  async ({ id, shipmentIds, status }: { id: string; shipmentIds: string[] & MaxLen<200>; status: string & MaxLen<120> }): Promise<SailingStatusResult> => {
    return coLoadingStatusService.set(id, shipmentIds, status, getAuthData()!);
  },
);

// What is to be put right by hand on the sailing (Council Outlay 19, T2): what its steps could not write; the open ones, then the last ticked. For everyone.
export const coLoadingSailingTodos = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/to-do" },
  async ({ id }: { id: string }): Promise<{ data: SailingTodo[] }> => ({ data: await coLoadingTodoService.list(id, getAuthData()!.companyID) }),
);

// Ticks one of them done, or opens it again; the list as it is then.
export const coLoadingSailingTodoDone = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/to-do/:todoId" },
  async ({ id, todoId, done }: { id: string; todoId: string; done: boolean }): Promise<{ data: SailingTodo[] }> => ({ data: await coLoadingTodoService.setDone(id, todoId, done, getAuthData()!) }),
);

// The sailing's box as the Loading Planner takes it: its shipments' cargo lines, by job number (Council Outlay 14, C1).
export const coLoadingSailingPlanCargo = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/plan-cargo" },
  async ({ id }: { id: string }): Promise<SailingPlanCargo> => {
    return service.planCargo(id, getAuthData()!.companyID);
  },
);

// Internal only (the Loading Planner, before it saves a plan linked to a sailing and when it opens one): whether the
// sailing exists in the caller's company, what it is called now (null: it does not), and - withCargo, for a plan being
// opened - its box's cargo as "Plan this box" takes it, to judge the plan's cargo by. Company from the caller's auth.
export const _internalSailingRef = api(
  { expose: false, auth: true, method: "POST", path: "/internal/co-loading/sailing-ref" },
  async ({ sailingId, withCargo }: { sailingId: string; withCargo?: boolean }): Promise<{ reference: string | null; cargo?: SailingPlanCargo }> => {
    const companyId = getAuthData()!.companyID;
    const reference = await service.referenceOf(sailingId, companyId);
    return reference !== null && withCargo ? { reference, cargo: await service.planCargo(sailingId, companyId) } : { reference };
  },
);

// A sailing's checklist, hand-over note and history (Council Outlay 14, C5). For everyone; no money.
export const coLoadingSailingLog = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/log" },
  async ({ id }: { id: string }): Promise<SailingLog> => {
    return coLoadingLogService.log(id, getAuthData()!.companyID);
  },
);

// Ticks or unticks a step of the sailing's checklist. Refused while the service is closed.
export const coLoadingSailingTick = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/checklist" },
  async ({ id, step, done }: { id: string; step: string & MaxLen<200>; done: boolean }): Promise<SailingLog> => {
    return coLoadingLogService.setTick(id, step, done, getAuthData()!);
  },
);

interface SailingNoteRequest {
  id: string;
  /** The note to keep; "" clears it */
  note: string & MaxLen<8000>;
  /** The note as the screen showed it: a save over a note a colleague changed since then is refused (aborted), nothing written */
  expected?: string & MaxLen<8000>;
}

// Writes the sailing's hand-over note; "" clears it. Refused while the service is closed.
export const coLoadingSailingNote = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/sailings/:id/note" },
  async ({ id, note, expected }: SailingNoteRequest): Promise<SailingLog> => {
    return coLoadingLogService.setNote(id, note, expected ?? null, getAuthData()!);
  },
);

// A sailing's customer notices (Council Outlay 14, C6): who was told the cargo sailed, was rolled or left behind, or that its dates moved. For everyone.
export const coLoadingSailingNotices = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/customer-notices" },
  async ({ id }: { id: string }): Promise<SailingCustomerNotices> => {
    return coLoadingNoticesService.list(id, getAuthData()!.companyID);
  },
);

interface SailingNoticesRecordRequest {
  id: string;
  /** "sailed", "rolled", "left_behind", "dates_changed" or "booking_confirmed" */
  kind: string & MaxLen<20>;
  shipmentIds: string[] & MaxLen<200>;
  /** How they were told: "email", "phone" or "other" */
  channel: string & MaxLen<10>;
  note?: string & MaxLen<2000>; // bytes; the service counts the characters
  /** What the list showed of each ticked shipment (its row's told.at and movedAt): a customer told, or a shipment moved on, since then refuses the recording. Left out: nothing is asked. */
  seen?: { shipmentId: string; toldAt?: string; movedAt?: string }[] & MaxLen<200>;
  /** Who the message of a shipment went to, "customer" or "consignee", and the ETA it gave (YYYY-MM-DD). Left out: the customer, and the shipment's own ETA. */
  told?: { shipmentId: string; party: string; eta?: string }[] & MaxLen<200>;
}

// What the messages to the customers of these shipments are written from (Council Outlay 19, S3, S4): who each goes to, the
// language, the contact and the sailing's dates. Writes and sends nothing. For everyone; no money.
export const coLoadingSailingMessages = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/customer-messages" },
  async ({ id, kind, shipmentIds }: { id: string; kind: string & MaxLen<20>; shipmentIds: string[] & MaxLen<200> }): Promise<SailingMessages> => {
    return coLoadingNoticesService.messages(id, kind, shipmentIds, getAuthData()!.companyID);
  },
);

// Records that these shipments' customers were told, one customer notice on each shipment. The app sends nothing: it keeps the user's word.
export const coLoadingSailingNoticesRecord = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/customer-notices" },
  async ({ id, ...input }: SailingNoticesRecordRequest): Promise<SailingCustomerNotices> => {
    return coLoadingNoticesService.record(id, input, getAuthData()!);
  },
);

// The sailing's Master Job (Council Outlay 14, C2): its Master B/L, containers and seals, and where each of the sailing's shipments
// stands beside it - with, on an export sailing, the VGM the warehouse sent. For everyone.
export const coLoadingSailingMasterJob = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/sailings/:id/master-job" },
  async ({ id }: { id: string }): Promise<SailingMasterJob> => {
    return coLoadingMasterJobService.get(id, getAuthData()!.companyID);
  },
);

// "Create master job" from the sailing with these of its shipments, or - with mczNumber - links an existing one. One Master Job per sailing.
export const coLoadingSailingMasterJobSet = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/master-job" },
  async ({ id, shipmentIds, mczNumber, shortShippedConfirmed }: { id: string; shipmentIds?: string[] & MaxLen<200>; mczNumber?: string & MaxLen<40>; shortShippedConfirmed?: boolean }): Promise<SailingMasterJob> => {
    return mczNumber ? coLoadingMasterJobService.link(id, mczNumber, getAuthData()!) : coLoadingMasterJobService.create(id, shipmentIds ?? [], getAuthData()!, shortShippedConfirmed === true);
  },
);

// Puts more of the sailing's shipments on its Master Job, by the Master Job's own rules. One marked Short-shipped is refused
// without `shortShippedConfirmed`; `masterJobId`, the one the card showed: with another one by now nothing is put on (aborted).
export const coLoadingSailingMasterJobShipments = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/master-job/shipments" },
  async ({ id, shipmentIds, shortShippedConfirmed, masterJobId }: { id: string; shipmentIds: string[] & MaxLen<200>; shortShippedConfirmed?: boolean; masterJobId?: string }): Promise<SailingMasterJob> => {
    return coLoadingMasterJobService.putOn(id, shipmentIds, getAuthData()!, shortShippedConfirmed === true, masterJobId);
  },
);

interface SailingMasterJobFactsRequest {
  id: string;
  /** The differences the person confirmed, as the sailing's Master Job read gave them: others by now are refused (aborted), nothing saved */
  changes: { field: string & MaxLen<40>; old: string & MaxLen<400>; next: string & MaxLen<400> }[] & MaxLen<10>;
}

// Writes the sailing's vessel, voyage, departure (ETD) and cut-off (Closing Date) onto its Master Job and, by the Master Job's own
// save, onto the shipments on it - once a person confirmed the differences. Refused while the service is closed.
export const coLoadingSailingMasterJobFacts = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/master-job/facts" },
  async ({ id, changes }: SailingMasterJobFactsRequest): Promise<SailingMasterJob> => {
    return coLoadingMasterJobService.copyFacts(id, changes, getAuthData()!);
  },
);

// Takes the Master Job off the sailing; the Master Job and its shipments stay as they are. `masterJobId`, the one the card
// showed: another one by now stays (aborted).
export const coLoadingSailingMasterJobUnlink = api(
  { expose: true, auth: true, method: "DELETE", path: "/co-loading/sailings/:id/master-job" },
  async ({ id, masterJobId }: { id: string; masterJobId?: Query<string> }): Promise<SailingMasterJob> => {
    return coLoadingMasterJobService.unlink(id, getAuthData()!, masterJobId);
  },
);
