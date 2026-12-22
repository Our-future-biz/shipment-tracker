import { APIError, api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { canEditSalesSettings } from "../../../lib/salesPolicy";
import { GUARDRAIL_MODES, PER_CONTAINER_MODES, guardrailVersion, settingsProblem, type GuardrailMode } from "../lib/guardrails";
import { companyPeople } from "../lib/people";
import { formatCzk, formatPercent } from "../lib/roadMargin";
import { quoteGuardrailRepository } from "../repositories/quoteGuardrail.repository";
import { companyGuardrails } from "../services/marginRates";

// Sales Settings → Guardrails (Council Outlay 6 D1-D3): the margin floor of each freight mode,
// a minimum % and a minimum CZK (per container for Sea FCL). Everybody may read them -
// every quote is judged by them - and those who manage Sales change them. Road's is Trucking's
// floor, shown here and set in Trucking.

interface GuardrailRow {
  serviceType: string;
  percent: number;
  minAmountCzk: number;
  /** The CZK minimum is per container. */
  perContainer: boolean;
  /** Where it is set: Sales, or Trucking (Road). */
  setIn: "sales" | "trucking";
  /** Changed from the starting floor of the council (a stored row). */
  changed: boolean;
  /** The version of the row, sent back with a save so a colleague's change is not written over unseen; "" for the starting floor. */
  version: string;
  /** Road only: Trucking's floor could not be read, so the figures are a stand-in - nothing is judged by them. */
  floorUnavailable: boolean;
}

interface GuardrailsResponse {
  guardrails: GuardrailRow[];
  canEdit: boolean;
}

async function guardrailsOf(companyId: string, role: string): Promise<GuardrailsResponse> {
  const [{ settings, roadFloorUnavailable }, stored] = await Promise.all([companyGuardrails(companyId), quoteGuardrailRepository.list(companyId)]);
  return {
    guardrails: GUARDRAIL_MODES.map((mode: GuardrailMode) => ({
      serviceType: mode,
      percent: settings[mode].percent,
      minAmountCzk: settings[mode].minAmountCzk,
      perContainer: PER_CONTAINER_MODES.includes(mode),
      setIn: mode === "Road" ? "trucking" : "sales",
      changed: stored.some((r) => r.serviceType === mode),
      version: guardrailVersion(stored.find((r) => r.serviceType === mode)),
      floorUnavailable: mode === "Road" && roadFloorUnavailable,
    })),
    canEdit: canEditSalesSettings(role),
  };
}

export const salesGuardrailsGet = api(
  { expose: true, auth: true, method: "GET", path: "/sales-guardrails" },
  async (): Promise<GuardrailsResponse> => {
    const auth = getAuthData()!;
    return guardrailsOf(auth.companyID, auth.role);
  },
);

interface GuardrailsSetRequest {
  /** `expectedVersion`: the row's `version` as it was loaded; a row changed since is refused (aborted). Left out, it is written over. */
  guardrails: { serviceType: string; percent: number; minAmountCzk: number; expectedVersion?: string }[] & MaxLen<10>;
}

export const salesGuardrailsSet = api(
  { expose: true, auth: true, method: "PUT", path: "/sales-guardrails" },
  async ({ guardrails }: GuardrailsSetRequest): Promise<GuardrailsResponse> => {
    const auth = getAuthData()!;
    if (!canEditSalesSettings(auth.role)) throw APIError.permissionDenied("Only those who manage Sales change the guardrails");
    const problem = settingsProblem(guardrails);
    if (problem) throw APIError.invalidArgument(problem);
    const overtaken = await quoteGuardrailRepository.save(auth.companyID, guardrails, auth.userID);
    if (overtaken.length) {
      const { emails } = await companyPeople();
      const changes = overtaken.map((r) => `${(r.updatedBy && emails.get(r.updatedBy)) || "somebody"} set ${r.serviceType} to ${formatPercent(r.percent)} / ${formatCzk(r.minAmountCzk)}`);
      throw APIError.aborted(`The guardrails were changed since you opened them: ${changes.join("; ")}`);
    }
    return guardrailsOf(auth.companyID, auth.role);
  },
);
