import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { publicHolidayRepository } from "../repositories/publicHoliday.repository";
import type { NewPublicHolidayRecord, PublicHolidayRecord } from "../schemas/publicHoliday.schema";
import { codeOfRow, countryName, otherCodesThan } from "../lib/countries";
import { cleanRow, isUsableRow, rowKey, rowProblem, withKnownCode } from "../lib/rows";
import { userNameOf } from "../lib/userName";
import { addDays, isRealYmd } from "../../../lib/businessDate";
import type { HolidayImportResult, HolidayItem, HolidayRowInput } from "../interfaces/interfaces";

const toRow = (r: PublicHolidayRecord): HolidayRowInput => ({
  country: r.country,
  countryCode: r.countryCode,
  nationalHoliday: r.nationalHoliday,
  nationalStart: r.nationalStart ?? "",
  nationalEnd: r.nationalEnd ?? "",
  regionalHoliday: r.regionalHoliday,
  regionalStart: r.regionalStart ?? "",
  regionalEnd: r.regionalEnd ?? "",
  regions: r.regions,
});

class HolidaysService {
  async list(companyId: string): Promise<HolidayItem[]> {
    const rows = await publicHolidayRepository.listAllForCompany(companyId);
    return rows.map((r) => ({
      ...toRow(r),
      id: r.id,
      countryName: countryName(r),
      knownCode: codeOfRow(r),
      source: r.source,
      createdAt: r.createdAt.toISOString(),
      createdByName: r.createdByName,
    }));
  }

  // Saves reviewed rows. Rows already in the list (same values in every column) and rows
  // without a country and a dated holiday are skipped, so the same file can be uploaded twice.
  // Dates that can't be right (an end before its start) stop the whole save, naming the row.
  async import(companyId: string, userId: string, input: HolidayRowInput[] | undefined, source: string | undefined): Promise<HolidayImportResult> {
    const rows = (input ?? []).map((raw) => withKnownCode(cleanRow(raw)).row);
    for (const row of rows) {
      const problem = isUsableRow(row) && rowProblem(row);
      if (problem) throw APIError.invalidArgument(`${row.nationalHoliday || row.regionalHoliday} (${row.country || row.countryCode}): ${problem} Nothing was saved.`);
    }
    if (!rows.length) return { added: 0, skipped: 0 };
    const createdByName = await userNameOf(userId);
    let added = 0;
    await publicHolidayRepository.addToList(companyId, (listed) => {
      const known = new Set(listed.map((r) => rowKey(toRow(r))));
      const fresh: NewPublicHolidayRecord[] = [];
      for (const r of rows) {
        const key = rowKey(r);
        if (!isUsableRow(r) || known.has(key)) continue;
        known.add(key);
        fresh.push({
          ...r,
          companyId,
          source: (source ?? "").trim(),
          nationalStart: r.nationalStart || null,
          nationalEnd: r.nationalEnd || null,
          regionalStart: r.regionalStart || null,
          regionalEnd: r.regionalEnd || null,
          createdById: userId,
          createdByName,
        });
      }
      added = fresh.length;
      return fresh;
    });
    return { added, skipped: rows.length - added };
  }

  // The company's uploaded national holidays of a country (ISO code; none of a few regions only) as single
  // yyyy-mm-dd days within from..to, sorted and without repeats. Callers add them to the
  // statutory calendar in lib/workingDays.ts, which already knows the Czech and Slovak days set by law.
  async nationalDates(companyId: string, countryCode: string, from: string, to: string): Promise<string[]> {
    if (!/^[A-Z]{2}$/.test(countryCode)) throw APIError.invalidArgument("The country must be a two-letter code (e.g. SK)");
    if (!isRealYmd(from) || !isRealYmd(to)) throw APIError.invalidArgument("From and to must be real dates (YYYY-MM-DD)");
    if (from > to) throw APIError.invalidArgument("From must not be after to");
    const rows = await publicHolidayRepository.listNationalOverlapping(companyId, otherCodesThan(countryCode), from, to);
    const dates = new Set<string>();
    for (const r of rows) {
      if (!r.nationalStart || codeOfRow(r) !== countryCode) continue;
      // An end before the start (saved before it was refused) is a typo: one day.
      const last = r.nationalEnd && r.nationalEnd > r.nationalStart ? r.nationalEnd : r.nationalStart;
      for (let d = r.nationalStart; d <= last && d <= to; d = addDays(d, 1)) if (d >= from) dates.add(d);
    }
    return [...dates].sort();
  }

  /** When the company's list last changed, for whoever keeps something counted from it. "" for an empty one. */
  async lastChange(companyId: string): Promise<string> {
    return (await publicHolidayRepository.lastChange(companyId))?.toISOString() ?? "";
  }

  async remove(id: string, companyId: string, userId: string): Promise<void> {
    const row = await publicHolidayRepository.deleteBy(id, companyId, { id: userId, name: await userNameOf(userId) });
    if (!row) throw APIError.notFound("Holiday not found");
    log.info("holiday deleted", { companyId, holidayId: id, userId });
  }
}

export const holidaysService = new HolidaysService();
