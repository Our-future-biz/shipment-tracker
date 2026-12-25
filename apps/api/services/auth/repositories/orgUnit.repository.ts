import { and, arrayContains, asc, eq, inArray, isNull, not, or, sql } from "drizzle-orm";
import { TenantRepository, type AnyDb } from "../../../lib/db/repository";
import { db } from "../db/db";
import { departmentTable, branchTable, countryTable } from "../schemas/orgUnit.schema";
import { announcementTable } from "../schemas/announcement.schema";
import { UserRepository } from "./user.repository";
import { locationTable } from "../schemas/location.schema";
import type { Place } from "../../../lib/geo/place";
import { CARRIER_PORT_NAMES, carrierCodeWhere, carrierPortsNamed } from "../../../lib/geo/carrierPorts";
import { placesNamedInEnglish, placesWithEnglishName } from "../../../lib/geo/placeAliases";

class DepartmentRepository extends TenantRepository<typeof departmentTable> {
  constructor(conn: AnyDb = db) {
    super(conn, departmentTable, "department");
  }

  async listByName(companyId: string) {
    return this.db
      .select()
      .from(departmentTable)
      .where(and(eq(departmentTable.companyId, companyId), isNull(departmentTable.deletedAt)))
      .orderBy(asc(departmentTable.name));
  }

  // The names of these departments, the removed ones too: a notice keeps naming whom it was for after one
  // of them is deleted (review of system-23).
  async namesByIds(companyId: string, ids: readonly string[]) {
    if (!ids.length) return [];
    return this.db
      .select({ id: departmentTable.id, name: departmentTable.name })
      .from(departmentTable)
      .where(and(eq(departmentTable.companyId, companyId), inArray(departmentTable.id, [...ids])));
  }
}

class BranchRepository extends TenantRepository<typeof branchTable> {
  constructor(conn: AnyDb = db) {
    super(conn, branchTable, "branch");
  }

  async listByName(companyId: string) {
    return this.db
      .select()
      .from(branchTable)
      .where(and(eq(branchTable.companyId, companyId), isNull(branchTable.deletedAt)))
      .orderBy(asc(branchTable.name));
  }

  // The names and countries of these branches, the removed ones too (as departmentRepository.namesByIds).
  async namesByIds(companyId: string, ids: readonly string[]) {
    if (!ids.length) return [];
    return this.db
      .select({ id: branchTable.id, name: branchTable.name, country: branchTable.country, countryCode: branchTable.countryCode })
      .from(branchTable)
      .where(and(eq(branchTable.companyId, companyId), inArray(branchTable.id, [...ids])));
  }

  // Branches in a country: by its code, or — for branches saved before codes — by its name.
  async countInCountry(companyId: string, country: { code: string; name: string }): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(branchTable)
      .where(
        and(
          eq(branchTable.companyId, companyId),
          isNull(branchTable.deletedAt),
          or(
            eq(branchTable.countryCode, country.code),
            and(isNull(branchTable.countryCode), sql`lower(${branchTable.country}) = lower(${country.name})`),
          ),
        ),
      );
    return row?.n ?? 0;
  }

  // Notices for both this branch and the country it is in, which stop reaching it once it is in `to`: a reader has
  // to be in one of a notice's countries and in one of its branches (lib/announcementAudience isAddressedTo).
  async countNoticesLostByMove(companyId: string, branchId: string, from: string, to: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(announcementTable)
      .where(
        and(
          eq(announcementTable.companyId, companyId),
          isNull(announcementTable.deletedAt),
          eq(announcementTable.scope, "audience"),
          arrayContains(announcementTable.branchIds, [branchId]),
          arrayContains(announcementTable.countryCodes, [from]),
          not(arrayContains(announcementTable.countryCodes, [to])),
        ),
      );
    return row?.n ?? 0;
  }
}

class CountryRepository extends TenantRepository<typeof countryTable> {
  constructor(conn: AnyDb = db) {
    super(conn, countryTable, "country");
  }

  async listByName(companyId: string) {
    return this.db
      .select()
      .from(countryTable)
      .where(and(eq(countryTable.companyId, companyId), isNull(countryTable.deletedAt)))
      .orderBy(asc(countryTable.name));
  }

  // The names of these countries, the removed ones too (as departmentRepository.namesByIds). A country removed
  // and picked again has a row for each time: the live one comes first, then the one removed last.
  async namesByCodes(companyId: string, codes: readonly string[]) {
    if (!codes.length) return [];
    return this.db
      .select({ code: countryTable.code, name: countryTable.name })
      .from(countryTable)
      .where(and(eq(countryTable.companyId, companyId), inArray(countryTable.code, [...codes])))
      .orderBy(sql`${countryTable.deletedAt} DESC NULLS FIRST`);
  }

  async findByCode(companyId: string, code: string) {
    const [row] = await this.db
      .select()
      .from(countryTable)
      .where(and(eq(countryTable.companyId, companyId), eq(countryTable.code, code), isNull(countryTable.deletedAt)))
      .limit(1);
    return row ?? null;
  }
}

