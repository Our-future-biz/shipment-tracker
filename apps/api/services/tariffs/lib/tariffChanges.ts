// What was changed on a tariff or a version's dates, in the words the record of changes keeps
// (tariff_change), and the days and moments the refusals name. Pure, so the wording is unit-tested.

import { businessDay, businessTime } from "../../../lib/businessDate";
import type { CollectionFreightMode, RailDirection, TariffPortCode } from "../interfaces/interfaces";
import { TARIFF_PORT_NAMES } from "./tariffPorts";

/** A day as people read it: "2026-12-31" is "31.12.2026". */
export const showDay = (ymd: string): string => ymd.split("-").reverse().join(".");

/** A moment as people read it, on Prague time: "24.12.2026 14:05". */
export const showMoment = (at: Date): string => `${showDay(businessDay(at))} ${businessTime(at)}`;

const FREIGHT_NAMES: Record<CollectionFreightMode, string> = { sea_lcl: "Sea LCL", air: "Air" };

/** What a user sets on a tariff. */
export interface ChangeableFields {
  name: string;
  ports: TariffPortCode[];
  directions: RailDirection[];
  freightModes?: CollectionFreightMode[];
}

const listed = (values: readonly string[]) => values.join(", ") || "none";

/** What changes on a tariff when `fields` are saved over `before`, one sentence a field; empty when nothing does. */
export function tariffFieldChanges(before: ChangeableFields, fields: Partial<ChangeableFields>): string[] {
  const changes: string[] = [];
  const add = (label: string, was: string, now: string) => {
    if (was !== now) changes.push(`${label}: ${was} → ${now}`);
  };
  if (fields.name !== undefined) add("Name", before.name, fields.name);
  if (fields.ports) add("Ports", listed(before.ports.map((p) => TARIFF_PORT_NAMES[p] ?? p)), listed(fields.ports.map((p) => TARIFF_PORT_NAMES[p] ?? p)));
  if (fields.directions) add("Import / export", listed(before.directions), listed(fields.directions));
  if (fields.freightModes) add("Freight", listed((before.freightModes ?? []).map((m) => FREIGHT_NAMES[m])), listed(fields.freightModes.map((m) => FREIGHT_NAMES[m])));
  return changes;
}

interface Dates {
  validFrom: string | null;
  validTo: string | null;
}

const dayOr = (ymd: string | null, none: string) => (ymd ? showDay(ymd) : none);

/** How a version's dates change, e.g. "Version 3: valid to 31.12.2026 (was no end), as version 4 was approved"; null when they do not. */
export function datesChange(versionNo: number, before: Dates, after: Dates, because = ""): string | null {
  const parts: string[] = [];
  if (before.validFrom !== after.validFrom) parts.push(`valid from ${dayOr(after.validFrom, "no start")} (was ${dayOr(before.validFrom, "no start")})`);
  if (before.validTo !== after.validTo) parts.push(`valid to ${dayOr(after.validTo, "no end")} (was ${dayOr(before.validTo, "no end")})`);
  return parts.length ? `Version ${versionNo}: ${parts.join(", ")}${because ? `, ${because}` : ""}` : null;
}
