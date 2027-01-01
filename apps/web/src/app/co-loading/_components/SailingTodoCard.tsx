"use client";

import { Button, Checkbox } from "antd";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useSailingTodos } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";

/**
 * "To put right by hand" on a sailing (Council Outlay 19, T2): each thing a step could not write - who took the step and when -
 * until somebody ticks it done. Said once in a message before, and lost with it. Nothing is shown while there never was one.
 */
export function SailingTodoCard({ sailingId }: { sailingId: string }) {
  const { todos, isError, error, refetch, setDone } = useSailingTodos(sailingId);
  const message = useMessages();
  if (isError)
    return (
      <SectionCard title="To put right by hand">
        <p className="m-0 flex flex-wrap items-center gap-2 text-[13px] text-red-600" role="alert">
          It could not be read - {apiErrorMessage(error)}.
          <Button size="small" onClick={() => void refetch()}>
            Try again
          </Button>
        </p>
      </SectionCard>
    );
  if (todos.length === 0) return null;
  const open = todos.filter((t) => !t.done).length;
  const tick = async (todoId: string, done: boolean) => {
    try {
      await setDone.mutateAsync({ todoId, done });
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  return (
    <SectionCard title="To put right by hand" extra={open > 0 ? <CountChip count={open} /> : undefined}>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {todos.map((t) => (
          <li key={t.id} className="flex flex-col gap-0.5">
            <Checkbox checked={!!t.done} disabled={setDone.isPending} onChange={(e) => void tick(t.id, e.target.checked)}>
              <span className={t.done ? "text-slate-500" : "text-red-700"}>{t.text}</span>
            </Checkbox>
            <span className="pl-6 text-[12px] text-slate-500">
              {t.byName || "Somebody"} · {businessDateTime(t.at)}
              {t.done && ` · done by ${t.done.byName || "somebody"}, ${businessDateTime(t.done.at)}`}
            </span>
          </li>
        ))}
      </ul>
      <p className={`${HINT} m-0 mt-3`}>What a step on this sailing could not write. Tick it once you have put it right yourself: the app does not check it.</p>
    </SectionCard>
  );
}
