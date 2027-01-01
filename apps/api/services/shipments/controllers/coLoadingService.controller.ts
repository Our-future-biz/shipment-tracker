import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import type { ChecklistDue, CoLoadingHistoryEntry, CoLoadingServiceItem, CoLoadingSettings, ServiceMoney, ServiceTrend } from "../interfaces/interfaces";
import type { FillerCalled, ServiceFillers } from "../lib/coLoadingFillers";
import type { ServiceMonths } from "../lib/coLoadingMonths";
import { coLoadingFillerCallService } from "../services/coLoadingFillerCall.service";
import { coLoadingSailingService } from "../services/coLoadingSailing.service";
import { coLoadingServiceService as service } from "../services/coLoadingService.service";

// Co-Loading's services (lib/coLoadingService). Everyone in the company works in them; managers
// and higher make them (New Service), close and reopen them (CO_LOADING_MANAGER_ROLES).
const managers = () => requireRole("superadmin", "admin", "manager");

// The company's services, the oldest first: the module's tiles. Closed ones for managers only.
export const coLoadingServiceList = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services" },
  async (): Promise<{ data: CoLoadingServiceItem[] }> => {
    const { companyID, role } = getAuthData()!;
    return { data: await service.list(companyID, role) };
  },
);

export const coLoadingServiceGet = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id" },
  async ({ id }: { id: string }): Promise<CoLoadingServiceItem> => {
    return service.page(id, getAuthData()!.companyID);
  },
);

interface CoLoadingServiceCreateRequest {
  name: string & MaxLen<200>;
  /** A shipment's Service Name: ISHA | Domestic */
  serviceName: string & MaxLen<50>;
  /** weekly | bi_weekly | ad_hoc */
  frequency: string & MaxLen<20>;
  /** import | export */
  direction: string & MaxLen<20>;
  /** sea_lcl | sea_fcl | air | rail | road */
  mode: string & MaxLen<20>;
  origin?: string & MaxLen<200>;
  destination?: string & MaxLen<200>;
  note?: string & MaxLen<4000>;
}

// A new service, with New Service, by a manager. A name the company has already is refused.
export const coLoadingServiceCreate = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services" },
  async (req: CoLoadingServiceCreateRequest): Promise<{ service: CoLoadingServiceItem }> => {
    return { service: await service.create(req, managers()) };
  },
);

interface CoLoadingServiceUpdateRequest extends CoLoadingServiceCreateRequest {
  id: string;
  /** The service as the form showed it when it opened: a save over a colleague's change since then is refused, nothing written */
  expected?: CoLoadingServiceCreateRequest;
}

// A manager edits a service after it was made: its name, frequency, origin, destination and note, and,
// while it has no sailings, its Service Name, direction and mode. Checked as a new one is.
export const coLoadingServiceUpdate = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id" },
  async ({ id, expected, ...req }: CoLoadingServiceUpdateRequest): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.update(id, req, actor.companyID, expected, actor.userID) };
  },
);

// The company's Co-Loading settings: the share of a box's inside volume planned with. Read by everyone.
export const coLoadingSettingsGet = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/settings" },
  async (): Promise<CoLoadingSettings> => {
    const { companyID, role } = getAuthData()!;
    return service.settings(companyID, role);
  },
);

// Who changed the settings, what and when, the latest first. For everyone, as the settings are.
export const coLoadingSettingsHistory = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/settings/history" },
  async (): Promise<{ data: CoLoadingHistoryEntry[] }> => {
    return { data: await service.settingsHistory(getAuthData()!.companyID) };
  },
);

// Who closed, reopened or edited the service, or removed a sailing from it, and when, the latest first. For everyone.
export const coLoadingServiceHistory = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/history" },
  async ({ id }: { id: string }): Promise<{ data: CoLoadingHistoryEntry[] }> => {
    const { companyID, role } = getAuthData()!;
    return { data: await service.history(id, companyID, role) };
  },
);

// A manager sets the planning share (50 to 100 percent); the boxes still to come, and those that have not left, are measured by it.
// `expected`, here and on every save below: what the dialog showed when it opened; a save over a colleague's change since then is refused.
export const coLoadingSettingsSet = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/settings" },
  async ({ planningVolumePct, expected }: { planningVolumePct: number; expected?: number }): Promise<CoLoadingSettings> => {
    return coLoadingSailingService.savePlanningPct(planningVolumePct, managers(), expected);
  },
);

