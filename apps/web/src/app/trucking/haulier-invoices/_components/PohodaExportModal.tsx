"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, Checkbox, DatePicker, Modal } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { HaulierPohodaExport } from "@/lib/api/client";
import { businessDateTime, businessToday, formatDate } from "@/lib/date";
import { downloadDataUrl, fileDataUrl } from "@/lib/files";
import { HINT, LINK } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { exportCountText, lastMonth } from "../../_lib/pohodaExport";

const XML = "application/xml";
const EXPORTS_KEY = ["trucking", "pohoda-exports"] as const;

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<HaulierPohodaExport | null>(null);
  const exports = useQuery({ queryKey: EXPORTS_KEY, queryFn: async () => (await api.trucking.truckingPohodaExportList()).exports });

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = (await api.trucking.truckingPohodaExport({ from, to, includeExported })).export;
      downloadDataUrl(fileDataUrl({ fileBase64: res.contentBase64, contentType: XML }, XML), res.fileName);
      setDone(res);
      void queryClient.invalidateQueries({ queryKey: EXPORTS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["trucking"] });
    } catch (e) {
      setError(apiErrorMessage(e));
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
        {error && <Alert type="error" showIcon message={error} />}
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
