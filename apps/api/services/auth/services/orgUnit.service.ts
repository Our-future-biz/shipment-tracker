import { APIError } from "encore.dev/api";
import { isUniqueViolation } from "../../../lib/db/errors";
import { countryName } from "../../../lib/geo/format";
import { departmentRepository, branchRepository, countryRepository, inOrgUnitTurn, locationRepository, type OrgUnitTurn } from "../repositories/orgUnit.repository";
import type { Place } from "../../../lib/geo/place";
import { isAirportCode, searchAirports, type Airport } from "../../../lib/geo/airports";
import { isTerminalCode, searchInlandTerminals, searchTerminals, type InlandTerminal, type Terminal } from "../../../lib/geo/terminals";
import { ENGLISH_PLACE_NAMES } from "../../../lib/geo/placeAliases";
import { branchCountryCode } from "../lib/branchCountry";
import { announcementService } from "./announcement.service";
import { requireUnitName, writesChange } from "../lib/orgUnitChange";
import { locationPickRepository } from "../repositories/locationPick.repository";
import { pickCode, type PickCounts } from "../../../lib/geo/picks";

/** The user picking or searching a place: their own picks rank their lists. */
export interface Picker {
  companyId: string;
  userId: string;
}

export interface DepartmentInfo {
  id: string;
  name: string;
}

export interface BranchInfo {
  id: string;
  name: string;
  country: string;
  countryCode: string | null;
  locationId: number | null;
  city: string | null;
}

export interface BranchInput {
  name: string;
  // One of the company's countries, by code.
  countryCode: string;
  // The UN/LOCODE place (its Record ID) the branch is in; it must lie in that country.
  locationId: number;
}

// What the dialog of an edit showed when it opened. With it, a save changes only what its user changed, and is
// refused where a colleague changed the same thing meanwhile; without it (an older page) it writes all it holds.
export interface DepartmentShown {
  name: string;
}
export interface BranchShown {
  name: string;
  countryCode: string | null;
  locationId: number | null;
}
export interface CountryShown {
  code: string;
}

// A UN/LOCODE place as the city pickers list it.
export interface LocationInfo {
  id: number;
  code: string;
  name: string;
  nameAscii: string;
  subdivisionName: string | null;
  // Its English names where the release gives another one ("Prague" for Praha).
  englishNames?: string[];
}

// A UN/LOCODE place as shipments and quotes use it, written "Name (CODE)".
export type PlaceInfo = Place;

/** What a place picker asks for: "sea" lists the seaports first (a sea quote's or job's POL / POD). */
export type PlaceSearchMode = "sea";

export interface PlaceCandidateQuery {
  // The written name (accents are folded here).
  name: string;
  countryCode?: string;
  // The state or province, as the location table names it.
  subdivision?: string;
}

const asciiFold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
// LIKE wildcards in typed text match literally.
const likeSafe = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

type BranchRow = { id: string; name: string; country: string; countryCode: string | null; locationId: number | null; city: string | null };

const toBranchInfo = (b: BranchRow): BranchInfo => ({
  id: b.id,
  name: b.name,
  country: b.country,
  countryCode: branchCountryCode(b),
  locationId: b.locationId,
  city: b.city,
});

export interface CountryInfo {
  id: string;
  code: string;
  name: string;
}

export interface CountryInput {
  // ISO 3166-1 alpha-2; the name comes from the server's country list.
  code: string;
}

/** The ocean (CY) and inland terminals matching typed text. */
export interface TerminalMatches {
  terminals: Terminal[];
  inland: InlandTerminal[];
}

function requireCountry(input: CountryInput): { code: string; name: string } {
  const code = input.code.trim().toUpperCase();
  const name = countryName(code);
  if (!name) throw APIError.invalidArgument(`Unknown country code ${code}`);
  return { code, name };
}

function requireText(value: string | undefined, field: string): string {
  const text = value?.trim();
  if (!text) throw APIError.invalidArgument(`${field} is required`);
  return text;
}

