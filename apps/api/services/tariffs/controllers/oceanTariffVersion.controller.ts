import { api, APIError, type Query } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { Max, MaxLen, Min, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { OceanLayout, TariffFile } from "../interfaces/interfaces";
import { oceanTariffService, type OceanRatePage, type OceanTariffVersionDetail } from "../services/oceanTariff.service";

interface OceanVersionRequest {
  versionId: string;
}

interface OceanVersionResponse {
  version: OceanTariffVersionDetail;
}

// One version with its layout, findings, the first rows of its file and its port names.
export const oceanVersionGet = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/ocean/versions/:versionId" },
  async ({ versionId }: OceanVersionRequest): Promise<OceanVersionResponse> => {
    return { version: await oceanTariffService.version(getAuthData()!.companyID, versionId) };
  },
);

interface OceanRatesRequest {
  versionId: string;
  /** Words to find in the port names, the transshipment port or the port of discharge's code */
  search?: Query<string & MaxLen<200>>;
  /** One table, by its index in the layout */
  table?: Query<number & Min<0>>;
  offset?: Query<number & Min<0>>;
  limit?: Query<number & Min<1> & Max<500>>;
}

// Min and Max let a number such as 1.5 through, which the database would fail on.
function requireWhole(numbers: Record<string, number | undefined>): void {
  for (const [name, n] of Object.entries(numbers)) if (n !== undefined && !Number.isInteger(n)) throw APIError.invalidArgument(`${name} must be a whole number`);
}

// A page of a version's rates in table and sheet order.
export const oceanVersionRates = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/ocean/versions/:versionId/rates" },
  async ({ versionId, search, table, offset, limit }: OceanRatesRequest): Promise<OceanRatePage> => {
    requireWhole({ table, offset, limit });
    return oceanTariffService.rates(getAuthData()!.companyID, versionId, { search: search?.trim() || undefined, table, offset: offset ?? 0, limit: limit ?? 100 });
  },
);

interface OceanLayoutRequest {
  versionId: string;
  layout: OceanLayout;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Reads a draft's file again with a corrected layout (manager).
export const oceanVersionLayout = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/ocean/versions/:versionId/layout" },
  async ({ versionId, layout, seenAt }: OceanLayoutRequest): Promise<OceanVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await oceanTariffService.relayout(actor, versionId, layout, seenAt) };
  },
);

interface OceanPortSetRequest {
  versionId: string;
  side: "pol" | "pod";
  /** The port name as the version lists it. MaxLen counts bytes; drafts read before names were cut to 200 characters hold longer ones. */
  name: string & MinLen<1> & MaxLen<4000>;
  /** The UN/LOCODE it means; null leaves its rates out. Its length is checked with its form, so the refusal says what is wrong. */
  code: string | null;
}

// Sets what a port name of a draft means (manager): a place picked, or none.
export const oceanVersionPort = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/ocean/versions/:versionId/ports" },
  async ({ versionId, ...req }: OceanPortSetRequest): Promise<OceanVersionResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    return { version: await oceanTariffService.setPort(companyID, versionId, req) };
  },
);

interface OceanApproveRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Approves a draft without errors and with every port matched (manager).
export const oceanVersionApprove = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/ocean/versions/:versionId/approve" },
  async ({ versionId, seenAt }: OceanApproveRequest): Promise<OceanVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await oceanTariffService.approve(actor, versionId, seenAt) };
  },
);

interface OceanDatesRequest {
  versionId: string;
  /** The first day it prices, YYYY-MM-DD */
  validFrom: string & MaxLen<10>;
  /** The last day it prices, YYYY-MM-DD; null for no end */
  validTo: (string & MaxLen<10>) | null;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Changes an approved version's dates (manager); they must not overlap another active version of the tariff.
export const oceanVersionDates = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/ocean/versions/:versionId/dates" },
  async ({ versionId, seenAt, ...dates }: OceanDatesRequest): Promise<OceanVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await oceanTariffService.setDates(actor, versionId, dates, seenAt) };
  },
);

interface OceanDiscardRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Throws a draft away (manager).
export const oceanVersionDiscard = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/ocean/versions/:versionId/discard" },
  async ({ versionId, seenAt }: OceanDiscardRequest): Promise<void> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    await oceanTariffService.discard(companyID, versionId, seenAt);
  },
);

interface OceanSourceResponse {
  file: TariffFile;
}

// The file a version was read from, as uploaded.
export const oceanVersionSource = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/ocean/versions/:versionId/source" },
  async ({ versionId }: OceanVersionRequest): Promise<OceanSourceResponse> => {
    return { file: await oceanTariffService.source(getAuthData()!.companyID, versionId) };
  },
);
