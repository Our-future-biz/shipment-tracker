"use client";

import Link from "next/link";
import { LockOutlined } from "@ant-design/icons";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { PreviewButton } from "@/components/PreviewButton";
import { RowActionsMenu } from "@/components/RowActionsMenu";
import type { useFilePreview } from "@/hooks/useFilePreview";
import type { useShipmentMasterJobPapers } from "@/hooks/useHousePapers";
import { apiErrorMessage, apiFileUrl } from "@/lib/api";
import { formatDate } from "@/lib/date";
import { documentTypeLabel } from "@/lib/documentTypes";
import { CARD_BAR, CARD_ICON, CARD_TITLE, HINT, LINK, REF } from "@/styles/ui";
import { CARD } from "../_components/detailStyles";
import { ExtBadge } from "./docsShared";

interface MasterJobPapersCardProps {
  papers: ReturnType<typeof useShipmentMasterJobPapers>;
  preview: Pick<ReturnType<typeof useFilePreview>, "open" | "download" | "previewOnClick">;
}

/** The booking and the Master B/L filed on the shipment's master job (Council Outlay 17, H5): read only here, and for us alone. Nothing when there are none. */
export function MasterJobPapersCard({ papers, preview }: MasterJobPapersCardProps) {
  const { data } = papers;
  if (papers.isLoadingError) {
    return (
      <p className="m-0 text-center">
        <LoadFailed what="the master job's papers" error={apiErrorMessage(papers.error)} onRetry={() => void papers.refetch()} />
      </p>
    );
  }
  if (!data?.masterJobId || data.documents.length === 0) return null;
  return (
    <section aria-labelledby="master-papers-title" className={CARD}>
      <div className={CARD_BAR}>
        <span aria-hidden className={`${CARD_ICON} shrink-0`}><LockOutlined /></span>
        <h3 id="master-papers-title" className={`${CARD_TITLE} min-w-0`}>From the master job</h3>
        <Link href={`/master-jobs?open=${data.masterJobId}&tab=documents`} className={`${REF} ${LINK}`}>{data.mczNumber}</Link>
        <Pill tone="amber" className="ml-auto" title="Filed on the master job: they name the carrier, so they are not for the customer or an agent">Internal</Pill>
      </div>
      <ul className="m-0 list-none px-4 py-1">
        {data.documents.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 py-2 last:border-b-0">
            <ExtBadge fileName={file.fileName} className="w-8 h-7" />
            <a
              href={apiFileUrl(file.contentUrl)}
              target="_blank"
              rel="noreferrer"
              onClick={preview.previewOnClick(papers.previewSource(file))}
              title={file.fileName}
              className={`min-w-[120px] flex-1 truncate text-[13px] font-medium ${LINK}`}
            >
              {file.fileName}
            </a>
            <span className="text-[13px] text-slate-700">{documentTypeLabel(file.documentType)}</span>
            <span className={`${HINT} tabular-nums`}>{file.uploadedByName} · {formatDate(file.createdAt)}</span>
            <PreviewButton fileName={file.fileName} onClick={() => void preview.open(papers.previewSource(file))} />
            <RowActionsMenu label={`Actions for ${file.fileName}`} onDownload={() => void preview.download(papers.previewSource(file))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
