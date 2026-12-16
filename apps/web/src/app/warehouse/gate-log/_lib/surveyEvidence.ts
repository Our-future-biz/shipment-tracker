import type { interfaces } from "@/lib/api/client";
import { surveyPhaseKey, surveyTargets, type SurveyPhaseKey } from "./gate";
import { evidenceLocked } from "./steps";

type SurveyRecord = {
  surveys: interfaces.GateSurvey[];
  impRelease?: string | null;
  leftAt?: string | null;
};

/**
 * The stored survey the Survey tab shows for a container and pass. Once the cargo has left, a container
 * with no survey of its own shows the pass surveyed at position level (export cargo is surveyed so at
 * receipt, before it is stuffed): that is the evidence of the pass, locked like any other - the server's
 * saveSurvey takes it as the earlier survey too (WHC-0984: the tab showed an empty pass that anybody
 * could save over).
 */
export function storedSurveyFor(m: SurveyRecord, container: string, phase: SurveyPhaseKey): interfaces.GateSurvey | undefined {
  const own = m.surveys.find((s) => s.container === container && surveyPhaseKey(s.phase) === phase);
  if (own || !container || !evidenceLocked(m)) return own;
  return m.surveys.find((s) => !s.container && surveyPhaseKey(s.phase) === phase);
}

/**
 * The containers (or the position, with none recorded) with no stored survey of the pass, as the Survey tab
 * counts them: the job's Survey tab marker and floor mode's "missing" go by it, so a container of cargo that
 * has left counts the pass surveyed at position level, as the tab shows it.
 */
export const unsurveyedTargets = (m: SurveyRecord & Pick<interfaces.GateMovementItem, "containers">, phase: SurveyPhaseKey): string[] =>
  surveyTargets(m).filter((c) => !storedSurveyFor(m, c, phase));
