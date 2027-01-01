import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { isUniqueViolation } from "../../../lib/db/errors";
import { SCREENING_VALID_DAYS } from "../../../lib/screening";
import { isUuid } from "../../../lib/uuid";
import type { ChecklistDue, CoLoadingHistoryEntry, CoLoadingServiceItem, CoLoadingSettings, ServiceMoney } from "../interfaces/interfaces";
import { changeText, MONEY_KIND, type ChangedBy } from "../lib/coLoadingChange";
import { cleanServiceMoney, moneyOfRow, type ServiceMoneyInput } from "../lib/coLoadingServiceMoney";
import { ChangedMeanwhile, changedMeanwhileWords, serviceDiffers, type MoneyShown, type TransitShown } from "../lib/coLoadingMeanwhile";
import { cleanDue, dueFor } from "../lib/coLoadingChecklistDue";
import { checklistFor, cleanChecklist, isChecklistDirection } from "../lib/coLoadingLog";
import { coordinatorsProblem } from "../lib/coLoadingAgentRecord";
import { stillWithAgentRefusal } from "../lib/coLoadingAgentQueue";
import { bookingsWaitRefusal } from "../lib/coLoadingSailing";
import { cleanDeliverTo, DEFAULT_PLANNING_VOLUME_PCT, deliverToProblem, inlandWeightProblem, planningPctProblem, screeningDaysProblem, transitProblem, waitingFromProblem } from "../lib/coLoadingSettings";
import { coLoadingChangeRepository } from "../repositories/coLoadingChange.repository";
import { coLoadingSettingRepository } from "../repositories/coLoadingSetting.repository";
import { SERVICE_RUN_LOCKED, canManageServices, checkServiceInput, closedServiceError, sameLaneError, sameLaneService, serviceEditProblem, serviceRunChanges, servicesSeenBy, type CoLoadingServiceInput, type ServiceLane } from "../lib/coLoadingService";
import { userNameOf } from "../lib/userName";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository as repo } from "../repositories/coLoadingService.repository";
import type { CoLoadingChangeRecord } from "../schemas/coLoadingChange.schema";
import type { CoLoadingServiceRecord } from "../schemas/coLoadingService.schema";

const toItem = (r: CoLoadingServiceRecord): CoLoadingServiceItem => ({
  id: r.id,
  name: r.name,
  serviceName: r.serviceName,
  frequency: r.frequency,
  direction: r.direction,
  mode: r.mode,
  origin: r.origin,
  destination: r.destination,
  note: r.note,
  createdByName: r.createdByName,
  createdAt: r.createdAt.toISOString(),
  closedAt: r.closedAt?.toISOString() ?? null,
  closedByName: r.closedByName,
  inlandWeightKg: r.inlandWeightKg,
  transitDays: r.transitDays,
  hubDays: r.hubDays,
  deliverTo: r.deliverTo,
  handlingAgentId: r.handlingAgentId,
  coordinatorIds: r.coordinatorIds,
  agentManifest: r.agentManifest,
});

const AGENT_NOT_FOUND = "The handling agent must be a company of the Customer Database with the Handling agent role";
const DATABASE_NOT_READ = "The Customer Database could not be read just now - try again in a moment";

/** What a save writes, or its refusal in words when somebody changed `what` since the dialog showed it (lib/coLoadingMeanwhile). */
const unlessChanged = async <T>(what: string, write: Promise<T>): Promise<T> => {
  try {
    return await write;
  } catch (err) {
    if (err instanceof ChangedMeanwhile) throw APIError.failedPrecondition(changedMeanwhileWords(what, err.by));
    throw err;
  }
};

/** Refuses while agents' bookings wait on the service's sailings: judged under the service's lock (repo). */
const requireNoneWaiting = (waiting: number): void => {
  const refusal = bookingsWaitRefusal("This service", waiting);
  if (refusal) throw APIError.failedPrecondition(refusal);
};

/** Refuses while shipments are still with the agent, unless whoever changes it has agreed to that. */
const requireNoneWithAgent = (jobs: string[]): void => {
  const refusal = stillWithAgentRefusal(jobs);
  if (refusal) throw APIError.failedPrecondition(refusal);
};

type KeptRow = Pick<CoLoadingChangeRecord, "id" | "kind" | "oldValue" | "newValue" | "changedAt" | "changedByName">;
const toEntry = (c: KeptRow): CoLoadingHistoryEntry => ({ id: c.id, at: c.changedAt.toISOString(), by: c.changedByName, text: changeText(c) });

