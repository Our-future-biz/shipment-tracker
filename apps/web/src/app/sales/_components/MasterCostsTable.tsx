"use client";

import Link from "next/link";
import { Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import { DataTable } from "@/components/DataTable";
import { Pill } from "@/components/Pill";
import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { LEFT_OVER_WHY } from "@/lib/masterJobLeftOver";
import { fmtMoney } from "@/lib/money";
import { HINT, LABEL_TEXT, LINK, REF } from "@/styles/ui";
import { periodBasisLabel, provisionalText } from "../_lib/jobPeriod";

type Row = interfaces.JobProfitMasterCost;

const czk = (v: number) => fmtMoney(v, "CZK", true);

const columns: ColumnsType<Row> = [
  {
    title: "Master Job",
    dataIndex: "mczNumber",
    render: (v: string, r) => <Link href={`/master-jobs?open=${r.masterJobId}&tab=costs`} className={`${REF} ${LINK}`}>{v}</Link>,
  },
  {
    title: "Dated by",
    key: "date",
    render: (_: unknown, r) => (
      <span className="whitespace-nowrap">
        {periodBasisLabel(r.basis)} {formatDate(r.date)}
        {r.provisional && (
          <Tooltip title={provisionalText(r.basis)}>
            <Pill tone="amber" className="ml-1.5">provisional</Pill>
          </Tooltip>
        )}
      </span>
    ),
  },
  { title: "Why", dataIndex: "why", render: (why: Row["why"]) => why.map((w) => LEFT_OVER_WHY[w]).join("; ") },
  {
    title: "Costs (CZK)",
    dataIndex: "costCzk",
    align: "right",
    render: (v: number, r) => (
      <span className="tabular-nums">
        {czk(v)}
        {r.unconverted.length > 0 && (
          <Tooltip title={`No ČNB average for ${r.unconverted.join(", ")} — left out`}>
            <span className="ml-1 text-warn">*</span>
          </Tooltip>
        )}
      </span>
    ),
  },
];

interface MasterCostsTableProps {
  rows: Row[];
  /** What the jobs earned, without these costs. */
  jobsProfitCzk: number;
  /** The master jobs with such a cost and no date. */
  undated: number;
}

/** The master jobs' costs that no shipment carries, so that no job of the report has them (Council Outlay 17, M3). */
export function MasterCostsTable({ rows, jobsProfitCzk, undated }: MasterCostsTableProps) {
  if (!rows.length && !undated) return null;
  const total = rows.reduce((sum, r) => sum + r.costCzk, 0);
  return (
    <div className="mb-4">
      <h3 className={`m-0 mb-1 ${LABEL_TEXT}`}>Master Job costs on no shipment</h3>
      <p className={`m-0 mb-2 ${HINT}`}>
        In no job&apos;s costs or profit. Together {czk(total)}; the jobs&apos; profit after them is {czk(jobsProfitCzk - total)}.
        {undated > 0 && ` ${undated} master job${undated === 1 ? "" : "s"} with such costs and without any date not shown.`}
      </p>
      {rows.length > 0 && <DataTable<Row> dataSource={rows} columns={columns} rowKey="masterJobId" scroll={{ x: "max-content" }} />}
    </div>
  );
}