// A manager sets the steps of the sailings' checklist, for "import" or for "export" services (at most 15 steps of 60 characters:
// said in words by cleanChecklist; the wider limits here only stop a flood). `due`: the day each step is due by (Council Outlay 19, K13);
// left out, the days stay as they are.
export const coLoadingSettingsChecklist = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/settings/checklist" },
  async ({ direction, steps, expected, due, expectedDue }: { direction: string & MaxLen<10>; steps: (string & MaxLen<2000>)[] & MaxLen<500>; expected?: (string & MaxLen<2000>)[] & MaxLen<500>; due?: ChecklistDue[] & MaxLen<100>; expectedDue?: ChecklistDue[] & MaxLen<100> }): Promise<CoLoadingSettings> => {
    return service.saveChecklist(direction, steps, managers(), expected, due, expectedDue);
  },
);

// A manager sets the day the waiting lists count from, YYYY-MM-DD, or clears it with null (Owl Council 2, L3).
export const coLoadingSettingsWaitingFrom = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/settings/waiting-from" },
  async ({ waitingFrom, expected }: { waitingFrom: (string & MaxLen<10>) | null; expected?: (string & MaxLen<10>) | null }): Promise<CoLoadingSettings> => {
    return service.saveWaitingFrom(waitingFrom, managers(), expected);
  },
);

// A manager sets how many days a clear sanctions screening counts for in Co-Loading, 30 to 365 (Council Outlay 19, C8).
export const coLoadingSettingsScreeningDays = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/settings/screening-days" },
  async ({ days, expected }: { days: number; expected?: number }): Promise<CoLoadingSettings> => {
    return service.saveScreeningDays(days, managers(), expected);
  },
);

// A service's money settings (Council Outlay 14, B4): the box costs a new sailing starts with, and the minimum earning per W/M. Managers only.
export const coLoadingServiceMoney = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/money" },
  async ({ id }: { id: string }): Promise<ServiceMoney> => {
    return service.money(id, managers().companyID);
  },
);

type BoxCostLines = { kind: string & MaxLen<20>; amount: number | null; currency: string & MaxLen<20>; note: string & MaxLen<800> }[] & MaxLen<3>;

interface ServiceMoneyRequest {
  id: string;
  /** One container's Origin Costs, Ocean Freight and Destination Costs; null for none. A currency that is no three letters is refused in words (checkBoxCosts), not by its length here */
  defaultBoxCosts: BoxCostLines | null;
  /** In EUR per W/M; null for none */
  minEarningPerWm: number | null;
  /** The settings as the dialog showed them */
  expected?: { defaultBoxCosts: BoxCostLines | null; minEarningPerWm: number | null };
}

// A manager sets them. Sailings that exist keep their own box costs.
export const coLoadingServiceMoneySet = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/money" },
  async ({ id, defaultBoxCosts, minEarningPerWm, expected }: ServiceMoneyRequest): Promise<ServiceMoney> => {
    const actor = managers();
    return service.saveMoney(id, { defaultBoxCosts, minEarningPerWm }, actor.companyID, actor.userID, expected);
  },
);

// The service's trend (Council Outlay 14, B5): its last sailings that have left, how full, what they made, whether they covered their box. Managers only.
export const coLoadingServiceTrend = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/trend" },
  async ({ id }: { id: string }): Promise<ServiceTrend> => {
    return coLoadingSailingService.trend(id, managers().companyID);
  },
);

// The service month by month (Owl Council 2, M4): boxes sailed, average fill, profit per box, shipments
// rolled, customers told, over the last twelve months. Managers only, as its money.
export const coLoadingServiceMonths = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/months" },
  async ({ id }: { id: string }): Promise<ServiceMonths> => {
    return coLoadingSailingService.months(id, managers().companyID);
  },
);

// Who fills the service's box, and who is missing (Owl Council 2, S12): its customers by W/M over its
// last eight sailings that left, and those not seen for four weeks, as a call list. No money.
export const coLoadingServiceFillers = api(
  { expose: true, auth: true, method: "GET", path: "/co-loading/services/:id/fillers" },
  async ({ id }: { id: string }): Promise<ServiceFillers> => {
    return coLoadingSailingService.fillers(id, getAuthData()!.companyID);
  },
);

