import type { interfaces } from "@/lib/api/client";
import { CONTAINER_TYPES, containerType } from "@/lib/cargo";
import { formatDate } from "@/lib/date";
import { freightKindOf } from "@/lib/freightKind";
import { uuid } from "@/lib/uuid";

// The containers of a master job before they have a number (Council Outlay 17, E5): the plan as it is typed. Pure.

type Planned = interfaces.PlannedContainer;

/** A row being typed; the weights are the text of their fields, digits only. */
export interface PlanRow extends Omit<Planned, "id" | "tareKg" | "vgmKg"> {
  key: string;
  /** Undefined until it is saved. */
  id?: string;
  tare: string;
  vgm: string;
}

export const PLAN_DAYS = [
  { key: "emptyPickup", label: "Pick-up of empty" },
  { key: "loadingDay", label: "Loading day" },
  { key: "gateIn", label: "Gate-in" },
] as const;

export const planRow = (type = ""): PlanRow => ({ key: uuid(), containerNumber: "", type, shipmentIds: [], emptyPickup: null, loadingDay: null, gateIn: null, tare: "", vgm: "" });

export const planRowsOf = (rows: readonly Planned[]): PlanRow[] =>
  rows.map(({ id, tareKg, vgmKg, ...row }) => ({ ...row, key: id, id, tare: tareKg === null ? "" : String(tareKg), vgm: vgmKg === null ? "" : String(vgmKg) }));

const kgOf = (text: string): number | null => (Number(text) > 0 ? Number(text) : null);

export const planInput = (rows: readonly PlanRow[]): interfaces.PlannedContainerInput[] =>
  rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), type: r.type, shipmentIds: r.shipmentIds, emptyPickup: r.emptyPickup, loadingDay: r.loadingDay, gateIn: r.gateIn, tareKg: kgOf(r.tare), vgmKg: kgOf(r.vgm) }));

/** The rows as they are compared, their numbers left out: those are given, and corrected, apart from the plan. */
const compared = (rows: readonly interfaces.PlannedContainerInput[], linked: ReadonlySet<string>) =>
  JSON.stringify(rows.map((r) => [r.id, r.type, r.shipmentIds.filter((id) => linked.has(id)).sort(), r.emptyPickup, r.loadingDay, r.gateIn, r.tareKg, r.vgmKg]));

export const planChanged = (rows: readonly PlanRow[], base: readonly Planned[], linked: ReadonlySet<string>): boolean => compared(planInput(rows), linked) !== compared(base, linked);

/** Whether a colleague changed the plan since `base` was read; a number given or a shipment that left is no such change. */
export const planMoved = (base: readonly Planned[], now: readonly Planned[], linked: ReadonlySet<string>): boolean => compared(base, linked) !== compared(now, linked);

/** The rows being typed with the numbers given meanwhile. */
export function withNumbers(rows: readonly PlanRow[], now: readonly Planned[]): PlanRow[] {
  const numbers = new Map(now.map((r) => [r.id, r.containerNumber]));
  return rows.map((r) => ({ ...r, containerNumber: numbers.get(r.id ?? "") ?? r.containerNumber }));
}

/** What is said when a container has its number and was in Container Details already with values of its own (`notWritten`). */
export const keptOwnWords = (number: string, notWritten: readonly string[]): string =>
  `${number} was in Container Details already and keeps what it has there. ${notWritten.join(". ")}. Correct it there if it is wrong.`;

/** What keeps a row from being saved; "" for nothing. */
export function planRowProblem({ tare, vgm }: Pick<PlanRow, "tare" | "vgm">): string {
  const [empty, full] = [kgOf(tare), kgOf(vgm)];
  return empty !== null && full !== null && full <= empty ? "The VGM is the container with its cargo: it must be more than the tare" : "";
}

/** What a person should look at in a row's days; nothing is worked out for them. */
export function planRowHints(row: Pick<PlanRow, "emptyPickup" | "loadingDay" | "gateIn">, { closingDate }: Pick<interfaces.MasterJobItem, "closingDate">): string[] {
  const set = PLAN_DAYS.flatMap(({ key, label }) => (row[key] ? [{ label, day: row[key] }] : []));
  const early = set.flatMap(({ label, day }, i) => (i > 0 && day < set[i - 1]!.day ? [`${label} is before ${set[i - 1]!.label.toLowerCase()}`] : []));
  const closing = closingDate?.slice(0, 10);
  return [...early, ...(closing && row.gateIn && row.gateIn > closing ? [`Gate-in is after the closing date ${formatDate(closing)}`] : [])];
}

/** The containers a master job's Equipment names, "2 x 40' HC, 1 x 20' GP": one type for each; none when any part of it can't be read. */
export function bookedTypes(equipment: string): string[] {
  const types: string[] = [];
  for (const part of equipment.split(/[,;+]/).map((p) => p.trim()).filter(Boolean)) {
    const [, count, size, kind] = /^(\d{1,3})\s*[x×*]\s*(\d\d)\s*['’´]?\s*([a-z]{2,3})$/i.exec(part) ?? [];
    const type = containerType(`${size}' ${(kind ?? "").toUpperCase()}`);
    if (!count || !CONTAINER_TYPES.includes(type)) return [];
    types.push(...Array.from({ length: Number(count) }, () => type));
  }
  return types.length <= 200 ? types : [];
}

/** Whether a master job has a plan of its own to fill in: what we load, by sea, rail or road. Containers of an import come with their numbers. */
export const plansContainers = (mj: Pick<interfaces.MasterJobItem, "tradeDirection" | "freightMode">): boolean =>
  freightKindOf(mj.tradeDirection, mj.freightMode) !== "air" && !/^import/i.test(mj.tradeDirection.trim());