// A column of a place as the pickers show it, `shown` naming the codes whose value differs. The
// values go in as bound parameters, so a name such as "Xi'an" can never break the SQL (review of
// user council step 3, minor 3); only the column names, fixed here, are written into it.
const byCode = (column: "name" | "name_ascii" | "subdivision_name", shown: Readonly<Record<string, string>>) =>
  sql`CASE "location"."code" ${sql.join(
    Object.entries(shown).map(([code, value]) => sql`WHEN ${code} THEN ${value}`),
    sql` `,
  )} ELSE ${sql.raw(`"location"."${column}"`)} END`;

// A place's name as the pickers show it: the carrier codes the release gives an airport (CNSHA, …)
// by their port's name (lib/geo/carrierPorts).
const shownName = (column: "name" | "name_ascii") => byCode(column, CARRIER_PORT_NAMES);

// Where a picker says a place is: a carrier code says so, and its port's own code, so the two
// "Shanghai" rows of the sea pickers are told apart (review of user council step 3, M2).
const CARRIER_CODE_WHERE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.keys(CARRIER_PORT_NAMES).flatMap((code) => {
    const where = carrierCodeWhere(code);
    return where ? [[code, where]] : [];
  }),
);
const shownSubdivision = () => byCode("subdivision_name", CARRIER_CODE_WHERE);

// UN/LOCODE places: reference data, the same for every company.
class LocationRepository {
  async listByCountry(countryCode: string) {
    return db
      .select({
        id: locationTable.id,
        code: locationTable.code,
        name: locationTable.name,
        nameAscii: locationTable.nameAscii,
        subdivisionName: locationTable.subdivisionName,
      })
      .from(locationTable)
      .where(eq(locationTable.countryCode, countryCode))
      .orderBy(asc(locationTable.name), asc(locationTable.subdivisionName));
  }

  async getById(id: number) {
    const [row] = await db.select().from(locationTable).where(eq(locationTable.id, id)).limit(1);
    return row ?? null;
  }

  private readonly placeColumns = {
    code: locationTable.code,
    countryCode: locationTable.countryCode,
    name: locationTable.name,
    subdivisionName: locationTable.subdivisionName,
  };

  // The same, named as the pickers show a place.
  private readonly shownColumns = { ...this.placeColumns, name: sql<string>`${shownName("name")}` };