/** Who makes a change, as the history names them. */
const whoIs = async (userId?: string): Promise<ChangedBy> => ({ id: userId ?? null, name: userId ? await userNameOf(userId) : "" });

// Co-Loading's services: listed as the module's tiles, made with New Service, closed and
// reopened by managers (the controller lets only them do it). A closed service's tile is hidden from
// users; it stays in the app and is open again once reopened.
class CoLoadingServiceService {
  /**
   * The company's services. Every one is made by a manager with New Service; none is made by the app.
   * An open one that shares its lane with another open one - made before the lane rule, or by two
   * managers at the same moment - names the other (Test Council S1-13): both would count and offer
   * the same shipments, so a manager closes one.
   */
  async list(companyId: string, role: string): Promise<CoLoadingServiceItem[]> {
    const rows = await repo.list(companyId);
    return servicesSeenBy(rows, role).map((r) => {
      const clash = r.closedAt === null ? sameLaneService(rows, r, r.id) : null;
      return clash ? { ...toItem(r), sameLaneAs: clash.name } : toItem(r);
    });
  }

  // A closed service still opens from a link anyone has, saying it is closed: it stays in the app.
  async get(id: string, companyId: string): Promise<CoLoadingServiceItem> {
    return toItem(await this.row(id, companyId));
  }

  /** The service for its own page: with how much of its agent waits, which the bell tells its coordinators only. */
  async page(id: string, companyId: string): Promise<CoLoadingServiceItem> {
    const row = await this.row(id, companyId);
    return { ...toItem(row), agentWaiting: await repo.waitingOn(row.id, companyId) };
  }

