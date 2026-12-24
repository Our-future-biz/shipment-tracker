import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import type { MaxLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { CollectionLayout, CollectionTariffVersionDetail, CollectionTry, TariffFile } from "../interfaces/interfaces";
import { collectionTariffService } from "../services/collectionTariff.service";

interface CollectionVersionRequest {
  versionId: string;
}

interface CollectionVersionResponse {
  version: CollectionTariffVersionDetail;
}

// One version with its layout, findings, the first rows of its file and its price tables.
export const collectionVersionGet = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/collections/versions/:versionId" },
  async ({ versionId }: CollectionVersionRequest): Promise<CollectionVersionResponse> => {
    return { version: await collectionTariffService.version(getAuthData()!.companyID, versionId) };
  },
);

interface CollectionLayoutRequest {
  versionId: string;
  layout: CollectionLayout;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Reads a draft's file again with a corrected layout (manager).
export const collectionVersionLayout = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/versions/:versionId/layout" },
  async ({ versionId, layout, seenAt }: CollectionLayoutRequest): Promise<CollectionVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await collectionTariffService.relayout(actor, versionId, layout, seenAt) };
  },
);

interface CollectionApproveRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Approves a draft without errors (manager): it prices from its start date.
export const collectionVersionApprove = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/versions/:versionId/approve" },
  async ({ versionId, seenAt }: CollectionApproveRequest): Promise<CollectionVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await collectionTariffService.approve(actor, versionId, seenAt) };
  },
);

interface CollectionDatesRequest {
  versionId: string;
  /** The first day it prices, YYYY-MM-DD */
  validFrom: string & MaxLen<10>;
  /** The last day it prices, YYYY-MM-DD; null for no end */
  validTo: (string & MaxLen<10>) | null;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Changes an approved version's dates (manager); they must not overlap another active version of the tariff.
export const collectionVersionDates = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/versions/:versionId/dates" },
  async ({ versionId, seenAt, ...dates }: CollectionDatesRequest): Promise<CollectionVersionResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await collectionTariffService.setDates(actor, versionId, dates, seenAt) };
  },
);

interface CollectionDiscardRequest {
  versionId: string;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Throws a draft away (manager).
export const collectionVersionDiscard = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/versions/:versionId/discard" },
  async ({ versionId, seenAt }: CollectionDiscardRequest): Promise<void> => {
    const { companyID } = requireRole("superadmin", "admin", "manager");
    await collectionTariffService.discard(companyID, versionId, seenAt);
  },
);

interface CollectionSourceResponse {
  file: TariffFile;
}

// The file a version was read from, as uploaded.
export const collectionVersionSource = api(
  { expose: true, auth: true, method: "GET", path: "/tariffs/collections/versions/:versionId/source" },
  async ({ versionId }: CollectionVersionRequest): Promise<CollectionSourceResponse> => {
    return { file: await collectionTariffService.source(getAuthData()!.companyID, versionId) };
  },
);

interface CollectionTryRequest {
  versionId: string;
  /** Our hub's postcode, 5 digits */
  hubPostcode: string & MaxLen<20>;
  /** The customer's postcode, 5 digits */
  customerPostcode: string & MaxLen<20>;
  weightKg: number | null;
  cbm: number | null;
  longestCm: number | null;
}

// What one version (a draft too) asks between two postcodes: for checking it before approving.
export const collectionVersionTry = api(
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/versions/:versionId/try" },
  async ({ versionId, ...route }: CollectionTryRequest): Promise<CollectionTry> => {
    return collectionTariffService.tryRoute(getAuthData()!.companyID, versionId, route);
  },
);