  /**
   * Places worldwide whose code or name starts with the text (or a word of the name does), for
   * the place pickers. With `seaports` (the Port of Loading / Discharge of a sea quote or job), the
   * seaports come first and the other places after them, each in the order below (user council
   * O1 / S10, owner's answer Q3: "Hamburg" no longer lists towns in Oregon before Hamburg's port).
   * With `pickedBy`, the places that user picked most come first (location_pick); then the exact
   * code, then names that start with the text. The carrier codes the release gives an airport are
   * named, found and ranked by their port's name (CNSHA as "Shanghai"), and say where they are as
   * "carrier code for Shanghai port CNSGH" (the subdivision the pickers show at the side) - by sea
   * only: by air or road CNSHA is the Hongqiao airport, and keeps the release's name and place
   * (mock council S4-2). By sea a carrier code also comes before its port's own code, as the one
   * B/Ls and carriers use (mock council S4-Q1 / R16: "Shanghai" offers CNSHA first, then CNSGH).
   * A place is also found by its English name where the release gives another (lib/geo/placeAliases:
   * "Prague" finds Praha, CZPRG), in every picker. `query` is ASCII-folded by the caller, matching `name_ascii`.
   */
  async search(query: string, countryCode: string | null, limit: number, pickedBy?: { companyId: string; userId: string }, seaports = false) {
    const prefix = `${query}%`;
    const inCountry = countryCode ? sql`AND country_code = ${countryCode}` : sql``;
    const picks = pickedBy
      ? sql`LEFT JOIN location_pick lp ON lp.code = p.code AND lp.company_id = ${pickedBy.companyId} AND lp.user_id = ${pickedBy.userId}`
      : sql`LEFT JOIN (SELECT NULL::text AS code, 0 AS picks) lp ON false`;
    // Read only when asked, so the other pickers never depend on the column (migration 0024).
    const seaportColumn = seaports ? sql`, is_seaport` : sql``;
    const portsFirst = seaports ? sql`p.is_seaport DESC,` : sql``;
    // The typed text without the caller's LIKE escapes, for the port names of the carrier codes (by sea only).
    const carrierCodes = seaports ? carrierPortsNamed(query.replace(/\\([\\%_])/g, "$1")) : [];
    const carrierList = sql.join(carrierCodes.map((c) => sql`${c}`), sql`, `);
    const carrierPorts = carrierCodes.length ? sql` OR code IN (${carrierList})` : sql``;
    const carrierFirst = carrierCodes.length ? sql` CASE WHEN p.code IN (${carrierList}) THEN 0 ELSE 1 END,` : sql``;
    // A place known by an English name the release does not give it ("Prague" for Praha), by every picker; before the
    // places of that very name when the text is the whole of it - the towns called Hanover or Athens in America stood above
    // Hannover and Athinai, out of sight in the open list (COL-2659, COL-2668) - else ranked as a name the text starts ("Ge" for Genoa).
    const typed = query.replace(/\\([\\%_])/g, "$1");
    const englishCodes = placesNamedInEnglish(typed);
    const englishList = sql.join(englishCodes.map((c) => sql`${c}`), sql`, `);
    const englishNamed = englishCodes.length ? sql` OR code IN (${englishList})` : sql``;
    const englishWhole = placesWithEnglishName(typed);
    const englishStart = englishCodes.filter((c) => !englishWhole.includes(c));
    const englishWholeRank = englishWhole.length ? sql` WHEN p.code IN (${sql.join(englishWhole.map((c) => sql`${c}`), sql`, `)}) THEN 1` : sql``;
    const englishStartRank = englishStart.length ? sql` WHEN p.code IN (${sql.join(englishStart.map((c) => sql`${c}`), sql`, `)}) THEN 3` : sql``;
    const name = seaports ? shownName("name") : sql`name`;
    const nameAscii = seaports ? shownName("name_ascii") : sql`name_ascii`;
    const subdivision = seaports ? shownSubdivision() : sql`subdivision_name`;
    const result = await db.execute<Place & Record<string, unknown>>(sql`
      SELECT p.code, p.country_code AS "countryCode", p.name, p.subdivision_name AS "subdivisionName" FROM (
        SELECT DISTINCT ON (code) code, country_code, ${name} AS name, ${nameAscii} AS name_ascii, ${subdivision} AS subdivision_name${seaportColumn} FROM location
        WHERE (code ILIKE ${prefix} OR name_ascii ILIKE ${prefix} OR name_ascii ILIKE ${`% ${query}%`} OR name_ascii ILIKE ${`%(${query}%`}${carrierPorts}${englishNamed}) ${inCountry}
        ORDER BY code, id
      ) p
      ${picks}
      ORDER BY ${portsFirst}${carrierFirst} COALESCE(lp.picks, 0) DESC,
        CASE WHEN p.code ILIKE ${query} THEN 0${englishWholeRank} WHEN p.name_ascii ILIKE ${query} THEN 2 WHEN p.name_ascii ILIKE ${prefix} THEN 3${englishStartRank} ELSE 4 END,
        length(p.name), p.name, p.code
      LIMIT ${limit}`);
    return result.rows;
  }

  /**
   * One row per known code (the first-listed name where a code has several). With `sea` (the ocean
   * tariffs' ports, the places of a sea document) a carrier code is named as its port, as the sea
   * pickers name it; otherwise as the release lists it: document reading looks codes up whatever the
   * mode, and by air or road "Shanghai Hongqiao International Apt (CNSHA)" is the airport (mock council
   * S4-2, system-21 review).
   */
  async findByCodes(codes: string[], sea = false) {
    if (codes.length === 0) return [];
    return db
      .selectDistinctOn([locationTable.code], sea ? this.shownColumns : this.placeColumns)
      .from(locationTable)
      .where(inArray(locationTable.code, codes))
      .orderBy(locationTable.code, asc(locationTable.id));
  }

  /**
   * Places a written name could mean: the same name, a name starting with it ("Shanghai" →
   * "Shanghai Pt", "Nagoya" → "Nagoya, Aichi") or carrying it in brackets ("Ostend (Oostende)").
   * `name` is ASCII-folded.
   */
  async findCandidates(name: string, countryCode: string | null, limit: number, subdivision?: string) {
    return db
      .selectDistinctOn([locationTable.code], this.placeColumns)
      .from(locationTable)
      .where(
        and(
          countryCode ? eq(locationTable.countryCode, countryCode) : undefined,
          subdivision ? eq(locationTable.subdivisionName, subdivision) : undefined,
          sql`(${locationTable.nameAscii} ILIKE ${name} OR ${locationTable.nameAscii} ILIKE ${`${name} %`} OR ${locationTable.nameAscii} ILIKE ${`${name},%`} OR ${locationTable.nameAscii} ILIKE ${`%(${name})%`})`,
        ),
      )
      .orderBy(locationTable.code, asc(locationTable.id))
      .limit(limit);
  }
}

/** The org units and the users in them, on the connection of one transaction. */
export interface OrgUnitTurn {
  departments: DepartmentRepository;
  branches: BranchRepository;
  countries: CountryRepository;
  users: UserRepository;
}

/**
 * Runs `work` in one transaction that holds the company's org units: two changes made at the same moment are
 * made one after the other, so no branch is added to a country that is just being removed, and a unit is
 * removed together with its people's assignment to it, or not at all.
 */
export async function inOrgUnitTurn<T>(companyId: string, work: (units: OrgUnitTurn) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`org-units:${companyId}`}))`);
    return work({
      departments: new DepartmentRepository(tx),
      branches: new BranchRepository(tx),
      countries: new CountryRepository(tx),
      users: new UserRepository(tx),
    });
  });
}

export const departmentRepository = new DepartmentRepository();
export const branchRepository = new BranchRepository();
export const countryRepository = new CountryRepository();
export const locationRepository = new LocationRepository();
