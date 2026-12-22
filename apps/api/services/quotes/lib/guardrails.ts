// The margin guardrails of Sales (Council Outlay 6, decided 3 Nov 2026): a floor per freight mode,
// a minimum % and a minimum CZK, judged on the whole quote (D1, D2). Road keeps Trucking's floor
// (D3). For Sea FCL, priced by the box, the CZK minimum is per container. Pure.

export interface GuardrailFloor {
  percent: number;
  /** For this quote: per container already multiplied by its containers. */
  minAmountCzk: number;
}

/** A mode's floor as set: the CZK minimum per quote, or per container. */
export interface GuardrailSetting {
  percent: number;
  minAmountCzk: number;
  perContainer: boolean;
}

/** The freight modes with a guardrail, as quotes store them. */
export const GUARDRAIL_MODES = ["Road", "Sea FCL", "Sea LCL", "Sea Break Bulk", "Air", "Rail"] as const;
export type GuardrailMode = (typeof GUARDRAIL_MODES)[number];
/** The modes Sales sets (Road is Trucking's). */
export const SALES_GUARDRAIL_MODES: readonly GuardrailMode[] = ["Sea FCL", "Sea LCL", "Sea Break Bulk", "Air", "Rail"];
/**
 * Modes whose CZK minimum is per container. Not Rail: a Rail quote has no container lines (only a
 * Sea FCL quote takes them), so "per container" there was always one container - the Guardrails
 * tab promised a floor that grew with the boxes while the check never did (SAL-2785). Rail's
 * minimum is per quote, as it was always applied.
 */
export const PER_CONTAINER_MODES: readonly GuardrailMode[] = ["Sea FCL"];

/** The starting floors (D2), until a manager changes them. */
export const DEFAULT_GUARDRAILS: Record<Exclude<GuardrailMode, "Road">, { percent: number; minAmountCzk: number }> = {
  "Sea FCL": { percent: 7, minAmountCzk: 1500 },
  Rail: { percent: 7, minAmountCzk: 1500 },
  "Sea LCL": { percent: 15, minAmountCzk: 1000 },
  Air: { percent: 10, minAmountCzk: 1000 },
  "Sea Break Bulk": { percent: 10, minAmountCzk: 10000 },
};

export type GuardrailSettings = Record<GuardrailMode, GuardrailSetting>;

/** Trucking's own starting floor (trucking lib/settingsRules DEFAULT_MARGIN_FLOOR): Road's stand-in while Trucking's cannot be read. */
export const ROAD_FALLBACK_FLOOR = { percent: 8, minAmountCzk: 300 };

/** The company's settings: its stored floors over the defaults, and Trucking's floor for Road. */
export function guardrailSettings(stored: { serviceType: string; percent: number; minAmountCzk: number }[], road: { percent: number; minAmountCzk: number }): GuardrailSettings {
  const out = { Road: { ...road, perContainer: false } } as GuardrailSettings;
  for (const mode of SALES_GUARDRAIL_MODES) {
    const row = stored.find((r) => r.serviceType === mode);
    const base = DEFAULT_GUARDRAILS[mode as Exclude<GuardrailMode, "Road">];
    out[mode] = { percent: row?.percent ?? base.percent, minAmountCzk: row?.minAmountCzk ?? base.minAmountCzk, perContainer: PER_CONTAINER_MODES.includes(mode) };
  }
  return out;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The quote's containers: the sum of its container lines (at least 1 for a per-container floor). */
export function containersOf(data: unknown): number {
  const lines = isObject(data) && Array.isArray(data.containers) ? data.containers : [];
  return lines.reduce((sum: number, l: unknown) => sum + (isObject(l) && typeof l.qty === "number" && l.qty > 0 ? l.qty : 0), 0);
}

/** Whether `mode` has a guardrail. */
export const isGuardrailMode = (mode: unknown): mode is GuardrailMode => typeof mode === "string" && (GUARDRAIL_MODES as readonly string[]).includes(mode);

/** The floor a quote of this freight mode is judged against, per-container minimums multiplied out. */
export function floorFor(mode: GuardrailMode, data: unknown, settings: GuardrailSettings): GuardrailFloor {
  const s = settings[mode];
  return { percent: s.percent, minAmountCzk: s.perContainer ? s.minAmountCzk * Math.max(1, containersOf(data)) : s.minAmountCzk };
}

/** A floor to store, with the version of its row the manager's page showed ("" = the starting floor); left out, it is not checked. */
export interface GuardrailChange {
  serviceType: string;
  percent: number;
  minAmountCzk: number;
  expectedVersion?: string;
}

/** The version of a mode's stored floor: when it was last written; "" while it is the starting floor. */
export const guardrailVersion = (row: { updatedAt: Date } | undefined): string => row?.updatedAt.toISOString() ?? "";

/**
 * The stored floors a save would write over although somebody changed them since the page was loaded.
 * One that already holds the figures being saved is in nobody's way.
 */
export function overtakenFloors<R extends { serviceType: string; percent: number; minAmountCzk: number; updatedAt: Date }>(stored: readonly R[], changes: readonly GuardrailChange[]): R[] {
  return changes.flatMap((c) => {
    const row = stored.find((r) => r.serviceType === c.serviceType);
    if (c.expectedVersion === undefined || !row || guardrailVersion(row) === c.expectedVersion) return [];
    return row.percent === c.percent && row.minAmountCzk === c.minAmountCzk ? [] : [row];
  });
}

/** Why a manager's floors are refused; null when they may be stored. */
export function settingsProblem(rows: { serviceType: string; percent: number; minAmountCzk: number }[]): string | null {
  for (const r of rows) {
    if (!(SALES_GUARDRAIL_MODES as readonly string[]).includes(r.serviceType)) return `${r.serviceType} has no guardrail set in Sales (Road's is Trucking's)`;
    if (!Number.isFinite(r.percent) || r.percent < 0 || r.percent > 100) return `${r.serviceType}: the percent must be between 0 and 100`;
    if (!Number.isFinite(r.minAmountCzk) || r.minAmountCzk < 0) return `${r.serviceType}: the minimum in CZK cannot be negative`;
  }
  if (new Set(rows.map((r) => r.serviceType)).size !== rows.length) return "Each freight mode once";
  return null;
}
