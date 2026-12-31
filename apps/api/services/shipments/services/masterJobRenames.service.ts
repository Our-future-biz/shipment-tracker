import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { deliverOutboxRow, runOutboxDelivery, type OutboxHandlers } from "../../../lib/outbox/outboxDelivery";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { actingAuthNow } from "../../../lib/outbox/shipmentUpdateAs";
import type { Tx } from "../db/db";
import { masterJobPlannedContainerRepository } from "../repositories/masterJobPlannedContainer.repository";
import { masterJobRenameOutboxRepository } from "../repositories/masterJobRenameOutbox.repository";
import type { MasterJobRenameOutboxRecord } from "../schemas/masterJobRenameOutbox.schema";

// A container's number corrected on a master job, or on the page of a shipment whose containers are the master job's (a
// Full Load), is corrected everywhere the container is named: in the container plan at once, and on Invoicing's cost
// lines through master_job_rename_outbox, so also when Invoicing is down.

/**
 * In the turn that holds the master job and corrects the numbers. `renamed`: the new number to the old. Whether
 * Invoicing is owed anything: the caller then sends it after the commit (deliverContainerRenames).
 */
export async function renameContainersInTurn(tx: Tx, masterJob: { id: string; companyId: string }, renamed: ReadonlyMap<string, string>, by: { userId: string; role?: string }): Promise<boolean> {
  if (renamed.size === 0) return false;
  await masterJobPlannedContainerRepository.renumber(tx, masterJob.id, masterJob.companyId, renamed);
  await masterJobRenameOutboxRepository.enqueue(tx, {
    companyId: masterJob.companyId,
    masterJobId: masterJob.id,
    renames: [...renamed].map(([to, from]) => ({ from, to })),
    actingUserId: by.userId,
    actingRole: by.role ?? "user",
  });
  return true;
}

// Invoicing's history names who corrected the number; one who has left since is replaced by the company's service identity.
async function callAs(row: MasterJobRenameOutboxRecord) {
  try {
    return await actingAuthNow(row);
  } catch (err) {
    if (!(err instanceof APIError && err.code === ErrCode.PermissionDenied)) throw err;
    return serviceActor(row.companyId);
  }
}

const HOUR_MS = 60 * 60_000;

const handlers: OutboxHandlers<MasterJobRenameOutboxRecord> = {
  async send(row) {
    const authData = await callAs(row);
    await invoicing._internalRenameMasterJobContainers({ companyId: row.companyId, masterJobId: row.masterJobId, changeId: row.id, correctedAt: row.createdAt.toISOString(), renames: row.renames }, { authData });
  },
  errorText: (err) => (err instanceof APIError && err.code === ErrCode.Unavailable ? "Invoicing could not be reached" : "The corrected container numbers could not be passed on"),
  // Never given up: a later correction (B to C) sent without this one (A to B) would find no line to correct.
  async onFailed(row, error, err) {
    await masterJobRenameOutboxRepository.markRetry(row.id, row.attempts, error, new Date(Date.now() + HOUR_MS));
    log.error(err, "shipments: corrected container numbers still not on the cost lines, tried again in an hour", { outboxId: row.id, masterJobId: row.masterJobId, attempts: row.attempts });
  },
  async onRetry(row, error, nextAttemptAt, err) {
    await masterJobRenameOutboxRepository.markRetry(row.id, row.attempts, error, nextAttemptAt);
    log.warn("shipments: corrected container numbers will be passed on again", { outboxId: row.id, masterJobId: row.masterJobId, error: err instanceof Error ? err.message : String(err) });
  },
  async onSent(row) {
    await masterJobRenameOutboxRepository.markSent(row.id, row.attempts);
  },
};

/** Sends what is due (with a master job id, only that master job's). Never throws. */
export async function deliverContainerRenames(masterJobId?: string) {
  return runOutboxDelivery({
    claim: (limit) => masterJobRenameOutboxRepository.claimDue(limit, masterJobId),
    deliver: (row) => deliverOutboxRow(row, handlers),
    onError: (err) => log.error(err, "shipments: container rename run failed"),
  });
}

const TICK_MS = 60_000;
let started = false;

// Encore cron jobs do not fire under `encore run`, so a minute timer does the same job locally (as
// the other outboxes do). In the cloud both run; SKIP LOCKED claims keep them apart.
export function startContainerRenameTimer(): void {
  if (started || process.env.VITEST) return;
  started = true;
  setInterval(() => void deliverContainerRenames(), TICK_MS).unref();
}
