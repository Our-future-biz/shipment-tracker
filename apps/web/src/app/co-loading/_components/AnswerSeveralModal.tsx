"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { apiErrorMessage } from "@/lib/api";

export interface ToAnswer {
  id: string;
  words: string;
  /** How long it waits: "for 4 days". */
  waits?: string;
}

interface AnswerSeveralModalProps<T extends ToAnswer> {
  /** null while the dialog is closed. */
  items: readonly T[] | null;
  title: string;
  subtitle?: string;
  /** "Accept", "Refuse": the button; `did`: "accepted", "refused". */
  verb: string;
  did: string;
  danger?: boolean;
  /** Why it cannot be sent as it is filled in, or null. */
  check?: () => string | null;
  /** Answers one. What it answers is said beside it: the job it became. */
  answer: (item: T) => Promise<string>;
  /** Reads the lists again, once after the last of them. */
  refresh: () => Promise<unknown>;
  /** All went through: said by the page, and the dialog closes. Left out, the results stay to be read. */
  onAllDone?: (n: number) => void;
  onClose: () => void;
  /** What is filled in for all of them. */
  children?: ReactNode;
  /** Under the results, when some were left waiting. */
  leftHint?: string;
}

type Result = { done: string } | { problem: string };

// Answers one or several of what a handling agent asks for: one after another, each by the rules of its own answer. One the
// server refuses - the agent changed it meanwhile - says why and is left waiting; the others go through. One alone stays open to be tried again.
export function AnswerSeveralModal<T extends ToAnswer>({ items, title, subtitle, verb, did, danger, check, answer, refresh, onAllDone, onClose, children, leftHint }: AnswerSeveralModalProps<T>) {
  const [results, setResults] = useState<Record<string, Result>>({});
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Once it was tried: what is missing is said until it is filled in.
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setResults({});
    setProblem(null);
    setTried(false);
  }, [items]);
  const missing = check?.() ?? null;
  const shownProblem = problem ?? (tried ? missing : null);
  const list = items ?? [];
  const said = Object.values(results);
  const done = said.length > 0 && !running;
  const failed = said.filter((r) => "problem" in r).length;

  const run = async () => {
    setProblem(null);
    setTried(true);
    if (missing) return;
    setRunning(true);
    const problems: string[] = [];
    for (const item of list) {
      let result: Result;
      try {
        result = { done: await answer(item) };
      } catch (err) {
        result = { problem: apiErrorMessage(err) };
        problems.push(result.problem);
      }
      // One alone that was refused stays open, to be tried again.
      if (list.length > 1 || ("done" in result && !onAllDone)) setResults((now) => ({ ...now, [item.id]: result }));
    }
    await refresh().catch(() => undefined);
    setRunning(false);
    if (problems.length === 0 && onAllDone) {
      onAllDone(list.length);
      onClose();
    } else if (list.length === 1) setProblem(problems[0] ?? null);
  };

  return (
    <AppModal
      open={items !== null}
      onClose={running ? () => undefined : onClose}
      closable={!running}
      maskClosable={false}
      title={title}
      subtitle={subtitle}
      footer={
        <div className="flex justify-end gap-2">
          {done ? (
            <Button type="primary" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              <Button onClick={onClose} disabled={running}>
                Cancel
              </Button>
              <Button type="primary" danger={danger} loading={running} onClick={() => void run()}>
                {verb}
                {list.length > 1 && ` ${list.length}`}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] text-slate-700">
        <ul className="m-0 max-h-[320px] list-none overflow-auto rounded border border-slate-200 p-0">
          {list.map((item) => {
            const result = results[item.id];
            return (
              <li key={item.id} className="border-b border-slate-100 px-3 py-2 last:border-b-0 [overflow-wrap:anywhere]">
                {item.words} {item.waits && <span className="text-[12px] text-slate-500">· waits {item.waits}</span>}
                {result && (
                  <span className={`block font-semibold ${"done" in result ? "text-green-700" : "text-red-600"}`}>
                    {"done" in result ? `${did.charAt(0).toUpperCase()}${did.slice(1)}${result.done ? `: ${result.done}` : ""}` : `Left waiting: ${result.problem}`}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {done ? (
          <p className="m-0" role="status">
            {list.length - failed} {did}
            {failed > 0 ? `, ${failed} left waiting.${leftHint ? ` ${leftHint}` : ""}` : "."}
          </p>
        ) : (
          children
        )}
        {shownProblem && (
          <p className="m-0 text-red-600" role="alert">
            {shownProblem}
          </p>
        )}
      </div>
    </AppModal>
  );
}
