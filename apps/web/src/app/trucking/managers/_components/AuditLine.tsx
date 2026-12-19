"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, DatePicker, Modal, Select } from "antd";
import { FileExcelOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { CockpitLine } from "@/components/cockpit/CockpitLine";
import { Table } from "@/components/Table";
import { fetchTruckingManagersAuditExport, useTruckingManagersAudit, type TruckingAudit, type TruckingAuditKey, type TruckingAuditList, type TruckingAuditRow } from "@/hooks/useTruckingManagersAudit";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime, businessToday } from "@/lib/date";
import { downloadDataUrl } from "@/lib/files";
import { useToast } from "@/lib/toast";
import { HINT, LINK, MODAL_TITLE } from "@/styles/ui";
import { dash } from "../../_lib/format";
import { fileDataUrl } from "../../_lib/tariffUpload";
import { auditNote, countedAs, figureOptions, periodText, type AuditPeriod } from "../_lib/audit";

const wrapped = (v: string) => (v ? <div className="whitespace-normal [overflow-wrap:anywhere]">{v}</div> : dash);

/** `figures`: those of the list when every figure is shown together, so each row says which one it is. */
const columns = (figures: TruckingAuditList["figures"] | null): ColumnsType<TruckingAuditRow> => [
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
  ...(figures ? [{ title: "Counted as", key: "keys", width: 190, render: (_: unknown, r: TruckingAuditRow) => wrapped(countedAs(r.keys, figures)) }] : []),
  { title: "What", dataIndex: "what", width: 330, render: wrapped },
  { title: "Why", dataIndex: "reason", width: 230, render: wrapped },
];

interface AuditDialogProps {
  audit: TruckingAudit;
  figure: TruckingAuditKey | null;
  onFigure: (key: TruckingAuditKey | null) => void;
  open: boolean;
  onClose: () => void;
}

function AuditDialog({ audit, figure, onFigure, open, onClose }: AuditDialogProps) {
  const toast = useToast();
  const [period, setPeriod] = useState<AuditPeriod>(null);
  const [exporting, setExporting] = useState(false);
  const ask = { key: figure, period };
  const { list, isLoading, isError } = useTruckingManagersAudit(ask, open);
  const when = periodText(period, audit.days);

  const handleExport = async () => {
    setExporting(true);
    try {
      const file = await fetchTruckingManagersAuditExport(ask);
      downloadDataUrl(fileDataUrl(file), file.fileName);
    } catch (e) {
      toast.error(`Could not export the audit: ${apiErrorMessage(e)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={
        <div>
          <div className={MODAL_TITLE}>Audit · {when}</div>
          <div className={`${HINT} mt-0.5 font-normal`}>{isError ? "Could not be loaded" : list && !isLoading ? auditNote(list) : "Loading…"}</div>
        </div>
      }
      width="min(1200px, calc(100vw - 48px))"
      footer={null}
      destroyOnHidden
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select
          aria-label="What to show"
          value={figure ?? ""}
          options={figureOptions(list, audit, figure)}
          onChange={(v) => onFigure((v || null) as TruckingAuditKey | null)}
          popupMatchSelectWidth={false}
          className="w-[340px] max-w-full"
        />
        {/* Prague days, both included; cleared it is the last 7 days again. */}
        <DatePicker.RangePicker
          format="DD.MM.YYYY"
          placeholder={["Any period: from", "to"]}
          value={period ? [dayjs(period.from), dayjs(period.to)] : null}
          disabledDate={(d) => d.format("YYYY-MM-DD") > businessToday()}
          onChange={(v) => setPeriod(v?.[0] && v[1] ? { from: v[0].format("YYYY-MM-DD"), to: v[1].format("YYYY-MM-DD") } : null)}
        />
        <Button icon={<FileExcelOutlined />} loading={exporting} disabled={!list?.rows.length || isLoading} onClick={handleExport} className="ml-auto">
          Export to Excel
        </Button>
      </div>
      {!!list?.notKnown.length && <Alert type="warning" showIcon className="mb-3" message={`Could not be read, so not counted here: ${list.notKnown.join("; ")}`} />}
      <Table<TruckingAuditRow>
        size="small"
        rowKey="id"
        scroll={{ x: figure ? 1040 : 1230 }}
        loading={isLoading}
        dataSource={isError ? [] : (list?.rows ?? [])}
        columns={columns(figure ? null : (list?.figures ?? []))}
        pagination={{ pageSize: 15, hideOnSinglePage: true, size: "small", showSizeChanger: false }}
        locale={{
          emptyText: isError ? (
            <span className="text-[13px] text-red-500">Could not load these rows. Close and open the list to try again.</span>
          ) : (
            <span className="text-[13px] text-slate-400">{isLoading ? "" : `Nothing: ${when}.`}</span>
          ),
        }}
      />
    </Modal>
  );
}

// What was decided or overridden in the last 7 days (Council Outlay 16, step 7). It lists, it does not judge: only
// what happened is shown, and a figure opens who did it, when, on what and why; there any period can be picked and
// taken to Excel (Owl Council 4, K25).
export function AuditLine({ audit, both }: { audit: TruckingAudit; both: string }) {
  // The figure stays while its dialog closes, so the rows do not vanish first.
  const [figure, setFigure] = useState<TruckingAuditKey | null>(null);
  const [open, setOpen] = useState(false);
  // Every opening starts at the last 7 days.
  const [opened, setOpened] = useState(0);
  const show = (key: TruckingAuditKey | null) => {
    setFigure(key);
    setOpened((n) => n + 1);
    setOpen(true);
  };
  return (
    <>
      <CockpitLine label={`Audit · last ${audit.days} days${both}`}>
        {audit.items.length === 0 && <span className="text-slate-500">Nothing to report</span>}
        {audit.items.map(({ key, label, count }) => (
          <button
            key={key}
            type="button"
            onClick={() => show(key)}
            title="Show who, when, on what and why"
            aria-label={`${label}: ${count}. Show the rows`}
            className="cursor-pointer border-none bg-transparent p-0 text-left text-xs text-slate-700 hover:underline"
          >
            {label} <b className="tabular-nums text-slate-900">{count}</b>
          </button>
        ))}
        {audit.notKnown.length > 0 && <span className="text-xs text-amber-700">Could not be read: {audit.notKnown.join("; ")}</span>}
        <button type="button" onClick={() => show(null)} className={`cursor-pointer border-none bg-transparent p-0 text-left text-xs ${LINK}`}>
          Any period, Excel
        </button>
      </CockpitLine>
      <AuditDialog key={opened} audit={audit} figure={figure} onFigure={setFigure} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
