import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import type { LoadMarkSaid } from "../interfaces/interfaces";
import { boxFigures } from "../lib/boxUtilization";
import { loadedColliProblem, loadedColliWords, shortReasonProblem, shortReasonWords } from "../lib/coLoadingAgentRecord";
import { coLoadingSailingRepository as repo, type SaidOfMark } from "../repositories/coLoadingSailing.repository";

/** What is said with a mark, checked, as it is kept; undefined for a mark that says nothing. */
export async function saidOf(state: string, shipmentIds: string[], said: LoadMarkSaid | undefined, companyId: string): Promise<SaidOfMark | undefined> {
  const { reason = "", note = "", loadedColli } = said ?? {};
  if (state === "short_shipped") {
    const problem = shortReasonProblem(reason, note);
    if (problem) throw APIError.invalidArgument(problem);
    return { shortReason: reason, shortNote: note.trim(), loadedColli: null, words: shortReasonWords(reason, note) };
  }
  if (loadedColli === undefined) return undefined;
  const none = { shortReason: "", shortNote: "", loadedColli: null, words: "" };
  if (loadedColli === null) return none;
  const colli = [...(await repo.cargoOfShipments(shipmentIds.filter(isUuid), companyId)).values()].map((own) => boxFigures(own).colli);
  const problem = loadedColliProblem(state, loadedColli, colli);
  if (problem) throw APIError.invalidArgument(problem);
  return { ...none, loadedColli, words: loadedColliWords(loadedColli, colli[0]!) };
}
