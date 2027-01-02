"use client";

import { useState } from "react";
import { Alert, Button, Select, Spin } from "antd";
import Link from "next/link";
import { PreviewButton } from "@/components/PreviewButton";
import { SectionCard } from "@/components/SectionCard";
import { useFilePreview } from "@/hooks/useFilePreview";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { useMasterJob } from "@/hooks/useMasterJobs";
import { useFilePreAlertPaper, type PaperFile } from "@/hooks/usePreAlertPapers";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { isCancelled } from "@/lib/enums";
import { WriteUnclearError } from "@/lib/fileOnce";
import { HINT, LINK, TD, TH } from "@/styles/ui";
import { noSuggestionWhy, paperName, paperPages, suggestShipment, type PreAlertPaper } from "../_lib/preAlertPapers";

const NOT_KEPT = "";

interface PreAlertPapersProps {
  papers: readonly PreAlertPaper[];
  /** Their pages, by their place in the list; undefined while they are on their way. */
  files: readonly PaperFile[] | undefined;
  /** Fetches the pages of those that failed again. */
  onRetry: () => void;
  retrying: boolean;
  masterJobId: string;
}

/**
 * The invoices and packing lists of a pre-alert, each with the shipment it seems to belong to (Council Outlay 17, H7). A
 * person confirms or changes it; only then the pages go to that shipment's documents.
 */