/** Whether a number can be a record's id: a whole one that its integer column holds. */
const isRecordId = (id: number): boolean => Number.isInteger(id) && id > 0 && id <= 2_147_483_647;

type BranchCity = Awaited<ReturnType<typeof locationRepository.getById>> | null;

/** A branch's country and city as one value, to compare. */
const placeKey = (b: { country?: string; countryCode: string | null; locationId: number | null }): string => `${(branchCountryCode(b) ?? "").trim().toUpperCase()}:${b.locationId ?? ""}`;

/**
 * The name an edit writes, or null when it leaves the stored one: the user did not change it (`shown`, what the
 * dialog showed; for an older page, which does not say, the stored one), so one longer than the limit stays.
 */
function nameToWrite(typed: string, stored: string, shown: string | undefined, what: string): string | null {
  const before = shown ?? stored;
  // Compared as typed: "Sea  Import" put right to "Sea Import" is a change.
  if (typed === before) return null;
  const next = requireUnitName(typed);
  return writesChange(next, before, stored, what) ? next : null;
}

// The live rows are unique by (company, lower(name)); surface that as a readable error.
async function guardDuplicate<T>(what: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw APIError.alreadyExists(`A ${what} with this name already exists`);
    }
    throw err;
  }
}

class OrgUnitService {
  async listDepartments(companyId: string): Promise<DepartmentInfo[]> {
    const rows = await departmentRepository.listByName(companyId);
    return rows.map((d) => ({ id: d.id, name: d.name }));
  }

  async createDepartment(companyId: string, input: { name: string }): Promise<DepartmentInfo> {
    const name = requireUnitName(input.name);
    const row = await guardDuplicate("department", () => departmentRepository.createForCompany(companyId, { name }));
    return { id: row.id, name: row.name };
  }

  async updateDepartment(id: string, companyId: string, input: { name: string; expected?: DepartmentShown }): Promise<DepartmentInfo> {
    const row = await guardDuplicate("department", () =>
      inOrgUnitTurn(companyId, async ({ departments }) => {
        const stored = await departments.getByIdForCompany(id, companyId);
        if (!stored) throw APIError.notFound("Department not found");
        const name = nameToWrite(input.name, stored.name, input.expected?.name, "this department");
        return name === null ? stored : departments.updateForCompany(id, companyId, { name });
      }),
    );
    if (!row) throw APIError.notFound("Department not found");
    return { id: row.id, name: row.name };
  }

  // Its people become unassigned with it, or it stays.
  async deleteDepartment(id: string, companyId: string): Promise<void> {
    await inOrgUnitTurn(companyId, async ({ departments, users }) => {
      const row = await departments.softDeleteForCompany(id, companyId);
      if (!row) throw APIError.notFound("Department not found");
      await users.clearDepartment(companyId, id);
    });
  }

  async listBranches(companyId: string): Promise<BranchInfo[]> {
    const rows = await branchRepository.listByName(companyId);
    return rows.map(toBranchInfo);
  }

  // Where a branch is, as it is stored: the country's name (the country noticeboard matches on it)
  // and the city's name are copied from the country and the place picked.
  // The city is read before the turn, which would else hold one connection while it waits for another.
  private async branchPlace(companyId: string, input: BranchInput, location: BranchCity, { countries }: OrgUnitTurn) {
    const countryCode = requireText(input.countryCode, "countryCode").toUpperCase();
    const country = await countries.findByCode(companyId, countryCode);
    if (!country) throw APIError.invalidArgument("Choose one of the organization's countries");
    if (!location || location.countryCode !== countryCode) throw APIError.invalidArgument("Choose a city in this country");
    return { country: country.name, countryCode, locationId: location.id, city: location.name };
  }

  private async cityOf(input: BranchInput): Promise<BranchCity> {
    return isRecordId(input.locationId) ? locationRepository.getById(input.locationId) : null;
  }

  async createBranch(companyId: string, input: BranchInput): Promise<BranchInfo> {
    const name = requireUnitName(input.name);
    const city = await this.cityOf(input);
    const row = await guardDuplicate("branch", () =>
      inOrgUnitTurn(companyId, async (units) => units.branches.createForCompany(companyId, { name, ...(await this.branchPlace(companyId, input, city, units)) })),
    );
    return toBranchInfo(row);
  }

