import Link from "next/link";
import { Badge } from "@/components/Badge";
import { PILL_CLASS, Pill } from "@/components/Pill";
import type { MasterJobDetail, MasterJobItem } from "@/hooks/useMasterJobs";
import { LABEL_TEXT, LINK, REF } from "@/styles/ui";
import { STAGE_TONES, stageWords } from "../_lib/masterJobState";

type Mark = MasterJobItem["marks"][number];

export function MasterJobStage({ masterJob }: { masterJob: MasterJobItem }) {
  return <Badge tone={STAGE_TONES[masterJob.state.stage]}>{stageWords(masterJob)}</Badge>;
}

/** What needs a look, each mark opening the tab that shows it. The list shows the first and how many more there are (`most`). */
export function MasterJobMarks({ marks, most, onOpen }: { marks: Mark[]; most?: number; onOpen: (mark: Mark) => void }) {
  const shown = marks.slice(0, most ?? marks.length);
  const more = marks.slice(shown.length);
  return (
    <span className={`flex gap-1 ${most === undefined ? "flex-wrap" : ""}`}>
      {shown.map((m) => (
        <button
          key={m.key}
          type="button"
          title={m.text}
          onClick={(e) => {
            // The row opens the master job on its first tab.
            e.stopPropagation();
            onOpen(m);
          }}
          // On the page a long one takes a second line; in the list a row keeps to one.
          className={`${PILL_CLASS} ${most === undefined ? "max-w-full !whitespace-normal text-left" : ""} border-0 cursor-pointer ${m.tone === "red" ? "bg-red-100 text-red-700 hover:bg-red-200" : "bg-amber-100 text-amber-700 hover:bg-amber-200"}`}
        >
          {m.text}
        </button>
      ))}
      {more.length > 0 && (
        <Pill tone="slate" title={more.map((m) => m.text).join("\n")}>
          +{more.length}
        </Pill>
      )}
    </span>
  );
}

interface MasterJobStatusLineProps {
  masterJob: MasterJobItem;
  warehouseContainers: MasterJobDetail["warehouseContainers"];
  /** The hand-over note; "" for none. */
  note: string;
  onOpenNote: () => void;
  onOpen: (mark: Mark) => void;
}

/** Under the header's facts, on every tab: where the master job stands, what needs a look, and its sailing and warehouse container. */
export function MasterJobStatusLine({ masterJob: mj, warehouseContainers, note, onOpenNote, onOpen }: MasterJobStatusLineProps) {
  return (
    <div className="mt-2.5 pt-2 border-t border-indigo-100 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
      <span className="flex items-center gap-2">
        <span className={LABEL_TEXT}>Status</span>
        <MasterJobStage masterJob={mj} />
      </span>
      {mj.marks.length > 0 && (
        <span className="flex items-center gap-2 min-w-0" role="group" aria-label="Needs a look">
          <MasterJobMarks marks={mj.marks} onOpen={onOpen} />
        </span>
      )}
      {mj.sailing && (
        <span className="flex items-center gap-2">
          <span className={LABEL_TEXT}>Sailing</span>
          <Link href={`/co-loading/${mj.sailing.serviceId}/sailings/${mj.sailing.id}`} className={LINK}>
            {mj.sailing.name}
          </Link>
        </span>
      )}
      {warehouseContainers && warehouseContainers.length > 0 && (
        <span className="flex flex-wrap items-center gap-2">
          <span className={LABEL_TEXT}>Warehouse Container</span>
          {warehouseContainers.map((c) => (
            <Link key={c.id} href={`/warehouse/containers/${c.id}`} className={`${LINK} ${REF}`} title={c.gateOutAt ? "Open the warehouse container (gone out)" : "Open the warehouse container"}>
              {c.number || "No number"}
            </Link>
          ))}
        </span>
      )}
      {note && (
        <span className="flex items-center gap-2 min-w-0 max-w-full">
          <span className={`${LABEL_TEXT} shrink-0`}>Hand-over Note</span>
          <button type="button" onClick={onOpenNote} title={note} className={`${LINK} block max-w-[420px] truncate border-0 bg-transparent p-0 text-left cursor-pointer`}>
            {note}
          </button>
        </span>
      )}
    </div>
  );
}
