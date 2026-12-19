"use client";

import { useState } from "react";
import Link from "next/link";
import { Modal } from "antd";
import type { ColumnsType } from "antd/es/table";
import { CockpitLine } from "@/components/cockpit/CockpitLine";
import { Table } from "@/components/Table";
import { useTruckingManagersAudit, type TruckingAudit, type TruckingAuditKey, type TruckingAuditRow } from "@/hooks/useTruckingManagersAudit";
import { businessDateTime } from "@/lib/date";
import { HINT, LINK, MODAL_TITLE } from "@/styles/ui";
import { dash } from "../../_lib/format";
import { auditLabel, auditNote } from "../_lib/audit";

const wrapped = (v: string) => (v ? <div className="whitespace-normal [overflow-wrap:anywhere]">{v}</div> : dash);

const COLUMNS: ColumnsType<TruckingAuditRow> = [
  {
    title: "On what",
    key: "ref",
    width: 170,
    render: (_: unknown, r) => (
      <Link href={r.href} className={`font-semibold ${LINK}`}>
        {r.ref}
      </Link>
    ),
  },
  { title: "Who", dataIndex: "who", width: 160, render: wrapped },
  // On the company's clock, wherever the manager sits.
  { title: "When (Prague time)", dataIndex: "at", width: 150, render: (v: string) => <span className="whitespace-nowrap tabular-nums">{businessDateTime(v)}</span> },
  { title: "What", dataIndex: "what", width: 330, render: wrapped },
  { title: "Why", dataIndex: "reason", width: 230, render: wrapped },
];

function AuditDialog({ auditKey, open, days, onClose }: { auditKey: TruckingAuditKey | null; open: boolean; days: number; onClose: () => void }) {
  const { list, isLoading, isError } = useTruckingManagersAudit(auditKey, open);
  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={
        auditKey && (
          <div>
            <div className={MODAL_TITLE}>
              {auditLabel(auditKey)} · last {days} days
            </div>
            <div className={`${HINT} mt-0.5 font-normal`}>{list ? auditNote(list) : isError ? "Could not be loaded" : "Loading…"}</div>
          </div>
        )
      }
      width="min(1100px, calc(100vw - 48px))"
      footer={null}
      destroyOnHidden
    >
      <Table<TruckingAuditRow>
        size="small"
        rowKey="id"
        scroll={{ x: 1040 }}
        loading={isLoading}
        dataSource={list?.rows ?? []}
        columns={COLUMNS}
        pagination={{ pageSize: 15, hideOnSinglePage: true, size: "small", showSizeChanger: false }}
        locale={{
          emptyText: isError ? (
            <span className="text-[13px] text-red-500">Could not load these rows. Close and open the list to try again.</span>
          ) : (
            <span className="text-[13px] text-slate-400">{isLoading ? "" : `Nothing in the last ${days} days.`}</span>
          ),
        }}
      />
    </Modal>
  );
}

// What was decided or overridden in the last 7 days (Council Outlay 16, step 7). It lists, it does not judge: only
// what happened is shown, and a figure opens who did it, when, on what and why.
export function AuditLine({ audit, both }: { audit: TruckingAudit; both: string }) {
  // The figure stays while its dialog closes, so the rows do not vanish first.
  const [figure, setFigure] = useState<TruckingAuditKey | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <CockpitLine label={`Audit · last ${audit.days} days${both}`}>
        {audit.items.length === 0 && <span className="text-slate-500">Nothing to report</span>}
        {audit.items.map(({ key, count }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setFigure(key);
              setOpen(true);
            }}
            title="Show who, when, on what and why"
            aria-label={`${auditLabel(key)}: ${count}. Show the rows`}
            className="cursor-pointer border-none bg-transparent p-0 text-left text-xs text-slate-700 hover:underline"
          >
            {auditLabel(key)} <b className="tabular-nums text-slate-900">{count}</b>
          </button>
        ))}
      </CockpitLine>
      <AuditDialog auditKey={figure} open={open} days={audit.days} onClose={() => setOpen(false)} />
    </>
  );
}
