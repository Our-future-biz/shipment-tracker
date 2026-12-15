import type { interfaces } from "@/lib/api/client";
import { surveyPhaseKey, type SurveyPhaseKey } from "./gate";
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
