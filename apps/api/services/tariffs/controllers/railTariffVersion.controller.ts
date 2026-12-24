import { api } from "encore.dev/api";
import type { Max, MaxLen, Min } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { requireRole } from "../../../lib/rbac";
import { railTariffService, type RailRatePage } from "../services/railTariff.service";
import type { TariffFile, RailLayout, SupplierTariffVersionDetail } from "../interfaces/interfaces";

interface VersionRequest {
  versionId: string;
}

interface RailTariffVersionResponse {
  version: SupplierTariffVersionDetail;
}

// One version with its layout, findings and the first rows of its file.
export const railTariffVersionGet = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/rail/versions/:versionId" },
  async ({ versionId }: VersionRequest): Promise<RailTariffVersionResponse> => {
    return { version: await railTariffService.version(getAuthData()!.companyID, versionId) };
  },
);

interface RailTariffRatesRequest {
  versionId: string;
  /** Words to find in the place, postcode, region or note */
  search?: string & MaxLen<200>;
  /** Only rows via this terminal */
  via?: string & MaxLen<200>;
  offset?: number & Min<0>;
  limit?: number & Min<1> & Max<200>;
}

// A page of a version's rows in sheet order.
export const railTariffRates = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/rail/versions/:versionId/rates" },
  async ({ versionId, search, via, offset, limit }: RailTariffRatesRequest): Promise<RailRatePage> => {
    return railTariffService.rates(getAuthData()!.companyID, versionId, { search: search?.trim() || undefined, via: via || undefined, offset: offset ?? 0, limit: limit ?? 50 });
  },
);

interface RailTariffLayoutRequest {
  versionId: string;
  layout: RailLayout;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Reads a draft's file again with a corrected layout (manager); its rows and findings are replaced.
export const railTariffLayout = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/rail/versions/:versionId/layout" },
  async ({ versionId, layout, seenAt }: RailTariffLayoutRequest): Promise<RailTariffVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await railTariffService.relayout(actor, versionId, layout, seenAt) };
  },
);

interface RailTariffApproveRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Approves a draft without errors (manager): it prices from its start date; active versions whose
// dates it covers give way, and keep pricing the days before and after it (lib/versionGiveWay).
export const railTariffApprove = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/rail/versions/:versionId/approve" },
  async ({ versionId, seenAt }: RailTariffApproveRequest): Promise<RailTariffVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await railTariffService.approve(actor, versionId, seenAt) };
  },
);

interface RailTariffDatesRequest {
  versionId: string;
  /** The first day it prices, YYYY-MM-DD */
  validFrom: string & MaxLen<10>;
  /** The last day it prices, YYYY-MM-DD; null for no end */
  validTo: (string & MaxLen<10>) | null;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Changes an approved version's dates (manager); they must not overlap another active version of the tariff.
export const railTariffDates = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/rail/versions/:versionId/dates" },
  async ({ versionId, seenAt, ...dates }: RailTariffDatesRequest): Promise<RailTariffVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await railTariffService.setDates(actor, versionId, dates, seenAt) };
  },
);

interface OkResponse {
  ok: boolean;
}

interface RailTariffDiscardRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Throws a draft away (manager).
export const railTariffDiscard = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/rail/versions/:versionId/discard" },
  async ({ versionId, seenAt }: RailTariffDiscardRequest): Promise<OkResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    await railTariffService.discard(companyID, versionId, seenAt);
    return { ok: true };
  },
);

interface FileResponse {
  file: TariffFile;
}

// The file a version was read from, as uploaded.
export const railTariffSource = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/rail/versions/:versionId/source" },
  async ({ versionId }: VersionRequest): Promise<FileResponse> => {
    return { file: await railTariffService.source(getAuthData()!.companyID, versionId) };
  },
);
