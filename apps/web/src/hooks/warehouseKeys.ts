import type { QueryClient } from "@tanstack/react-query";
import { invalidateAfterMasterJobLink } from "./useShipments";

// Query keys of the warehouse screens, in one place: every hook and every invalidation uses these
// factories, so a list can't be refreshed under a key nobody reads (or missed under one that is).

/** Gate Log: the list, the archived list, one movement, its files and a file's object URL. */
export const gateKeys = {
  all: ["warehouse-gate"] as const,
  list: () => [...gateKeys.all] as const,
  archived: () => [...gateKeys.all, "archived"] as const,
  /** Every record ever made (history); the plain list holds the live ones (Owl Council 2, T4). */
  everything: () => [...gateKeys.all, "everything"] as const,
  one: (id: string | undefined) => [...gateKeys.all, id] as const,
  /** The gate record of one position, live or archived. */
  byTask: (taskId: string | undefined) => [...gateKeys.all, "by-task", taskId] as const,
  files: (movementId: string) => [...gateKeys.all, movementId, "files"] as const,
  fileBlob: (movementId: string, fileId: string | undefined) => [...gateKeys.all, movementId, "files", fileId, "blob"] as const,
};

/** Warehouse positions (tasks) and a shipment's warehouse part (Shipments → Warehouse tab). */
export const warehouseTaskKeys = {
  all: ["warehouse"] as const,
  list: () => [...warehouseTaskKeys.all] as const,
  byShipment: (shipmentId: string) => [...warehouseTaskKeys.all, "by-shipment", shipmentId] as const,
};

/** The jobs due at the warehouse that are not positions yet (Positions tab). */
export const warehouseDueInKey = ["warehouse-due-in"] as const;

/** Warehouse record lists (stock, zones, bonded, containers, dock slots, reports …). */
export const warehouseRecordKeys = {
  all: ["warehouse-records"] as const,
  of: (key: string) => [...warehouseRecordKeys.all, key] as const,
  container: (id: string) => [...warehouseRecordKeys.all, "containers", id] as const,
  reportSummary: () => [...warehouseRecordKeys.all, "report-summary"] as const,
  kpis: (from: string, to: string) => [...warehouseRecordKeys.all, "report-summary", "kpis", from, to] as const,
};

/** The stock-side lists a gate event changes on the server (Phase 5c builds them from gate events). */
export const STOCK_RECORD_KEYS = ["stock-lines", "zones", "stock-movements", "bonded", "report-summary"] as const;

/** Sections (job, pick-up, remeasurement …) of a shipment or a position, and their summary. */
export const sectionKeys = {
  all: ["warehouse-section"] as const,
  ofShipment: (shipmentId: string, section: string) => [...sectionKeys.all, shipmentId, section] as const,
  ofTask: (taskId: string, section: string) => [...sectionKeys.all, "task", taskId, section] as const,
  summary: () => ["warehouse-section-summary"] as const,
};

/** The shipment a position belongs to, as the Remeasurement tab reads it. */
export const warehouseShipmentKey = (shipmentId: string | null | undefined) => ["warehouse-shipment", shipmentId] as const;

export const warehouseSettingsKey = ["warehouse-settings"] as const;

export const supplierEmailAttemptsKey = (taskId: string) => ["warehouse-supplier-emails", taskId] as const;

export const supplierEmailPreviewKey = (taskId: string, what: string) => ["warehouse-supplier-email-preview", taskId, what] as const;

export const warehouseImportKeys = {
  shipments: (search: string) => ["warehouse-import-shipments", search] as const,
  masters: () => ["warehouse-import-masters"] as const,
  master: (id: string) => ["warehouse-import-master", id] as const,
  copyJobs: (query: string) => ["warehouse-copy-jobs", query] as const,
  copyQuotes: () => ["quotes", "warehouse-copy"] as const,
};

export const nextJobNumberKey = ["warehouse-next-job-number"] as const;

/** The managers' cockpit (Warehouse → Managers). */
export const managersCockpitKey = ["warehouse-managers-cockpit"] as const;

/** The month's waiver list (Warehouse → Managers); `all` covers every month. */
export const waiverKeys = {
  all: [...warehouseTaskKeys.all, "waivers"] as const,
  month: (month: string) => [...warehouseTaskKeys.all, "waivers", month] as const,
};

/** A job's "Warehouse charges to bill" (Costs Breakdown, the gate job). */
export const chargesToBillKeys = {
  all: [...warehouseTaskKeys.all, "charges-to-bill"] as const,
  of: (shipmentId: string) => [...warehouseTaskKeys.all, "charges-to-bill", shipmentId] as const,
};

/** The gate's hand-overs to Shipments and Trucking that failed for good (the bell, managers). */
export const handoversForMeKey = ["warehouse-handovers-for-me"] as const;

/** A Master Job's container lines, looked up to make a warehouse container from one. */
export const masterJobBoxKey = (mcz: string) => ["warehouse-master-job-box", mcz] as const;

/**
 * The lists that hold a gate record's row: the live Gate Log, the archived list and every record
 * (GateLogView's "Show older", the positions list, a position's page).
 */
export const GATE_ROW_LISTS = [gateKeys.list(), gateKeys.archived(), gateKeys.everything()] as const;

/**
 * What a write to one gate record (a release line, an override, a refusal, an exception, a survey, a
 * re-weigh, a hand-over) makes stale besides the record itself, which is written from the server's
 * answer: the lists holding its row, and the managers' cockpit, which reads the records' release lines,
 * overrides and exceptions.
 */
export function invalidateGateRow(qc: QueryClient): Promise<unknown> {
  return Promise.all([...GATE_ROW_LISTS.map((queryKey) => qc.invalidateQueries({ queryKey, exact: true })), qc.invalidateQueries({ queryKey: managersCockpitKey })]);
}

/**
 * Everything a gate event (stamp, void, restore, archive, tally, container stamp) can change on the
 * server: the Gate Log, the stock / bonded / KPI lists built from gate events, the sections, and the
 * positions with a shipment's warehouse part. The jobs due in as well: one brought in leaves that list, one whose
 * position is removed comes back (WHC-2552, WHC-2553).
 */
export function invalidateAfterGateEvent(qc: QueryClient): Promise<unknown> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: gateKeys.all }),
    ...STOCK_RECORD_KEYS.map((k) => qc.invalidateQueries({ queryKey: warehouseRecordKeys.of(k) })),
    qc.invalidateQueries({ queryKey: warehouseRecordKeys.of("containers") }),
    qc.invalidateQueries({ queryKey: sectionKeys.all }),
    qc.invalidateQueries({ queryKey: sectionKeys.summary() }),
    qc.invalidateQueries({ queryKey: warehouseTaskKeys.all }),
    qc.invalidateQueries({ queryKey: warehouseDueInKey }),
    qc.invalidateQueries({ queryKey: managersCockpitKey }),
  ]);
}

/**
 * After a write that may put a container's seal on its Master Job's line (a closed box's seal changed, its close, the
 * seal sent back): the server saves it through the master job, onto its houses too. So what a master job write makes
 * stale - the master jobs, the shipments, where the houses stand, the sailings - is marked old, not read at once: each
 * is read again when it is next shown. A house read before kept the old seal, and its Container Details save was
 * refused as changed meanwhile.
 */
export function afterSealToMasterJob(qc: QueryClient): Promise<void> {
  return invalidateAfterMasterJobLink(qc, "none");
}
