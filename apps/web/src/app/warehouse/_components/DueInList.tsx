"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "antd";
import { Table } from "@/components/Table";
import { AppCard } from "@/components/AppCard";
import { useWarehouse } from "@/hooks/useWarehouse";
import { useWarehouseDueIn } from "@/hooks/useWarehouseDueIn";
import { apiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import type { interfaces } from "@/lib/api/client";
import { BTN_PRIMARY, BTN_SM, EMPTY, HINT, LINK, REF } from "@/styles/ui";
import { DUE_IN_HEIGHT, dueInCutoffWords, dueInJobHref, dueInView, stillDue } from "../_lib/dueIn";
import { ImportOutcomeTag } from "./ShipmentImportPicker";

type Job = interfaces.WarehouseDueInShipment;
type ImportResult = interfaces.WarehouseImportResult;

// Most ids one import takes.
const IMPORT_MAX = 200;

/**
 * The jobs due at the warehouse (not received, not cancelled, ETA Warehouse less than 7 days away or passed, or booked on an
 * export sailing with its cut-off within 7 days or passed) that are not positions yet. "Bring in" makes each an expected position, so its pick-up can be arranged before the cargo
 * arrives. Collapses to one line while nothing is due; a long list scrolls inside the card.
 */
export function DueInList() {
  const due = useWarehouseDueIn();
  const { importShipments } = useWarehouse();
  const toast = useToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, ImportResult>>({});

  if (due.isError) return <div className={`${HINT} mt-3`}>Could not load the jobs due in: {apiErrorMessage(due.error)}</div>;
  const jobs = due.data?.jobs ?? [];
  // Collapsed to one line while empty (and while loading).
  if (due.isLoading) return null;
  const view = dueInView(jobs.length, !!due.data?.truncated);
  if (view.empty) return <div className={`${HINT} mt-3`}>Due in: Nothing is due in the next 7 days.</div>;
  // A failed row stays ticked only while the list still has it (it refreshes after a Bring in).
  const ticked = stillDue(picked, jobs);

  const bringIn = async () => {
    setBusy(true);
    const ids = [...ticked];
    const all: ImportResult[] = [];
    for (let i = 0; i < ids.length; i += IMPORT_MAX) {
      const chunk = ids.slice(i, i + IMPORT_MAX);
      try {
        all.push(...(await importShipments(chunk)).results);
      } catch (e) {
        const reason = apiErrorMessage(e);
        all.push(...chunk.map((shipmentId) => ({ shipmentId, jobNumber: "", outcome: "failed" as const, taskId: null, ref: "", movementId: null, reason })));
      }
    }
    setResults(Object.fromEntries(all.map((r) => [r.shipmentId, r])));
    // The ones that failed stay ticked, to try again.
    setPicked(all.filter((r) => r.outcome === "failed").map((r) => r.shipmentId));
    setBusy(false);
    const created = all.filter((r) => r.outcome === "created").length;
    if (created) toast.success(`${created} job${created === 1 ? "" : "s"} brought in`);
  };

  return (
    <AppCard
      title={view.title}
      extra={
        <Button className={`${BTN_PRIMARY} ${BTN_SM}`} disabled={!ticked.length} loading={busy} onClick={() => void bringIn()}>
          Bring in{ticked.length ? ` (${ticked.length})` : ""}
        </Button>
      }
      className="mt-4"
    >
      <Table<Job>
        size="small"
        rowKey="shipmentId"
        pagination={false}
        sticky={false}
        scroll={{ y: DUE_IN_HEIGHT }}
        dataSource={jobs}
        rowSelection={{ selectedRowKeys: ticked, onChange: (keys) => setPicked(keys.map(String)), getCheckboxProps: () => ({ disabled: busy }) }}
        columns={[
          {
            title: "Job",
            dataIndex: "jobNumber",
            key: "job",
            render: (v: string, j: Job) => (
              <Link href={dueInJobHref(j.shipmentId)} className={`${REF} font-semibold ${LINK}`}>
                {v}
              </Link>
            ),
          },
          { title: "Customer", dataIndex: "customerName", key: "customer", render: (v: string) => v || <span className={EMPTY}>—</span> },
          { title: "ETA Warehouse", dataIndex: "etaWarehouse", key: "eta", render: (v: string) => formatDate(v) || <span className={EMPTY}>—</span> },
          {
            title: "Sailing",
            key: "sailing",
            render: (_: unknown, { sailing: s }: Job) =>
              s ? (
                <>
                  {[s.name, s.hub].filter(Boolean).join(" · ")}
                  {s.cutoffDate && <span className={`block text-[12px] ${s.late ? "font-medium text-red-600" : "text-slate-500"}`}>{dueInCutoffWords(s, formatDate)}</span>}
                </>
              ) : (
                <span className={EMPTY}>—</span>
              ),
          },
          { title: "Cargo", dataIndex: "dimensionsSummary", key: "cargo", render: (v: string) => v || <span className={EMPTY}>—</span> },
          { title: "Status", dataIndex: "status", key: "status" },
          { title: "", key: "result", render: (_: unknown, j: Job) => {
              const result = results[j.shipmentId];
              return result ? <ImportOutcomeTag result={result} /> : null;
            } },
        ]}
      />
      {view.notice && <div className={`${HINT} mt-2`}>{view.notice}</div>}
    </AppCard>
  );
}
