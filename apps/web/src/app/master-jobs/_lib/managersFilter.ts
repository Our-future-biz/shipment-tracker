import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { freightKindOf } from "@/lib/freightKind";
import { personName, type PeopleNames } from "@/lib/personNames";
import { masterJobNamesOf } from "./masterJobWords";

// What Shipments → Managers narrows the list to from its tile and its Team tab, read as the server counts there
// (apps/api shipments lib/managersCockpit inMode, inDirection, isHandledBy), so the list is what the figure counted.

export type ManagersFilter = "mode" | "direction" | "handledBy";
type Asked = Record<ManagersFilter, string>;

const NOBODY = "nobody";
const lower = (text: string) => text.trim().toLowerCase();
// An old value may carry a name after the e-mail ("a@b.cz — Name").
const emailOf = (person: string) => lower(person.split(" — ")[0]!);

export function isOfManagers(mj: Pick<MasterJobItem, "freightMode" | "houseFreightMode" | "tradeDirection" | "houseTradeDirection" | "personInCharge">, { mode, direction, handledBy }: Asked): boolean {
  const { freightMode, tradeDirection } = masterJobNamesOf(mj);
  return (
    (!mode || freightKindOf(tradeDirection, freightMode) === lower(mode)) &&
    (!direction || lower(tradeDirection) === lower(direction)) &&
    (!handledBy || emailOf(mj.personInCharge) === (lower(handledBy) === NOBODY ? "" : lower(handledBy)))
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

/** Those that are on, in words: "Sea", "Import", "Handled By: Jan Novák". */
export const managersFilterWords = ({ mode, direction, handledBy }: Asked, names: PeopleNames): { key: ManagersFilter; label: string }[] => [
  ...(mode ? [{ key: "mode" as const, label: capital(mode) }] : []),
  ...(direction ? [{ key: "direction" as const, label: capital(direction) }] : []),
  ...(handledBy ? [{ key: "handledBy" as const, label: `Handled By: ${lower(handledBy) === NOBODY ? "nobody" : personName(lower(handledBy), names)}` }] : []),
];
