"use client";

import { useState, type ReactNode } from "react";
import { Checkbox, Input } from "antd";
import { HINT } from "@/styles/ui";
import { ticksFull, TICKS_FULL_WORDS } from "../_lib/agentQueue";
import { matching, SEARCH_FROM, ticksAfterAll } from "../_lib/requestList";

/** A long list of requests keeps to a part of the page and scrolls. */
export const REQUEST_LIST = "relative m-0 max-h-[560px] list-none overflow-auto p-0";

interface Row {
  id: string;
}

export interface RequestList<T extends Row> {
  rows: readonly T[];
  /** Those the search leaves. */
  shown: readonly T[];
  /** The ticked ones among those shown: what is out of sight is never answered with the others. */
  ticked: readonly T[];
  search: string;
  setSearch: (search: string) => void;
  tick: (id: string, on: boolean) => void;
  tickAll: (on: boolean) => void;
  clear: () => void;
}

/** A list of what the agent asks for, with its search and its ticks. `words`: what of a row is searched. */
export function useRequestList<T extends Row>(rows: readonly T[], words: (row: T) => readonly (string | null | undefined)[]): RequestList<T> {
  const [search, setSearch] = useState("");
  const [ids, setIds] = useState<readonly string[]>([]);
  const shown = rows.length >= SEARCH_FROM ? matching(rows, search, words) : rows;
  return {
    rows,
    shown,
    ticked: shown.filter((r) => ids.includes(r.id)),
    search,
    setSearch,
    tick: (id, on) => setIds((now) => (on ? [...now, id] : now.filter((x) => x !== id))),
    tickAll: (on) => setIds((now) => ticksAfterAll(now, shown, on)),
    clear: () => setIds([]),
  };
}

/** Above such a list: tick all, the search once it is long, and the answers (`children`) to what is ticked. Nothing for one alone, unless it is answered by its tick too (`one`). */
export function RequestTools<T extends Row>({ list, what, one = false, children }: { list: RequestList<T>; what: string; one?: boolean; children: ReactNode }) {
  const { rows, shown, ticked, search } = list;
  if (rows.length < (one ? 1 : 2)) return null;
  const full = ticksFull(ticked.length);
  const all = shown.length > 0 && (full || ticked.length === shown.length);
  const long = rows.length >= SEARCH_FROM;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-2.5">
      <Checkbox checked={all} indeterminate={!all && ticked.length > 0} disabled={shown.length === 0} onChange={(e) => list.tickAll(e.target.checked)}>
        <span className="text-[13px]">Tick all</span>
      </Checkbox>
      {long && <Input allowClear className="!w-full sm:!w-[220px]" placeholder={`Search the ${what}`} aria-label={`Search the ${what}`} value={search} onChange={(e) => list.setSearch(e.target.value)} />}
      {long && search.trim() && (
        <span className={HINT} role="status">
          {shown.length} of {rows.length}
        </span>
      )}
      {full && <span className={HINT}>{TICKS_FULL_WORDS}</span>}
      <span className="ml-auto flex flex-wrap gap-2">{children}</span>
    </div>
  );
}

/** The tick of one row; none for one alone, but with `one`. */
export function RequestTick<T extends Row>({ list, row, label, one = false, className }: { list: RequestList<T>; row: T; label: string; one?: boolean; className?: string }) {
  if (list.rows.length < (one ? 1 : 2)) return null;
  const on = list.ticked.some((r) => r.id === row.id);
  return <Checkbox className={className} aria-label={label} checked={on} disabled={!on && ticksFull(list.ticked.length)} onChange={(e) => list.tick(row.id, e.target.checked)} />;
}
