"use client";

import { Button } from "antd";
import { DownloadOutlined } from "@ant-design/icons";
import type { PreviewSource, useFilePreview } from "@/hooks/useFilePreview";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiFileUrl } from "@/lib/api";
import { formatFileSize } from "@/lib/files";
import { LINK } from "@/styles/ui";

/** A paper's name, opened in the app's preview, with its size and its download. */
export function PaperLink({ file, source, preview }: { file: { fileName: string; fileSize: number; contentUrl: string }; source: PreviewSource; preview: ReturnType<typeof useFilePreview> }) {
  const size = useNarrowWindow() ? "large" : "small";
  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <a href={apiFileUrl(file.contentUrl)} target="_blank" rel="noreferrer" onClick={preview.previewOnClick(source)} className={`${LINK} font-medium [overflow-wrap:anywhere]`}>
        {file.fileName}
      </a>
      <span className="text-[12px] text-slate-500">{formatFileSize(file.fileSize)}</span>
      <Button type="text" size={size} icon={<DownloadOutlined />} aria-label={`Download ${file.fileName}`} onClick={() => void preview.download(source)} />
    </span>
  );
}