// Somebody called a customer of the service who was not seen for four weeks (Council Outlay 19, S9): kept beside their name
// until they book again, and written to the customer's Communication log. For everyone.
export const coLoadingServiceFillerCalled = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/fillers/called" },
  async ({ id, customerId, note }: { id: string; customerId: string & MaxLen<36>; note?: string & MaxLen<4000> }): Promise<FillerCalled> => {
    return coLoadingFillerCallService.called(id, { customerId, note: note ?? "" }, getAuthData()!);
  },
);

// A manager sets the service's days at sea and days to the hub (Owl Council 2, S7): every sailing then
// shows its ETA at the port and the day its cargo is available at the hub. Null takes one off.
export const coLoadingServiceTransit = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/transit" },
  async ({ id, transitDays, hubDays, expected }: { id: string; transitDays: number | null; hubDays: number | null; expected?: { transitDays: number | null; hubDays: number | null } }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.setTransit(id, transitDays, hubDays, actor.companyID, expected, actor.userID) };
  },
);

// A manager sets where customers bring their cargo for the service (Council Outlay 19, S4), as booking confirmations give it; "" takes it off.
export const coLoadingServiceDeliverTo = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/deliver-to" },
  async ({ id, deliverTo, expected }: { id: string; deliverTo: string & MaxLen<4000>; expected?: string & MaxLen<4000> }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.setDeliverTo(id, deliverTo, actor.companyID, expected, actor.userID) };
  },
);

// A manager sets a lower cargo weight for the service's inland leg, or takes it off (null).
export const coLoadingServiceInlandWeight = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/inland-weight" },
  async ({ id, inlandWeightKg, expected }: { id: string; inlandWeightKg: number | null; expected?: number | null }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await coLoadingSailingService.setInlandWeight(id, inlandWeightKg, actor.companyID, expected, actor.userID) };
  },
);

// A manager names the service's handling agent (a company with the Handling agent role in the Customer Database), or takes it off (null).
// `despiteCargo`: the shipments still with the one named now leave its list, as the dialog said.
export const coLoadingServiceHandlingAgent = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/handling-agent" },
  async ({ id, handlingAgentId, expected, despiteCargo }: { id: string; handlingAgentId: (string & MaxLen<36>) | null; expected?: (string & MaxLen<36>) | null; despiteCargo?: boolean }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.setHandlingAgent(id, handlingAgentId, actor.companyID, expected, actor.userID, despiteCargo) };
  },
);

// A manager names who hears in the bell what the service's handling agent does and asks; with none, the managers do.
export const coLoadingServiceCoordinators = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/coordinators" },
  async ({ id, coordinatorIds, expected }: { id: string; coordinatorIds: (string & MaxLen<36>)[] & MaxLen<20>; expected?: (string & MaxLen<36>)[] & MaxLen<20> }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.setCoordinators(id, coordinatorIds, actor.companyID, expected, actor.userID) };
  },
);

// A manager says whether the agent of an export service sees every shipment of a box by name, once it is closed for cargo.
export const coLoadingServiceAgentManifest = api(
  { expose: true, auth: true, method: "PUT", path: "/co-loading/services/:id/agent-manifest" },
  async ({ id, on, expected }: { id: string; on: boolean; expected?: boolean }): Promise<{ service: CoLoadingServiceItem }> => {
    const actor = managers();
    return { service: await service.setAgentManifest(id, on, actor.companyID, expected, actor.userID) };
  },
);

// A manager closes a service: its tile is hidden from users, nothing new goes in until it is reopened.
export const coLoadingServiceClose = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/close" },
  async ({ id }: { id: string }): Promise<{ service: CoLoadingServiceItem }> => {
    return { service: await service.close(id, managers()) };
  },
);

// A manager reopens a closed service.
export const coLoadingServiceReopen = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/services/:id/reopen" },
  async ({ id }: { id: string }): Promise<{ service: CoLoadingServiceItem }> => {
    return { service: await service.reopen(id, managers()) };
  },
);
