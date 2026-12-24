"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";

/** What of the answers says that one is new: which they are and how each ended. null while they are not read. */
export const answersMark = (answers: readonly { id: string; status: string }[] | undefined): string | null =>
  answers ? answers.map((a) => `${a.id}:${a.status}`).sort().join() : null;

/**
 * When a manager's answer arrives under the bell, what the open pages show of it (`keys`) is read again; the answers
 * already there when the page was opened are in it. Gives the same read back for when an answer is opened.
 */
export function useAnswersArrived(answers: readonly { id: string; status: string }[] | undefined, keys: readonly QueryKey[]): () => void {
  const queryClient = useQueryClient();
  const latest = useRef(keys);
  useEffect(() => {
    latest.current = keys;
  });
  const refresh = useCallback(() => {
    for (const queryKey of latest.current) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
  const mark = answersMark(answers);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (mark === null || mark === seen.current) return;
    const first = seen.current === null;
    seen.current = mark;
    if (!first) refresh();
  }, [mark, refresh]);
  return refresh;
}
