import { APIError } from "encore.dev/api";
import { customers } from "~encore/clients";
import { tariffRepository, type VersionSummaryRecord } from "../repositories/tariff.repository";
import type { TruckingTariffRecord, TruckingTariffVersionRecord } from "../schemas/truckingTariff.schema";
import type {
  TariffDetail,
  ValidationFinding,
  TariffListItem,
  TariffSide,
  TariffVersionDetail,
  TariffVersionInput,
  TariffVersionSummary,
} from "../interfaces/interfaces";
import { businessDay, isRealYmd } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import { requireManager } from "../lib/roles";
import { userName } from "../lib/users";
import { answerOf } from "../lib/managersApprovals";
import { cleanReason } from "../lib/consignmentRules";
import { formatDay } from "../lib/format";
import {
  cleanTariffCreate,
  cleanTariffUpdate,
  cleanVersionInput,
  versionLevels,
  versionStatus,
  type TariffCreateInput,
  type TariffUpdateInput,
} from "../lib/tariffRules";
import { validateVersion } from "../lib/tariffValidation";
import { fuelIndexService } from "./fuelIndex.service";
import { priceRise, riseBaseline, riseFallbacks } from "../lib/tariffDiff";

/** Said when the manager who uploaded a buy-price rise tries to activate it (Owl Council 3, D17, H5). */
export const BUY_RISE_FOUR_EYES = "This version raises the haulier's buy prices: a second manager activates it, not the one who uploaded it";

export const TARIFF_EXISTS = "This tariff already exists: there is one per side, scope and owner.";
export const VERSION_CONFLICT = "The tariff version was changed by someone else. Reload and try again.";

const today = () => businessDay(new Date());
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toSummary(r: VersionSummaryRecord, day: string): TariffVersionSummary {
  return {
    id: r.id,
    versionNo: r.versionNo,
    status: versionStatus(r, day),
    validFrom: r.validFrom,
    validTo: r.validTo,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    createdByUserId: r.createdByUserId,
    activatedAt: iso(r.activatedAt),
    activatedBy: r.activatedBy,
    serviceLevels: r.serviceLevels,
    zoneCount: r.zoneCount,
    warningCount: r.warningCount,
    errorCount: r.errorCount,
    sourceFileName: r.sourceFileName,
  };
}

const toDetail = (r: TruckingTariffVersionRecord, day: string): TariffVersionDetail => ({
  ...toSummary(r, day),
  tariffId: r.tariffId,
  input: r.input,
  findings: r.findings,
});

/** Names of Customer Database companies by id (any live customer, hauliers included). */
export async function customerNames(ids: (string | null)[]): Promise<Map<string, string>> {
  if (!ids.some(Boolean)) return new Map();
  const { data } = await customers._internalCustomerPipelineList();
  return new Map(data.map((c) => [c.id, c.companyName]));
}

/**
 * False when a buy tariff's haulier is "Not in use" in the Customer Database, as the haulier list reads it (D16,
 * CDB-1132); true for any other tariff, and for an owner no longer listed as a haulier.
 */
async function haulierInUse(t: TruckingTariffRecord): Promise<boolean> {
  if (t.side !== "BUY" || !t.ownerCustomerId) return true;
  const { hauliers } = await customers._internalHaulierList({ ids: [t.ownerCustomerId] });
  return hauliers.find((h) => h.id === t.ownerCustomerId)?.inUse ?? true;
}

function listItem(t: TruckingTariffRecord, versions: VersionSummaryRecord[], names: Map<string, string>, day: string): TariffListItem {
  const summaries = versions.filter((v) => v.tariffId === t.id).map((v) => toSummary(v, day));
  const scheduled = summaries.filter((s) => s.status === "SCHEDULED").sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  return {
    id: t.id,
    side: t.side,
    scope: t.scope,
    mode: t.mode,
    name: t.name,
    ownerCustomerId: t.ownerCustomerId,
    ownerName: t.ownerCustomerId ? (names.get(t.ownerCustomerId) ?? null) : null,
    currency: t.currency,
    zoneBy: t.zoneBy,
    discountPercent: t.discountPercent,
    activeVersion: summaries.find((s) => s.status === "ACTIVE") ?? null,
    nextVersion: scheduled[0] ?? null,
    draftCount: summaries.filter((s) => s.status === "DRAFT").length,
  };
}