  async updateBranch(id: string, companyId: string, input: BranchInput & { expected?: BranchShown }): Promise<BranchInfo> {
    const { expected } = input;
    const city = await this.cityOf(input);
    const { stored, row } = await guardDuplicate("branch", () =>
      inOrgUnitTurn(companyId, async (units) => {
        const stored = await units.branches.getByIdForCompany(id, companyId);
        if (!stored) throw APIError.notFound("Branch not found");
        const name = nameToWrite(input.name, stored.name, expected?.name, "this branch");
        // The city belongs to its country, so the two are changed, or left alone, together.
        const placeChanged = !expected || writesChange(placeKey(input), placeKey(expected), placeKey(stored), "this branch");
        const patch = { ...(name !== null && { name }), ...(placeChanged && (await this.branchPlace(companyId, input, city, units))) };
        return { stored, row: Object.keys(patch).length ? await units.branches.updateForCompany(id, companyId, patch) : stored };
      }),
    );
    if (!row) throw APIError.notFound("Branch not found");
    // Its people now see the notices for the new country: the old ones are not put on them to confirm.
    if (branchCountryCode(row) !== branchCountryCode(stored)) await announcementService.waiveEarlierAtBranch(companyId, stored);
    return toBranchInfo(row);
  }

  /** How many noticeboard posts, for both this branch and its country, its users stop seeing once it is in `countryCode`. */
  async countNoticesLostByMove(id: string, companyId: string, countryCode: string): Promise<number> {
    const branch = await branchRepository.getByIdForCompany(id, companyId);
    if (!branch) throw APIError.notFound("Branch not found");
    const to = requireText(countryCode, "countryCode").toUpperCase();
    const from = branchCountryCode(branch);
    if (!from || from === to) return 0;
    return branchRepository.countNoticesLostByMove(companyId, id, from, to);
  }

  async listLocations(countryCode: string): Promise<LocationInfo[]> {
    const places = await locationRepository.listByCountry(requireText(countryCode, "countryCode").toUpperCase());
    return places.map((p) => (ENGLISH_PLACE_NAMES[p.code] ? { ...p, englishNames: [...ENGLISH_PLACE_NAMES[p.code]!] } : p));
  }

  // `pickedBy`: the user searching, whose most picked places are listed first.
  // By sea (`mode` "sea": the Port of Loading / Discharge of a sea quote or job), seaports first.
  async searchPlaces(query: string, countryCode?: string, pickedBy?: Picker, mode?: PlaceSearchMode): Promise<PlaceInfo[]> {
    const q = likeSafe(asciiFold(query ?? ""));
    if (q.length < 2) return [];
    return locationRepository.search(q, countryCode ? countryCode.toUpperCase() : null, 30, pickedBy, mode === "sea");
  }

  // IATA airports, offered beside the places when a quote or shipment goes by air. Searched in
  // memory: the snapshot ships with the code, not in the database. The user's most picked first.
  async searchAirports(query: string, pickedBy?: Picker): Promise<Airport[]> {
    if ((query ?? "").trim().length < 2) return [];
    return searchAirports(query, 30, await this.picksOf(pickedBy));
  }

  // Ocean container terminals (CYs), and inland terminals (dry ports, rail and intermodal
  // terminals), offered beside the places as the Origin and Destination of a sea quote or shipment.
  // In memory too, like the airports; the user's most picked first.
  async searchTerminals(query: string, pickedBy?: Picker): Promise<TerminalMatches> {
    if ((query ?? "").trim().length < 2) return { terminals: [], inland: [] };
    const picks = await this.picksOf(pickedBy);
    return { terminals: searchTerminals(query, 30, picks), inland: searchInlandTerminals(query, 30, picks) };
  }

