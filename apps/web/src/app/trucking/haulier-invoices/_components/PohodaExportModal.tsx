"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, Checkbox, DatePicker, Modal } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage, isAPIError } from "@/lib/api";
import type { HaulierPohodaExport } from "@/lib/api/client";
import { businessDateTime, businessToday, formatDate } from "@/lib/date";
import { downloadDataUrl, fileDataUrl } from "@/lib/files";
import { HINT, LINK } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { earlierThan, exportCountText, lastMonth, leftOutText, numbersText, skippedOf } from "../../_lib/pohodaExport";

const XML = "application/xml";
const EXPORTS_KEY = ["trucking", "pohoda-exports"] as const;
const NOT_EXPORTED_KEY = ["trucking", "pohoda-not-exported"] as const;

interface PohodaExportModalProps {
  onClose: () => void;
}

const DayInput = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <DatePicker aria-label={label} format="DD.MM.YYYY" allowClear={false} value={dayjs(value)} onChange={(d) => d && onChange(d.format("YYYY-MM-DD"))} className="w-full" />
);

// A manager hands the approved haulier invoices and credit notes of the DUZP days to Pohoda as received documents
// (Owl Council 3, D13): an XML file to import there. What an earlier export carried is left out unless asked for
// again; every export stays listed with "Download again" (the same file).
export const PohodaExportModal = ({ onClose }: PohodaExportModalProps) => {
  const queryClient = useQueryClient();
  const start = lastMonth(businessToday());
  const [from, setFrom] = useState(start.from);
  const [to, setTo] = useState(start.to);
  const [includeExported, setIncludeExported] = useState(false);
  // On unless unticked (Test Council S11-04): a document approved after its month was exported goes in this file.
  const [includeEarlier, setIncludeEarlier] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<ReturnType<typeof skippedOf>>([]);
  const [done, setDone] = useState<HaulierPohodaExport | null>(null);
  const exports = useQuery({ queryKey: EXPORTS_KEY, queryFn: async () => (await api.trucking.truckingPohodaExportList()).exports });
  const notExported = useQuery({ queryKey: NOT_EXPORTED_KEY, queryFn: () => api.trucking.truckingPohodaNotExported() });
  const earlier = earlierThan(notExported.data?.documents ?? [], from);

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    setLeftOut([]);
    try {
      const res = (await api.trucking.truckingPohodaExport({ from, to, includeExported, includeEarlier })).export;
      downloadDataUrl(fileDataUrl({ fileBase64: res.contentBase64, contentType: XML }, XML), res.fileName);
      setDone(res);
      void queryClient.invalidateQueries({ queryKey: EXPORTS_KEY });
      void queryClient.invalidateQueries({ queryKey: NOT_EXPORTED_KEY });
      void queryClient.invalidateQueries({ queryKey: ["trucking"] });
    } catch (e) {
      setError(apiErrorMessage(e));
      // Nothing could go in the file: which documents were left out and why, not only how many.
      setLeftOut(isAPIError(e) ? skippedOf(e.details) : []);
    } finally {
      setBusy(false);
    }
  };
  const handleAgain = async (id: string) => {
    try {
      const { file } = await api.trucking.truckingPohodaExportFile(id);
      downloadDataUrl(fileDataUrl({ ...file, contentType: XML }, XML), file.fileName);
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  return (
    <Modal
      open
      title="Export haulier invoices to Pohoda"
      okText={done ? "Close" : "Export"}
      confirmLoading={busy}
      onOk={done ? onClose : handleExport}
      onCancel={onClose}
      cancelButtonProps={done ? { style: { display: "none" } } : undefined}
      destroyOnHidden
      width={640}
    >
      <div className="flex flex-col gap-3">
        <p className={`m-0 ${HINT}`}>
          The approved haulier invoices and credit notes whose DUZP falls in the period, as received documents in an XML file to import in Pohoda (File → Data
          exchange → XML import). The haulier&apos;s own number is kept as the original document; Pohoda gives its own number.
        </p>
        {!done && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <TruckingField label="DUZP from">
                <DayInput label="DUZP from" value={from} onChange={setFrom} />
              </TruckingField>
              <TruckingField label="DUZP to">
                <DayInput label="DUZP to" value={to} onChange={setTo} />
              </TruckingField>
            </div>
            <Checkbox checked={includeExported} onChange={(e) => setIncludeExported(e.target.checked)}>
              Put in again what an earlier export carried
            </Checkbox>
            {earlier.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message={`${earlier.length} approved document${earlier.length === 1 ? "" : "s"} with a DUZP before ${formatDate(from)} ${earlier.length === 1 ? "is" : "are"} in no export yet`}
                description={
                  <div className="flex flex-col gap-2">
                    <span>
                      Approved after their month&apos;s file was made: {numbersText(earlier.map((d) => `${d.invoiceNumber} (${d.haulierName}, ${formatDate(d.day)})`))}
                      {notExported.data?.truncated ? " — and more" : ""}. Pohoda books each on its DUZP: ask the accountant first if that month is already closed.
                    </span>
                    <Checkbox checked={includeEarlier} onChange={(e) => setIncludeEarlier(e.target.checked)}>
                      Take them into this file
                    </Checkbox>
                  </div>
                }
              />
            )}
          </>
        )}
        {done && (
          <Alert
            type="success"
            showIcon
            message={`${exportCountText(done)} exported — ${done.fileName} is downloading`}
            description={
              done.skipped.length || done.warnings.length ? (
                <ul className="m-0 pl-5">
                  {done.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                  {done.skipped.map((s) => (
                    <li key={`${s.haulierName}:${s.invoiceNumber}`}>
                      {s.invoiceNumber} ({s.haulierName}) left out: {s.reason}
                    </li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            description={
              leftOut.length ? (
                <ul className="m-0 pl-5">
                  {leftOut.map((s) => (
                    <li key={`${s.haulierName}:${s.invoiceNumber}`}>
                      {s.invoiceNumber} ({s.haulierName}) left out: {s.reason}
                    </li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
        {!!exports.data?.length && (
          <div>
            <div className="mb-1 text-[12px] font-semibold text-slate-600">Earlier exports</div>
            <ul className="m-0 flex max-h-[180px] list-none flex-col gap-1 overflow-y-auto p-0 text-[13px]">
              {exports.data.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="tabular-nums">
                    {formatDate(e.from)} – {formatDate(e.to)}
                  </span>
                  <span className={HINT}>
                    {e.documents} document{e.documents === 1 ? "" : "s"} · {businessDateTime(e.at)} · {e.by}
                  </span>
                  {/* What the file could not take, kept with the export (Review 3 R3A-3). */}
                  {e.skipped.length > 0 && (
                    <span className="text-amber-700" title={e.skipped.map((s) => `${s.invoiceNumber} (${s.haulierName}): ${s.reason}`).join("\n")}>
                      {leftOutText(e.skipped.map((s) => s.invoiceNumber))}
                    </span>
                  )}
                  <button type="button" className={`${LINK} ml-auto border-0 bg-transparent p-0 text-[12px] font-semibold`} onClick={() => void handleAgain(e.id)}>
                    Download again
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
};