  private async row(id: string, companyId: string): Promise<CoLoadingServiceRecord> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Service not found");
    return row;
  }

  /** The least a shipment should earn per W/M after its own costs, in EUR, by service; those with none set are left out. Shown to sales too (Council Outlay 19, D18). */
  async minEarnings(companyId: string): Promise<Map<string, number>> {
    return new Map((await repo.list(companyId)).flatMap((s) => (s.minEarningPerWm == null ? [] : [[s.id, Number(s.minEarningPerWm)] as const])));
  }

  /** The share of a box's inside volume the company plans with, in whole percent. */
  async planningVolumePct(companyId: string): Promise<number> {
    return (await coLoadingSettingRepository.get(companyId))?.planningVolumePct ?? DEFAULT_PLANNING_VOLUME_PCT;
  }

  /** The company's settings: read by everyone, changed by managers. */
  async settings(companyId: string, role: string): Promise<CoLoadingSettings> {
    const row = await coLoadingSettingRepository.get(companyId);
    return {
      planningVolumePct: row?.planningVolumePct ?? DEFAULT_PLANNING_VOLUME_PCT,
      // A row made only to keep a checklist still plans with the starting figure.
      changed: row !== null && row.planningVolumePct !== DEFAULT_PLANNING_VOLUME_PCT,
      canEdit: canManageServices(role),
      checklistImport: checklistFor(row, "import"),
      checklistExport: checklistFor(row, "export"),
      checklistImportDue: dueFor(row, "import", checklistFor(row, "import")),
      checklistExportDue: dueFor(row, "export", checklistFor(row, "export")),
      waitingFrom: row?.waitingFrom ?? null,
      screeningValidDays: row?.screeningValidDays ?? SCREENING_VALID_DAYS,
    };
  }

  /**
   * A manager sets the day the waiting lists count from, or clears it (null) (Owl Council 2, L3): the
   * day Co-Loading started to be worked. Shipments made before it wait for no box; they can still
   * be linked by hand. `expected`: the day the dialog showed.
   */
  async saveWaitingFrom(waitingFrom: string | null, actor: { userID: string; companyID: string; role: string }, expected?: string | null): Promise<CoLoadingSettings> {
    // A day that exists: 2026-02-31 would reach the database as an error, not this sentence.
    if (waitingFrom !== null && !isRealYmd(waitingFrom)) throw APIError.invalidArgument("The day the waiting lists count from is not a date.");
    const problem = waitingFrom === null ? null : waitingFromProblem(waitingFrom, businessDay(new Date()));
    if (problem) throw APIError.invalidArgument(problem);
    await unlessChanged("The day the waiting lists count from was", coLoadingSettingRepository.saveWaitingFrom(actor.companyID, waitingFrom, await whoIs(actor.userID), await this.planningVolumePct(actor.companyID), expected));
    return this.settings(actor.companyID, actor.role);
  }

  /** A manager sets how many days a clear sanctions screening counts for in Co-Loading (Council Outlay 19, C8); the Customer Database and Trucking keep the year. */
  async saveScreeningDays(days: number, actor: { userID: string; companyID: string; role: string }, expected?: number): Promise<CoLoadingSettings> {
    const problem = screeningDaysProblem(days);
    if (problem) throw APIError.invalidArgument(problem);
    await unlessChanged("How long a clear screening counts was", coLoadingSettingRepository.saveScreeningDays(actor.companyID, days, await whoIs(actor.userID), await this.planningVolumePct(actor.companyID), expected));
    return this.settings(actor.companyID, actor.role);
  }

  /** A manager sets the steps of the sailings' checklist, for import or for export services (Council Outlay 14, C5, D12). `expected`: the steps the dialog showed; `due`: when they are due (Council Outlay 19, K13), left out they stay as they are. */
  async saveChecklist(direction: string, steps: string[], actor: { userID: string; companyID: string; role: string }, expected?: string[], due?: ChecklistDue[], expectedDue?: ChecklistDue[]): Promise<CoLoadingSettings> {
    if (!isChecklistDirection(direction)) throw APIError.invalidArgument("Say whether the checklist is for import or for export.");
    const cleaned = cleanChecklist(steps);
    if ("error" in cleaned) throw APIError.invalidArgument(cleaned.error);
    const days = due && cleanDue(cleaned.steps, due);
    if (days && "error" in days) throw APIError.invalidArgument(days.error);
    await unlessChanged(`The checklist for ${direction} sailings was`, coLoadingSettingRepository.saveChecklist(actor.companyID, direction, cleaned.steps, await whoIs(actor.userID), await this.planningVolumePct(actor.companyID), expected, days && { set: days.due, expected: expectedDue }));
    return this.settings(actor.companyID, actor.role);
  }

  async saveSettings(planningVolumePct: number, actor: { userID: string; companyID: string; role: string }, expected?: number): Promise<CoLoadingSettings> {
    const problem = planningPctProblem(planningVolumePct);
    if (problem) throw APIError.invalidArgument(problem);
    await unlessChanged("The planning share was", coLoadingSettingRepository.savePlanningPct(actor.companyID, planningVolumePct, await whoIs(actor.userID), expected));
    return this.settings(actor.companyID, actor.role);
  }

  /** The service's money settings, for managers (the controller lets only them ask). */
  async money(id: string, companyId: string): Promise<ServiceMoney> {
    return moneyOfRow(await this.row(id, companyId));
  }

  /** The minimum earning per W/M of each of the company's services, null for none: marks the sailings' profits (Council Outlay 19, F6). */
  async minimums(companyId: string): Promise<Map<string, number | null>> {
    return new Map((await repo.list(companyId)).map((r) => [r.id, moneyOfRow(r).minEarningPerWm]));
  }

  /** A manager sets the box costs a new sailing starts with and the minimum earning per W/M. Sailings that exist keep their own box costs. `expected`: the settings the dialog showed. */
  async saveMoney(id: string, input: ServiceMoneyInput, companyId: string, userId?: string, expected?: MoneyShown): Promise<ServiceMoney> {
    const cleaned = cleanServiceMoney(input);
    if ("error" in cleaned) throw APIError.invalidArgument(cleaned.error);
    await this.row(id, companyId);
    // Who saved them is kept (Owl Council 2, F11): a minimum lowered and put back is somebody's.
    const row = await unlessChanged("The money settings of this service were", repo.setMoney(id, companyId, cleaned.money, await whoIs(userId), expected));
    if (!row) throw APIError.notFound("Service not found");
    return moneyOfRow(row);
  }

  /** Sets a lower cargo weight for the service's inland leg, or takes it off (null). Not while the service is closed. `expected`: the weight the dialog showed. */
  async setInlandWeight(id: string, inlandWeightKg: number | null, companyId: string, expected?: number | null, userId?: string): Promise<CoLoadingServiceItem> {
    const problem = inlandWeightProblem(inlandWeightKg);
    if (problem) throw APIError.invalidArgument(problem);
    await this.requireOpen(id, companyId);
    const row = await unlessChanged("The inland weight of this service was", repo.setInlandWeight(id, companyId, inlandWeightKg, expected, await whoIs(userId)));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /** Sets the days at sea and the days to the hub (S7); null takes one off. Not while the service is closed. `expected`: the days the dialog showed. */
  async setTransit(id: string, transitDays: number | null, hubDays: number | null, companyId: string, expected?: TransitShown, userId?: string): Promise<CoLoadingServiceItem> {
    const problem = transitProblem(transitDays, hubDays);
    if (problem) throw APIError.invalidArgument(problem);
    await this.requireOpen(id, companyId);
    const row = await unlessChanged("The transit days of this service were", repo.setTransit(id, companyId, transitDays, hubDays, expected, await whoIs(userId)));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /** Sets where customers bring their cargo, for the booking confirmations (Council Outlay 19, S4); "" takes it off. Not while the service is closed. `expected`: what the dialog showed. */
  async setDeliverTo(id: string, deliverTo: string, companyId: string, expected?: string, userId?: string): Promise<CoLoadingServiceItem> {
    const cleaned = cleanDeliverTo(deliverTo);
    const problem = deliverToProblem(cleaned);
    if (problem) throw APIError.invalidArgument(problem);
    await this.requireOpen(id, companyId);
    const row = await unlessChanged("Where cargo is delivered to was", repo.setDeliverTo(id, companyId, cleaned, expected, await whoIs(userId)));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /**
   * Names the service's handling agent, a company with the Handling agent role in the Customer Database, or takes it
   * off (null). Not while the service is closed. `expected`: the one the dialog showed. A company that loses the role
   * stays the agent of the services that name it already, until another is named. Not while bookings of the one it had
   * wait: that agent would no longer see them, nor could withdraw them.
   */
  async setHandlingAgent(id: string, handlingAgentId: string | null, companyId: string, expected?: string | null, userId?: string, despiteCargo = false): Promise<CoLoadingServiceItem> {
    if (handlingAgentId !== null && !isUuid(handlingAgentId)) throw APIError.invalidArgument(AGENT_NOT_FOUND);
    const service = await this.requireOpen(id, companyId);
    const wanted = handlingAgentId?.toLowerCase() ?? null;
    const names = await this.companyNames([wanted, service.handlingAgentId], wanted !== null);
    if (wanted !== null && wanted !== service.handlingAgentId && !(await this.isHandlingAgent(wanted))) throw APIError.invalidArgument(AGENT_NOT_FOUND);
    if (wanted !== null && !names.has(wanted)) throw APIError.invalidArgument(AGENT_NOT_FOUND);
    const nameOf = (customerId: string | null) => (customerId === null ? "" : (names.get(customerId) ?? "a company no longer in the Customer Database"));
    const row = await unlessChanged("The handling agent of this service was", repo.setHandlingAgent(id, companyId, wanted, nameOf, expected?.toLowerCase() ?? expected, await whoIs(userId), requireNoneWaiting, despiteCargo ? undefined : requireNoneWithAgent));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /**
   * Names who hears of the service's handling agent in the bell (Council Outlay 18, D7): users of the company, not
   * warehouse accounts; none, and the managers hear it. Not while the service is closed. `expected`: those the dialog showed.
   */
  async setCoordinators(id: string, coordinatorIds: string[], companyId: string, expected?: string[], userId?: string): Promise<CoLoadingServiceItem> {
    const wanted = [...new Set(coordinatorIds.map((c) => c.toLowerCase()))];
    await this.requireOpen(id, companyId);
    const users = await companyUsersWithRoles();
    const problem = coordinatorsProblem(wanted, users);
    if (problem) throw APIError.invalidArgument(problem);
    const nameOf = (ids: readonly string[]) => ids.map((i) => users.find((u) => u.id === i)).map((u) => (u ? u.displayName || u.email : "a former user")).join(", ");
    const row = await unlessChanged("The coordinators of this service were", repo.setCoordinators(id, companyId, wanted, nameOf, expected, await whoIs(userId)));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /** Whether the agent of an export service sees every shipment of a closed box by name (Council Outlay 18, D14). */
  async setAgentManifest(id: string, on: boolean, companyId: string, expected?: boolean, userId?: string): Promise<CoLoadingServiceItem> {
    const service = await this.requireOpen(id, companyId);
    if (service.direction !== "export") throw APIError.failedPrecondition("Only the agent of an export service unpacks our boxes: on an import service it sees its own shipments.");
    const row = await unlessChanged("What the agent sees was", repo.setAgentManifest(id, companyId, on, expected, await whoIs(userId)));
    if (!row) throw APIError.notFound("Service not found");
    return toItem(row);
  }

  /** Whether the company has the Handling agent role: not one still waiting for a manager's approval, nor one declined. */
  private async isHandlingAgent(customerId: string): Promise<boolean> {
    try {
      const { companies } = await customers._internalCompaniesWithRole({ role: "handling_agent", ids: [customerId] });
      return companies.some((c) => c.id === customerId && c.approvalStatus === "");
    } catch (err) {
      log.warn(err, "Co-Loading: the handling agent's role could not be read");
      throw APIError.unavailable(DATABASE_NOT_READ);
    }
  }

  /** What these companies of the Customer Database are called, by id. Unread, `needed` ones refuse the save; else they only stay unnamed in the history. */
  private async companyNames(ids: (string | null)[], needed: boolean): Promise<Map<string, string>> {
    const customerIds = [...new Set(ids.filter((id): id is string => id !== null))];
    if (customerIds.length === 0) return new Map();
    try {
      const { customers: found } = await customers._internalCustomerRefs({ customerIds });
      return new Map(found.map((c) => [c.id, c.companyName]));
    } catch (err) {
      log.warn(err, "Co-Loading: the handling agent's company could not be read");
      if (needed) throw APIError.unavailable(DATABASE_NOT_READ);
      return new Map();
    }
  }

  /** Closes the service: its tile is hidden from users, nothing new goes in until it is reopened. Not while agents' bookings wait: none is accepted on a closed service. */
  async close(id: string, actor: { userID: string; companyID: string }): Promise<CoLoadingServiceItem> {
    const row = await this.row(id, actor.companyID);
    // Closing a closed one again keeps who closed it first and when.
    if (row.closedAt) return toItem(row);
    const closed = await repo.setClosed(id, actor.companyID, true, await whoIs(actor.userID), requireNoneWaiting);
    if (!closed) throw APIError.notFound("Service not found");
    return toItem(closed);
  }

  /** Reopens the service: its tile is back for everyone and it takes new data again. */
  async reopen(id: string, { userID, companyID: companyId }: { userID: string; companyID: string }): Promise<CoLoadingServiceItem> {
    const row = await this.row(id, companyId);
    if (!row.closedAt) return toItem(row);
    // Another service took its lane while it was closed: two open ones would claim the same shipments.
    const taken = await this.sameLane(row, companyId, row.id);
    if (taken) throw APIError.failedPrecondition(sameLaneError(taken));
    const by = await whoIs(userID);
    let open: CoLoadingServiceRecord | null;
    try {
      open = await repo.setClosed(id, companyId, false, by);
    } catch (err) {
      // Another service opened on this lane at the same moment: the database's one-open-lane rule stopped this one (Test Council S1-13).
      if (!isUniqueViolation(err)) throw err;
      const now = await this.sameLane(row, companyId, row.id);
      throw APIError.failedPrecondition(now ? sameLaneError(now) : "Another open service took this lane just now. Reload and look again.");
    }
    if (!open) throw APIError.notFound("Service not found");
    return toItem(open);
  }

  /**
   * What was changed on the service and by whom, the latest first, down to its making (owner's decision, 29 Dec 2026):
   * closed, reopened, edited, a sailing removed. For everyone; that its money settings changed, for managers.
   */
  async history(id: string, companyId: string, role: string): Promise<CoLoadingHistoryEntry[]> {
    const service = await this.row(id, companyId);
    const kept: KeptRow[] = (await coLoadingChangeRepository.list(companyId, service.id)).filter((c) => c.kind !== MONEY_KIND || canManageServices(role));
    // Closed before its closing was kept: said from the service itself.
    if (service.closedAt && !kept.some((c) => c.kind === "closed")) kept.push({ kind: "closed", oldValue: "", newValue: "", id: `${service.id}-closed`, changedAt: service.closedAt, changedByName: service.closedByName });
    return [...kept.map(toEntry), { id: service.id, at: service.createdAt.toISOString(), by: service.createdByName, text: "Service created" }];
  }

  /** What was changed in the company's settings and by whom, the latest first. */
  async settingsHistory(companyId: string): Promise<CoLoadingHistoryEntry[]> {
    return (await coLoadingChangeRepository.list(companyId, null)).map(toEntry);
  }

  /** The company's open service that already takes this lane's shipments, or null (lib sameLaneService). */
  private async sameLane(lane: ServiceLane, companyId: string, exceptId?: string): Promise<CoLoadingServiceRecord | null> {
    return sameLaneService(await repo.list(companyId), lane, exceptId);
  }

  /**
   * The service, open: what every write of a service's data (its shipments, once they come in from the
   * Shipments module) calls first. A closed one is refused until a manager reopens it.
   */
  async requireOpen(id: string, companyId: string): Promise<CoLoadingServiceRecord> {
    const row = await this.row(id, companyId);
    const closed = closedServiceError(row);
    if (closed) throw APIError.failedPrecondition(closed);
    return row;
  }

  /**
   * A manager edits a service after it was made: by the rules a new one is made by (checkServiceInput),
   * its name still the company's only one of that name and, while it is open, its lane no other open
   * service's. Its Service Name, direction and mode stay once it has sailings (serviceEditProblem), and its direction while
   * its handling agent waits for an answer.
   * `expected`: the service as the form showed it.
   */
  async update(id: string, input: CoLoadingServiceInput, companyId: string, expected?: CoLoadingServiceInput, userId?: string): Promise<CoLoadingServiceItem> {
    const row = await this.row(id, companyId);
    // Said before the other rules, which would judge the form's old values as the person's own; judged again under the lock.
    if (expected && serviceDiffers(row, expected)) throw APIError.failedPrecondition(changedMeanwhileWords("This service was"));
    const checked = checkServiceInput(input);
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    const sailings = (await coLoadingSailingRepository.listByService(id, companyId)).length;
    const locked = serviceEditProblem(row, checked.values, sailings);
    if (locked) throw APIError.failedPrecondition(locked);
    const named = await repo.byName(checked.values.name, companyId);
    if (named && named.id !== id) throw APIError.alreadyExists(`There is ${named.closedAt ? "a closed service" : "a service"} called "${named.name}" already.`);
    if (!row.closedAt) {
      const lane = await this.sameLane(checked.values, companyId, id);
      if (lane) throw APIError.alreadyExists(sameLaneError(lane));
    }
    // A Service Name, direction or mode that changes is written only while the service still has no
    // sailing, in the write itself: a sailing made since they were counted above stops it.
    const runChanges = serviceRunChanges(row, checked.values);
    const by = await whoIs(userId);
    let saved: CoLoadingServiceRecord | null;
    try {
      saved = await unlessChanged("This service was", repo.update(id, companyId, checked.values, { withoutSailings: runChanges, expected, by, judge: requireNoneWaiting }));
    } catch (err) {
      // Another service took the name or the lane at the same moment.
      if (!isUniqueViolation(err)) throw err;
      throw APIError.alreadyExists("Another service took this name or lane just now. Reload and look again.");
    }
    if (!saved) {
      // Nothing written: the service is gone, or it got a sailing meanwhile.
      if (runChanges && (await repo.get(id, companyId))) throw APIError.failedPrecondition(SERVICE_RUN_LOCKED);
      throw APIError.notFound("Service not found");
    }
    return toItem(saved);
  }

  async create(input: CoLoadingServiceInput, actor: { userID: string; companyID: string }): Promise<CoLoadingServiceItem> {
    const checked = checkServiceInput(input);
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    // One open service per Service Name, direction and kind of freight (Owl Council 2, M2).
    const lane = await this.sameLane(checked.values, actor.companyID);
    if (lane) throw APIError.alreadyExists(sameLaneError(lane));
    const row = await repo.create({
      companyId: actor.companyID,
      ...checked.values,
      createdById: actor.userID,
      createdByName: await userNameOf(actor.userID),
    });
    if (!row) {
      // The name is taken: by a closed service, which a manager can reopen instead, or an open one.
      const taken = await repo.byName(checked.values.name, actor.companyID);
      // Or no service has the name: another one opened on this lane at the same moment (Test Council S1-13).
      if (!taken) {
        const now = await this.sameLane(checked.values, actor.companyID);
        throw APIError.alreadyExists(now ? sameLaneError(now) : "Another open service took this lane just now. Reload and look again.");
      }
      throw APIError.alreadyExists(
        taken.closedAt
          ? `There is a closed service called "${taken.name}" already. Reopen it instead.`
          : `There is a service called "${taken.name}" already.`,
      );
    }
    return toItem(row);
  }
}

export const coLoadingServiceService = new CoLoadingServiceService();