export function PreAlertPapers({ papers, files, onRetry, retrying, masterJobId }: PreAlertPapersProps) {
  const { shipments, isLoading, error } = useMasterJob(masterJobId, { rereadOnFocus: true });
  const preview = useFilePreview();
  const fileIt = useFilePreAlertPaper();
  // What the user chose, by the paper's place; what they did not touch follows the suggestion.
  const [chosen, setChosen] = useState<Readonly<Record<number, string>>>({});
  const [filed, setFiled] = useState<Readonly<Record<number, { shipmentId: string; already: boolean }>>>({});
  const [failed, setFailed] = useState<Readonly<Record<number, string>>>({});
  const [saving, setSaving] = useState(false);

  const jobOf = (id: string) => shipments.find((s) => s.id === id)?.jobNumber ?? "the shipment";
  const rows = papers.map((paper) => {
    const suggestion = suggestShipment(paper, shipments);
    const file = files?.[paper.index];
    return { paper, suggestion, shipmentId: chosen[paper.index] ?? suggestion?.shipmentId, file: file && "file" in file ? file.file : null, error: file && "error" in file ? file.error : "" };
  });
  const toFile = rows.filter((r) => r.shipmentId && r.file && !filed[r.paper.index]);
  const undecided = rows.filter((r) => r.shipmentId === undefined && r.file && !filed[r.paper.index]).length;

  // The papers are kept nowhere but here until they are saved: leaving asks first. One chosen not to be kept is no loss.
  useUnsavedGuard(rows.some((r) => r.file && !filed[r.paper.index] && r.shipmentId !== NOT_KEPT), "pre-alert-papers");

  const save = async () => {
    setSaving(true);
    setFailed({});
    // One after another: two files of one shipment sent at once would each look at its documents before the other is there.
    for (const { paper, shipmentId, file } of toFile) {
      try {
        const { already } = await fileIt.mutateAsync({ shipmentId: shipmentId!, documentType: paper.documentType, file: file! });
        setFiled((f) => ({ ...f, [paper.index]: { shipmentId: shipmentId!, already } }));
      } catch (err) {
        const said = err instanceof WriteUnclearError ? `${err.message.charAt(0).toUpperCase()}${err.message.slice(1)}. Look at the Documents tab of ${jobOf(shipmentId!)} before saving it again.` : `Not saved: ${apiErrorMessage(err)}`;
        setFailed((f) => ({ ...f, [paper.index]: said }));
      }
    }
    setSaving(false);
  };

  const view = (file: interfaces.HblDocument) =>
    void preview.open({ fileName: file.fileName, fileType: file.fileType, load: async () => new Blob([Uint8Array.from(atob(file.fileBase64), (c) => c.charCodeAt(0))], { type: file.fileType }) });

  return (
    <SectionCard
      title={`Invoices and packing lists (${papers.length})`}
      extra={
        <Button size="small" type="primary" loading={saving} disabled={toFile.length === 0} onClick={() => void save()}>
          {toFile.length > 0 ? `Save ${toFile.length} to ${toFile.length === 1 ? "its shipment" : "their shipments"}` : "Save to the shipments"}
        </Button>
      }
      bodyClassName="p-0"
    >
      {error ? (
        <Alert className="!m-4" type="error" showIcon message={`The master job's shipments could not be read: ${error}`} />
      ) : isLoading || !files ? (
        <div className="flex justify-center py-6">
          <Spin />
        </div>
      ) : (
        <div className="overflow-x-auto px-4 pt-3 pb-3">
          <table className="w-full min-w-[720px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th scope="col" className={TH}>Document</th>
                <th scope="col" className={TH}>Seller → buyer</th>
                <th scope="col" className={`${TH} w-[320px]`}>Shipment</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ paper, suggestion, shipmentId, file, error: unread }) => {
                const done = filed[paper.index];
                return (
                  <tr key={paper.index} className="align-top">
                    <td className={`${TD} break-words`}>
                      <span className="font-medium text-slate-900">{paperName(paper)}</span> {file && <PreviewButton fileName={file.fileName} onClick={() => view(file)} />}
                      <span className={`${HINT} block`}>{paperPages(paper)}</span>
                    </td>
                    <td className={`${TD} break-words`}>
                      {paper.seller || paper.buyer ? `${paper.seller || "?"} → ${paper.buyer || "?"}` : <span className={HINT}>Not read</span>}
                    </td>
                    <td className={TD}>
                      {done ? (
                        <span>
                          {done.already ? "Was already on" : "Saved to"}{" "}
                          <Link href={`/shipments/${encodeURIComponent(done.shipmentId)}`} className={LINK}>
                            {jobOf(done.shipmentId)}
                          </Link>
                        </span>
                      ) : unread ? (
                        <>
                          <span className="block text-[12px] text-red-700">{unread}</span>
                          <Button size="small" className="mt-1" loading={retrying} onClick={onRetry}>
                            Try again
                          </Button>
                        </>
                      ) : (
                        <>
                          <Select
                            className="w-full"
                            showSearch
                            optionFilterProp="label"
                            placeholder="Choose the shipment"
                            aria-label={`Shipment of ${paperName(paper)}`}
                            disabled={saving}
                            value={shipmentId}
                            onChange={(id: string) => setChosen((c) => ({ ...c, [paper.index]: id }))}
                            options={[
                              ...shipments.map((s) => ({ value: s.id, label: [isCancelled(s.status) ? `${s.jobNumber} (Cancelled)` : s.jobNumber, s.houseBolNumber, s.consignee.split(/\r?\n/)[0]].filter(Boolean).join(" · ") })),
                              { value: NOT_KEPT, label: "Do not keep it" },
                            ]}
                          />
                          {suggestion && shipmentId === suggestion.shipmentId && <span className={`${HINT} mt-1 block`}>Suggested: {suggestion.why}</span>}
                          {!suggestion && shipmentId === undefined && <span className="mt-1 block text-[12px] text-amber-700">{noSuggestionWhy(paper)}</span>}
                          {failed[paper.index] && <span className="mt-1 block text-[12px] text-red-700">{failed[paper.index]}</span>}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className={`${HINT} m-0 border-t border-slate-100 px-4 py-2.5`}>
        Check each shipment before saving. {undecided > 0 ? `${undecided} without a shipment ${undecided === 1 ? "is" : "are"} not saved. ` : ""}What is not saved is gone with this page. Customs reviews invoices and packing lists.
      </p>
      {preview.modal}
    </SectionCard>
  );
}
