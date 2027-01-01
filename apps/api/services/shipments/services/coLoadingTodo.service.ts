import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { isUuid } from "../../../lib/uuid";
import type { SailingTodo } from "../interfaces/interfaces";
import { DONE_SHOWN, toPutRight } from "../lib/coLoadingTodo";
import { userNameOf } from "../lib/userName";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { coLoadingTodoRepository as repo } from "../repositories/coLoadingTodo.repository";
import { forgetBoard } from "./coLoadingBoardKept";

type Actor = { userID: string; companyID: string };

// "To put right by hand" on a Co-Loading sailing (Council Outlay 19, T2): what a step could not write, kept with who took
// it and when, until somebody ticks it done. For everyone, on a closed service's sailing too: what is wrong stays wrong.
class CoLoadingTodoService {
  /** Keeps what these notes of a step leave to a person. Best effort: the step stands, and its notes were said on the screen. */
  async keep(sailingId: string, notes: readonly string[], actor: Actor): Promise<void> {
    const texts = toPutRight(notes);
    if (texts.length === 0 || !isUuid(sailingId)) return;
    try {
      await repo.add(sailingId, actor.companyID, texts, { id: actor.userID, name: await userNameOf(actor.userID).catch(() => "") });
      forgetBoard(actor.companyID);
    } catch (err) {
      log.warn(err, "Co-Loading: what is to be put right by hand could not be kept on the sailing", { sailingId, notes: texts.length });
    }
  }

  async list(sailingId: string, companyId: string): Promise<SailingTodo[]> {
    await this.sailing(sailingId, companyId);
    return (await repo.list(sailingId, companyId, DONE_SHOWN)).map((t) => ({
      id: t.id,
      text: t.text,
      byName: t.byName,
      at: t.createdAt.toISOString(),
      done: t.doneAt ? { byName: t.doneByName, at: t.doneAt.toISOString() } : null,
    }));
  }

  async setDone(sailingId: string, todoId: string, done: boolean, actor: Actor): Promise<SailingTodo[]> {
    await this.sailing(sailingId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    if (!isUuid(todoId) || !(await repo.setDone(todoId, sailingId, actor.companyID, done, by))) throw APIError.notFound("This is no longer on the sailing's list: read it again.");
    forgetBoard(actor.companyID);
    return this.list(sailingId, actor.companyID);
  }

  private async sailing(id: string, companyId: string): Promise<void> {
    if (!isUuid(id) || !(await coLoadingSailingRepository.getKept(id, companyId))) throw APIError.notFound("Sailing not found");
  }
}

export const coLoadingTodoService = new CoLoadingTodoService();