  /** One more pick of a place, airport or terminal code by the user, so their pickers list it sooner. */
  async recordPick(code: string, by: Picker): Promise<void> {
    const known = pickCode(code);
    if (!known || !(await this.isKnownCode(known))) throw APIError.invalidArgument("code must be a known UN/LOCODE, IATA airport or terminal code");
    await locationPickRepository.record(by.companyId, by.userId, known);
  }

  // Only codes the pickers offer are counted: made-up codes would only grow the table.
  private async isKnownCode(code: string): Promise<boolean> {
    if (isAirportCode(code) || isTerminalCode(code)) return true;
    return /^[A-Z]{2}[A-Z0-9]{3}$/.test(code) && (await locationRepository.findByCodes([code])).length > 0;
  }

  private async picksOf(pickedBy?: Picker): Promise<PickCounts | undefined> {
    return pickedBy ? locationPickRepository.countsFor(pickedBy.companyId, pickedBy.userId) : undefined;
  }

  /** The known places among `codes`; with `sea`, a carrier code named as its port (mock council S4-2). */
  async placesByCodes(codes: string[], sea = false): Promise<PlaceInfo[]> {
    const clean = [...new Set(codes.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(c)))];
    return locationRepository.findByCodes(clean, sea);
  }

  async placeCandidates(queries: PlaceCandidateQuery[]): Promise<PlaceInfo[][]> {
    return Promise.all(
      queries.map((q) => {
        const name = likeSafe(asciiFold(q.name));
        if (name.length < 2) return [];
        return locationRepository.findCandidates(name, q.countryCode ? q.countryCode.toUpperCase() : null, 25, q.subdivision);
      }),
    );
  }

  async deleteBranch(id: string, companyId: string): Promise<void> {
    await inOrgUnitTurn(companyId, async ({ branches, users }) => {
      const row = await branches.softDeleteForCompany(id, companyId);
      if (!row) throw APIError.notFound("Branch not found");
      await users.clearBranch(companyId, id);
    });
  }

  async listCountries(companyId: string): Promise<CountryInfo[]> {
    const rows = await countryRepository.listByName(companyId);
    return rows.map((c) => ({ id: c.id, code: c.code, name: c.name }));
  }

  async createCountry(companyId: string, input: CountryInput): Promise<CountryInfo> {
    const values = requireCountry(input);
    const row = await guardDuplicate("country", () => countryRepository.createForCompany(companyId, values));
    return { id: row.id, code: row.code, name: row.name };
  }

  async updateCountry(id: string, companyId: string, input: CountryInput & { expected?: CountryShown }): Promise<CountryInfo> {
    const values = requireCountry(input);
    const { expected } = input;
    const row = await guardDuplicate("country", () =>
      inOrgUnitTurn(companyId, async ({ branches, countries }) => {
        const before = await countries.getByIdForCompany(id, companyId);
        if (!before) throw APIError.notFound("Country not found");
        if (expected && !writesChange(values.code, expected.code, before.code, "this country")) return before;
        // Branches carry their country and a city in it, so the country can't change under them.
        if (values.code !== before.code) {
          const inside = await branches.countInCountry(companyId, before);
          if (inside > 0) {
            throw APIError.failedPrecondition(
              `${before.name} still has ${inside} branch${inside === 1 ? "" : "es"}. Move or remove them before changing the country.`,
            );
          }
        }
        return countries.updateForCompany(id, companyId, values);
      }),
    );
    if (!row) throw APIError.notFound("Country not found");
    return { id: row.id, code: row.code, name: row.name };
  }

  // A country that branches are still in can't be removed: they would point at nothing.
  async deleteCountry(id: string, companyId: string): Promise<void> {
    await inOrgUnitTurn(companyId, async ({ branches, countries }) => {
      const country = await countries.getByIdForCompany(id, companyId);
      if (!country) throw APIError.notFound("Country not found");
      const inside = await branches.countInCountry(companyId, country);
      if (inside > 0) {
        throw APIError.failedPrecondition(`${country.name} still has ${inside} branch${inside === 1 ? "" : "es"}. Move or remove them first.`);
      }
      await countries.softDeleteForCompany(id, companyId);
    });
  }
}

export const orgUnitService = new OrgUnitService();
