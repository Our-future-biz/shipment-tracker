import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import type { StockCountItem } from "../interfaces/stock.interfaces";
import { stockCountRepository as repo } from "../repositories/stockCount.repository";
import { stockLineRepository, zoneRepository } from "../repositories/warehouseStock.repository";
import type { WarehouseStockCountRecord } from "../schemas/warehouseStock.schema";
import { pragueStamp } from "./storage";
import { userName } from "./users";
import { countSummary, expectedOf, lineOfJob, lineOfScan, linesOfCode, normalizeZone, placesToCorrect, scanLine, scanRefusal, severalLinesWords, withScan, ZONE_MAX, COUNT_LINES_MAX } from "./stockCount";

/** How many counts the list shows. */
export const COUNTS_SHOWN = 30;

const toItem = (r: WarehouseStockCountRecord): StockCountItem => ({
  id: r.id,
  zone: r.zone,
  startedBy: r.startedBy,
  startedAt: r.createdAt.toISOString(),
  finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  finishedBy: r.finishedBy,
  placesCorrected: r.placesCorrected,
  expected: r.expected,
  lines: r.lines,
  summary: countSummary(r),
});

// A stock count of a zone on the phone (Owl Council 2, W13; services/stockCount for the rules). Anyone
// on the floor starts one, scans and finishes it; every scan names who and when.
class StockCountService {
  /** Starts a count of the zone ("" = every location), or opens the zone's count already under way. */
  async start(companyId: string, userId: string, zoneInput: string): Promise<StockCountItem> {
    const zone = normalizeZone(zoneInput);
    if (zone.length > ZONE_MAX) throw APIError.invalidArgument(`Keep the zone to ${ZONE_MAX} characters.`);
    if (zone) {
      const zones = await zoneRepository.listForCompany(companyId);
      if (zones.length > 0 && !zones.some((z) => normalizeZone(z.code) === zone)) throw APIError.invalidArgument(`There is no zone ${zone}: pick one of ${zones.map((z) => z.code).join(", ")}.`);
    }
    const open = await repo.openForZone(companyId, zone);
    if (open) return toItem(open);
    const expected = expectedOf(await this.lines(companyId), zone);
    const row = await repo.start({ companyId, zone, startedBy: await userName(userId), startedByUserId: userId || null, expected, lines: [] });
    return toItem(row);
  }

  async get(id: string, companyId: string): Promise<StockCountItem> {
    return toItem(await this.row(id, companyId));
  }

  async list(companyId: string): Promise<StockCountItem[]> {
    return (await repo.recent(companyId, COUNTS_SHOWN)).map(toItem);
  }

  /**
   * Keeps a scanned label and the place it stands in. The label is the gate record the phone read
   * it as (`movementId`), else the stock line's job. Scanning a line again replaces its scan.
   */
  async scan(id: string, companyId: string, userId: string, input: { code: string; movementId?: string | null; location: string }): Promise<StockCountItem> {
    const count = await this.row(id, companyId);
    const refusal = scanRefusal(input, !!count.finishedAt);
    if (refusal) throw APIError.invalidArgument(refusal);
    if (count.lines.length >= COUNT_LINES_MAX) throw APIError.failedPrecondition(`A count keeps at most ${COUNT_LINES_MAX} scans: finish it and start another.`);
    const all = await this.lines(companyId);
    const movementId = input.movementId && isUuid(input.movementId) ? input.movementId : null;
    let line = lineOfScan(all, input.code, movementId);
    // A typed job number with more than one stock line on hand (Test Council S5-20): the line recorded at the place
    // given, else the only one not counted yet - and when that cannot be told, the counter is asked for the label.
    const byLabel = !!movementId && !!line && line.movementId === movementId;
    const ofJob = byLabel ? [] : linesOfCode(all, input.code);
    if (ofJob.length > 1) {
      line = lineOfJob(ofJob, input.location, new Set(count.lines.flatMap((l) => (l.lineId ? [l.lineId] : []))));
      if (!line) throw APIError.failedPrecondition(severalLinesWords(ofJob));
    }
    const scanned = scanLine(count, line, { code: input.code, location: input.location }, await userName(userId), new Date());
    const row = await repo.scan(id, companyId, (lines) => withScan(lines, scanned));
    if (!row) throw APIError.failedPrecondition("This count was finished meanwhile: start a new one.");
    return toItem(row);
  }

  /** Finishes the count: the places found are written onto the stock lines, and what is missing stays listed on the count. */
  async finish(id: string, companyId: string, userId: string): Promise<StockCountItem> {
    await this.row(id, companyId);
    const now = new Date();
    const row = await repo.finish(
      id,
      companyId,
      { id: userId, name: await userName(userId) },
      (cur) => placesToCorrect(cur.lines).map((l) => ({ lineId: l.lineId!, job: l.job, recordedLocation: l.recordedLocation, foundLocation: l.foundLocation })),
      pragueStamp(now),
    );
    if (!row) throw APIError.failedPrecondition("This count is finished already.");
    return toItem(row);
  }

  private async row(id: string, companyId: string): Promise<WarehouseStockCountRecord> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Stock count not found");
    return row;
  }

  /** The company's open stock lines, as a count reads them. */
  private async lines(companyId: string) {
    return (await stockLineRepository.listOpen(companyId)).map((l) => ({ id: l.id, movementId: l.movementId, job: l.job, customer: l.customer, pieces: l.pieces, location: l.location, status: l.status, closedAt: l.closedAt }));
  }
}

export const stockCountService = new StockCountService();
