import type { CoLoadingBoard } from "../interfaces/interfaces";

// The company's board as the bell keeps it for a moment (coLoadingLook.service): on its own, so what changes a sailing can drop it.

/** How long one reading of the company's board answers every bell of it: many people's bells ask at the same moment. */
export const BOARD_KEPT_MS = 30_000;

const boards = new Map<string, { at: number; board: Promise<CoLoadingBoard> }>();

/** The company's board, read once for all who ask within BOARD_KEPT_MS; a failed read is asked again at once. */
export function keptBoard(companyId: string, read: () => Promise<CoLoadingBoard>, now = Date.now()): Promise<CoLoadingBoard> {
  for (const [id, kept] of boards) if (now - kept.at >= BOARD_KEPT_MS) boards.delete(id);
  const kept = boards.get(companyId);
  if (kept) return kept.board;
  const board = read();
  boards.set(companyId, { at: now, board });
  board.catch(() => {
    if (boards.get(companyId)?.board === board) boards.delete(companyId);
  });
  return board;
}

/** A sailing of the company changed: the next bell reads the board anew, so a red mark put right is not said for half a minute more. */
export const forgetBoard = (companyId: string): void => void boards.delete(companyId);

/** For the tests: no board is kept. */
export const forgetBoards = (): void => boards.clear();