/**
 * How a version raises the prices, in words ([] when it does not): against the version binding on its first day, else
 * the last one before it - a list that ended on 31 December is still what the 1 January list rises from (Test Council
 * S7-05). Only the tariff's very first version has nothing to rise from. What the baseline leaves out - a zone or a
 * price taken out for a day - is compared with the last version that had it (Review of system-26).
 */
function riseOf(input: TariffVersionInput, activated: readonly TruckingTariffVersionRecord[], validFrom: string): string[] {
  const baseline = riseBaseline(activated, validFrom);
  return priceRise(
    input,
    baseline?.input ?? null,
    riseFallbacks(activated, baseline).map((v) => v.input),
  );
}

const versionHref = (tariffId: string, versionId: string) => `/trucking/tariffs/${tariffId}/versions/${versionId}`;

/** A draft that raises a haulier's buy prices and waits for a second manager. */
export interface BuyRiseWaiting {
  tariffId: string;
  versionId: string;
  name: string;
  haulierName: string;
  validFrom: string;
  rise: string[];
  createdBy: string;
  createdAt: string;
  refusalFor: (person: { userId: string; role: string }) => string | null;
}

class TariffService {
  async list(companyId: string, filter: { side?: TariffSide; ownerCustomerId?: string }): Promise<TariffListItem[]> {
    if (filter.ownerCustomerId && !isUuid(filter.ownerCustomerId)) return [];
    const tariffs = await tariffRepository.list(companyId, filter);
    const [versions, names] = await Promise.all([
      tariffRepository.versionSummaries(companyId, tariffs.map((t) => t.id)),
      customerNames(tariffs.map((t) => t.ownerCustomerId)),
    ]);
    const day = today();
    return tariffs.map((t) => listItem(t, versions, names, day));
  }

  async tariff(companyId: string, id: string): Promise<TruckingTariffRecord> {
    const t = isUuid(id) ? await tariffRepository.find(companyId, id) : null;
    if (!t) throw APIError.notFound("Tariff not found");
    return t;
  }

  async get(companyId: string, id: string): Promise<TariffDetail> {
    const t = await this.tariff(companyId, id);
    const [versions, names, ownerInUse] = await Promise.all([
      tariffRepository.versionSummaries(companyId, [t.id]),
      customerNames([t.ownerCustomerId]),
      haulierInUse(t),
    ]);
    const day = today();
    return { ...listItem(t, versions, names, day), versions: versions.map((v) => toSummary(v, day)), ownerInUse };
  }

  /** Manager only. BUY belongs to a haulier, a customer's SELL to any customer. */
  async create(companyId: string, userId: string, role: string, input: TariffCreateInput): Promise<TariffDetail> {
    requireManager(role, "create a tariff");
    const values = cleanTariffCreate(input);
    if (values.side === "BUY") {
      const { hauliers } = await customers._internalHaulierList({ ids: [values.ownerCustomerId!] });
      if (!hauliers.length) throw APIError.invalidArgument("A buy tariff belongs to a haulier: this company is not one");
    } else if (values.ownerCustomerId && !(await customerNames([values.ownerCustomerId])).has(values.ownerCustomerId)) {
      throw APIError.invalidArgument("Unknown customer");
    }
    const by = await userName(userId);
    const row = await tariffRepository.createTariff(companyId, values, {
      kind: "tariff_created",
      customerId: values.ownerCustomerId,
      byUserId: userId || null,
      byName: by,
      payload: { changes: Object.fromEntries(Object.entries(values).map(([k, after]) => [k, { before: null, after }])) },
    });
    if (!row) throw APIError.aborted(TARIFF_EXISTS);
    return this.get(companyId, row.id);
  }

  /** Manager only: the name, the zone postcode and (DISCOUNT) the discount. */
  async update(companyId: string, userId: string, role: string, id: string, input: TariffUpdateInput): Promise<TariffDetail> {
    requireManager(role, "change a tariff");
    const t = await this.tariff(companyId, id);
    const next = cleanTariffUpdate(input, t.mode);
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const [key, after] of Object.entries(next) as [keyof TariffUpdateInput, unknown][]) {
      if (t[key] !== after) changes[key] = { before: t[key], after };
    }
    if (!Object.keys(changes).length) return this.get(companyId, id);
    const by = await userName(userId);
    const row = await tariffRepository.updateTariff(companyId, id, next, {
      kind: "tariff_updated",
      customerId: t.ownerCustomerId,
      byUserId: userId || null,
      byName: by,
      payload: { changes, tariffId: id },
    });
    if (!row) throw APIError.notFound("Tariff not found");
    return this.get(companyId, id);
  }

  /**
   * The findings of an input, against the version binding today and the company's fuel index;
   * the problems met reading its file (if any) come first and count too.
   */
  private async findings(companyId: string, tariffId: string, input: TariffVersionInput, parseFindings: ValidationFinding[], exceptVersionId?: string) {
    const [active, months] = await Promise.all([
      tariffRepository.bindingOn(companyId, [tariffId], today()),
      fuelIndexService.list(companyId),
    ]);
    const activeInput = active.find((v) => v.id !== exceptVersionId)?.input ?? null;
    const findings = [...parseFindings, ...validateVersion(input, { fuelMonthCount: months.length, activeInput })];
    return {
      findings,
      errorCount: findings.filter((f) => f.severity === "error").length,
      warningCount: findings.filter((f) => f.severity === "warning").length,
    };
  }

  /** Manager only: a new DRAFT of a MATRIX tariff, saved with its findings (errors do not stop a draft). */
  async createVersion(companyId: string, userId: string, role: string, tariffId: string, raw: TariffVersionInput): Promise<TariffVersionDetail> {
    requireManager(role, "add a tariff version");
    const t = await this.tariff(companyId, tariffId);
    if (t.mode === "DISCOUNT") throw APIError.invalidArgument("A discount tariff has no prices of its own: it follows the Standard sell list");
    return this.saveDraft(companyId, userId, t, cleanVersionInput(raw), null);
  }

  /**
   * Saves a cleaned input as a new DRAFT of the tariff with its findings, and its event. An
   * imported draft also keeps its file (already stored under `file.key`) and the problems met
   * reading it.
   */
  async saveDraft(
    companyId: string,
    userId: string,
    t: TruckingTariffRecord,
    input: TariffVersionInput,
    file: { id: string; name: string; sha256: string; key: string; parseFindings: ValidationFinding[] } | null,
  ): Promise<TariffVersionDetail> {
    const checked = await this.findings(companyId, t.id, input, file?.parseFindings ?? []);
    const by = await userName(userId);
    const changes = { validFrom: { before: null, after: input.validFrom }, validTo: { before: null, after: input.validTo } };
    const row = await tariffRepository.createVersion(
      companyId,
      t.id,
      {
        validFrom: input.validFrom,
        // The column refuses a valid-to before valid-from; the input keeps it, so its error finding is
        // shown on the draft and blocks activation.
        validTo: input.validTo !== null && input.validTo < input.validFrom ? null : input.validTo,
        input,
        ...checked,
        serviceLevels: versionLevels(input),
        zoneCount: input.zones.length,
        createdByUserId: userId || null,
        createdBy: by || null,
        ...(file && { id: file.id, parseFindings: file.parseFindings, sourceFileName: file.name, sourceSha256: file.sha256, sourceKey: file.key }),
      },
      {
        kind: file ? "tariff_version_imported" : "tariff_version_created",
        customerId: t.ownerCustomerId,
        byUserId: userId || null,
        byName: by,
        payload: file
          ? { changes, file: { name: file.name, sha256: file.sha256, errorCount: checked.errorCount, warningCount: checked.warningCount } }
          : { changes },
      },
    );
    if (!row) throw APIError.notFound("Tariff not found");
    return toDetail(row, today());
  }

  /** A live version with everything stored on it (file key, parse problems). */
  async versionRow(companyId: string, id: string): Promise<TruckingTariffVersionRecord> {
    const row = isUuid(id) ? await tariffRepository.findVersion(companyId, id) : null;
    if (!row) throw APIError.notFound("Tariff version not found");
    return row;
  }

  async getVersion(companyId: string, id: string): Promise<TariffVersionDetail> {
    return toDetail(await this.versionRow(companyId, id), today());
  }

  // Manager only. A draft without errors becomes binding from `validFrom` (today or later) to its
  // own valid-to; the version binding into that day ends the day before, later ones are superseded.
  async activate(companyId: string, userId: string, role: string, id: string, validFrom: string): Promise<TariffVersionDetail> {
    requireManager(role, "activate a tariff version");
    if (typeof validFrom !== "string" || !isRealYmd(validFrom)) throw APIError.invalidArgument("Valid from must be a date like 2026-12-31");
    const day = today();
    if (validFrom < day) throw APIError.invalidArgument(`A version cannot start in the past: valid from must be ${formatDay(day)} or later`);
    const row = await this.versionRow(companyId, id);
    const draft = toDetail(row, day);
    if (draft.status !== "DRAFT") throw APIError.aborted("Only a draft can be activated; this version already was");
    const validTo = draft.input.validTo;
    if (validTo !== null && validTo < validFrom) throw APIError.invalidArgument(`Valid from is after the version's valid to (${formatDay(validTo)})`);
    const input = { ...draft.input, validFrom };
    const checked = await this.findings(companyId, draft.tariffId, input, row.parseFindings, id);
    if (checked.errorCount) {
      throw APIError.failedPrecondition(`Fix the ${checked.errorCount} error${checked.errorCount === 1 ? "" : "s"} in this version before activating it`);
    }
    const tariff = await this.tariff(companyId, draft.tariffId);
    // A haulier's buy-price rise is activated by a second manager, never the one who uploaded it (Owl Council 3, D17, H5).
    if (tariff.side === "BUY" && row.createdByUserId && row.createdByUserId === userId) {
      const rise = riseOf(draft.input, (await tariffRepository.activatedVersions(companyId, tariff.id)).filter((x) => x.id !== id), validFrom);
      if (rise.length) throw APIError.permissionDenied(`${BUY_RISE_FOUR_EYES}: ${rise.join("; ")}`).withDetails({ rise });
    }
    const by = await userName(userId);
    // A buy price activated by another manager answers the one who uploaded it (Council Outlay 16, D15).
    const answered = tariff.side === "BUY" ? { answer: answerOf(`Buy prices activated · ${tariff.name} v${row.versionNo}`, versionHref(tariff.id, id), [row.createdByUserId], userId) } : {};
    const result = await tariffRepository.activate(
      companyId,
      id,
      // The stored input takes the day it is activated from, so the card and the template agree with the header.
      { validFrom, validTo, input, ...checked, activatedBy: by },
      {
        kind: "tariff_version_activated",
        customerId: tariff.ownerCustomerId,
        byUserId: userId || null,
        byName: by,
        payload: { changes: { validFrom: { before: draft.validFrom, after: validFrom }, validTo: { before: draft.validTo, after: validTo } }, ...answered },
      },
    );
    if (!result.ok) {
      if (result.reason === "not_found") throw APIError.notFound("Tariff version not found");
      throw APIError.aborted(result.reason === "not_draft" ? "Only a draft can be activated; this version already was" : VERSION_CONFLICT);
    }
    return toDetail(result.version, today());
  }

  /**
   * The drafts that raise a haulier's buy prices, for the second manager (Council Outlay 16, step 4): activate()'s own
   * judgement, as if activated on the day they say (or today, when it has gone). A draft with errors waits for its file.
   */
  async buyRisesWaiting(companyId: string): Promise<BuyRiseWaiting[]> {
    const tariffs = await tariffRepository.list(companyId, { side: "BUY" });
    const drafts = (await tariffRepository.versionSummaries(companyId, tariffs.map((t) => t.id))).filter(
      // One whose last day has gone can only be thrown away: activate() refuses it on any day from today.
      (v) => !v.activatedAt && !v.errorCount && (!v.validTo || v.validTo >= today()),
    );
    if (!drafts.length) return [];
    const names = await customerNames(tariffs.map((t) => t.ownerCustomerId));
    const day = today();
    // The activated versions of the tariffs with a draft, then the drafts that have one to be compared with: one read
    // each for the whole list (the approvals are asked every minute), not one a tariff and one a draft.
    const everActivated = await tariffRepository.activatedVersionsOf(companyId, [...new Set(drafts.map((d) => d.tariffId))]);
    const compared = new Set(everActivated.map((x) => x.tariffId));
    const rows = new Map((await tariffRepository.findVersions(companyId, drafts.filter((d) => compared.has(d.tariffId)).map((d) => d.id))).map((x) => [x.id, x]));
    const out: BuyRiseWaiting[] = [];
    for (const tariff of tariffs) {
      const own = drafts.filter((d) => d.tariffId === tariff.id);
      if (!own.length) continue;
      const activated = everActivated.filter((x) => x.tariffId === tariff.id);
      for (const d of own) {
        const row = rows.get(d.id);
        const rise = row ? riseOf(row.input, activated, d.validFrom < day ? day : d.validFrom) : [];
        if (!rise.length) continue;
        out.push({
          tariffId: tariff.id,
          versionId: d.id,
          name: `${tariff.name} v${d.versionNo}`,
          haulierName: (tariff.ownerCustomerId && names.get(tariff.ownerCustomerId)) || "",
          validFrom: d.validFrom,
          rise,
          createdBy: d.createdBy ?? "",
          createdAt: d.createdAt.toISOString(),
          refusalFor: (p) => (d.createdByUserId && d.createdByUserId === p.userId ? BUY_RISE_FOUR_EYES : null),
        });
      }
    }
    return out;
  }

  /**
   * Manager only: a draft is thrown away (soft delete). Another manager's buy prices are rejected with a reason, which
   * the one who uploaded them is told (Council Outlay 16, D26); one's own draft needs none.
   */
  async discard(companyId: string, userId: string, role: string, id: string, reason?: unknown): Promise<void> {
    requireManager(role, "discard a tariff version");
    const stored = await this.versionRow(companyId, id);
    const draft = toDetail(stored, today());
    if (draft.status !== "DRAFT") throw APIError.failedPrecondition("Only a draft can be discarded");
    const tariff = await this.tariff(companyId, draft.tariffId);
    const others = tariff.side === "BUY" && !!stored.createdByUserId && stored.createdByUserId !== userId;
    const why = others || (typeof reason === "string" && reason.trim()) ? cleanReason(reason, "a reason: the one who uploaded the prices is told") : undefined;
    const by = await userName(userId);
    const row = await tariffRepository.discard(companyId, id, {
      kind: "tariff_version_discarded",
      customerId: tariff.ownerCustomerId,
      byUserId: userId || null,
      byName: by,
      payload: {
        changes: { versionNo: { before: draft.versionNo, after: null } },
        ...(why ? { reason: why } : {}),
        // The draft is gone: its line opens the tariff.
        ...(others ? { answer: answerOf(`Buy prices rejected · ${tariff.name} v${draft.versionNo}`, `/trucking/tariffs/${tariff.id}`, [stored.createdByUserId], userId) } : {}),
      },
    });
    if (!row) throw APIError.aborted(VERSION_CONFLICT);
  }
}

export const tariffService = new TariffService();
