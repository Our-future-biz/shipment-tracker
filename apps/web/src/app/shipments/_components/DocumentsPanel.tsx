"use client";

import { useCanManageDocuments } from "@/lib/auth/AuthContext";
import { useRef, useState, type DragEvent } from "react";
import { Button, Input, Tooltip } from "antd";
import { useMessages } from "@/lib/toast";
import { DeleteOutlined, DownloadOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { useMutation } from "@tanstack/react-query";
import { api, apiErrorMessage, apiFileUrl } from "@/lib/api";
import { useFilePreview } from "@/hooks/useFilePreview";
import { PreviewButton } from "@/components/PreviewButton";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LoadFailed } from "@/components/LoadFailed";
import { READING_SHIPMENT, deleteDocumentQuestion } from "@/lib/documentQuestions";
import { useDocumentQuestion } from "@/hooks/useDocumentQuestion";
import { EMPTY_FILE, fileToBase64, formatFileSize, tooLargeToSend } from "@/lib/files";
import { foldIncludes } from "@/lib/fold";
import { useShipmentAttachments } from "@/hooks/useShipmentAttachments";
import { documentTypeLabel, guessDocumentType } from "@/lib/documentTypes";
import { ExtBadge } from "@/app/shipments/[jobNumber]/tabs/docsShared";
import { HINT, ICON_BTN_GHOST, LINK } from "@/styles/ui";

// The shipment's documents, as a side panel: just the list, with drag & drop and "+".
// The full page with the required-document checklist lives in the Documents tab.

// A drag that carries files (not selected text or a link).
const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

/** What was added and as what: the types guessed from the names, which the Documents tab puts right. */
export function addedMessage(guessed: readonly string[]): string {
  if (guessed.length === 1) {
    return guessed[0]
      ? `Added as ${documentTypeLabel(guessed[0])}, guessed from the file name. Not right? Change the type in the Documents tab`
      : "Document added with no type: choose it in the Documents tab";
  }
  const untyped = guessed.filter((t) => !t).length;
  return `${guessed.length} documents added, their types guessed from the file names${untyped ? ` (${untyped} with none)` : ""}. Check them in the Documents tab`;
}

export function DocumentsPanel({ shipmentId }: { shipmentId: string }) {
  // Anyone can add a document; only a manager, an admin or a superadmin can delete one.
  const canManageDocuments = useCanManageDocuments();
  const messageApi = useMessages();
  const [search, setSearch] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const filePreview = useFilePreview();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { attachments, isLoading, isLoadingError, error, refetch, refresh, previewSource } = useShipmentAttachments(shipmentId);
  // Without the diacritics, as the Documents tab: "zadost" finds "Žádost.pdf".
  const files = attachments.filter((a) => foldIncludes(a.fileName, search));

  // The file is removed from storage too, so Delete asks first (as in the Documents tab).
  const { asked: confirmDelete, ask: askDelete, close: closeDelete, reading: deleteReading } = useDocumentQuestion(shipmentId);
  const remove = useMutation({
    mutationFn: (id: string) => api.shipments.attachmentDelete(shipmentId, id),
    onSuccess: refresh,
    onError: (e) => messageApi.error(`Could not delete the document: ${apiErrorMessage(e)}`),
  });

  // The document type is guessed from the file name, and the message says so: it can be corrected in the
  // Documents tab until customs has reviewed the document.
  const upload = async (list: FileList | File[] | null) => {
    const picked = Array.from(list ?? []);
    if (picked.length === 0) return;
    setUploading(true);
    const failed: string[] = [];
    const guessed: string[] = [];
    for (const file of picked) {
      const refusal = file.size === 0 ? EMPTY_FILE : tooLargeToSend(file);
      if (refusal) {
        failed.push(`${file.name}: ${refusal}`);
        continue;
      }
      const documentType = guessDocumentType(file.name);
      try {
        await api.shipments.attachmentCreate(shipmentId, {
          fileName: file.name,
          fileSize: file.size,
          fileType: file.type || "application/octet-stream",
          contentBase64: await fileToBase64(file),
          documentType,
        });
        guessed.push(documentType);
      } catch (err) {
        console.error("Attachment upload failed", file.name, err);
        failed.push(`${file.name}: ${apiErrorMessage(err)}`);
      }
    }
    await refresh();
    setUploading(false);
    if (failed.length) messageApi.error(failed.length === 1 ? failed[0]! : `${failed.length} of ${picked.length} files failed. ${failed[0]}`);
    else messageApi.success(addedMessage(guessed));
  };

  return (
    // The preview and the delete dialog sit outside the drop area: a dialog's events bubble through
    // React to its parent, so a file dropped on an open preview would otherwise be attached.
    <>
      <div
        className={`flex flex-col h-full ${dragOver ? "bg-indigo-50" : "bg-white"}`}
        onDragOver={(e) => {
          // Only files: dragging selected text is no upload.
          if (!isFileDrag(e)) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          setDragOver(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => void upload(e.target.files).finally(() => (e.target.value = ""))} />

        <div className="shrink-0 flex items-center gap-2 px-4 py-3 border-b border-slate-200">
          <Input
            size="small"
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Search by file name…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Tooltip title="Add documents">
            <Button
              type="primary"
              aria-label="Add documents"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              icon={<PlusOutlined />}
              className="shrink-0"
            />
          </Tooltip>
        </div>

        <div className="flex-1 overflow-y-auto">
          {isLoading && <p className={`${HINT} text-center py-6`}>Loading…</p>}
          {!isLoading && files.length === 0 && (
            <p className={`${HINT} text-center py-10 px-6`}>
              {isLoadingError ? (
                <LoadFailed what="the documents" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
              ) : search ? (
                "No file matches the search."
              ) : (
                "No documents yet — drop files here or add them with +."
              )}
            </p>
          )}
          {files.map((f) => (
            <div key={f.id} className="group flex items-center gap-3 px-4 py-2.5 border-b border-slate-100 hover:bg-slate-50">
              <ExtBadge fileName={f.fileName} />
              <div className="min-w-0 flex-1">
                {/* The name opens the file in the app's preview, as the eye does. */}
                <a
                  href={apiFileUrl(f.contentUrl)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={filePreview.previewOnClick(previewSource(f))}
                  title={f.fileName}
                  className={`block text-[13px] font-medium truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${LINK}`}
                >
                  {f.fileName}
                </a>
                <div className={`${HINT} truncate`}>
                  {formatFileSize(f.fileSize)}
                  {f.documentType ? ` · ${documentTypeLabel(f.documentType)}` : ""}
                  {f.uploadedByName ? ` · ${f.uploadedByName}` : ""}
                </div>
              </div>
              <PreviewButton fileName={f.fileName} onClick={() => void filePreview.open(previewSource(f))} />
              {/* Download stays on the page, and a link that no longer works says so. */}
              <Tooltip title="Download">
                <button
                  type="button"
                  aria-label={`Download ${f.fileName}`}
                  onClick={() => void filePreview.download(previewSource(f))}
                  className={`${ICON_BTN_GHOST} !text-slate-500 hover:!text-slate-900`}
                >
                  <DownloadOutlined aria-hidden />
                </button>
              </Tooltip>
              {canManageDocuments && (
              <Tooltip title="Delete">
                <button
                  type="button"
                  aria-label={`Delete ${f.fileName}`}
                  onClick={() => void askDelete(f)}
                  // Shown on hover, and also when reached with the keyboard.
                  className={`${ICON_BTN_GHOST} opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:!text-red-600`}
                >
                  <DeleteOutlined />
                </button>
              </Tooltip>
              )}
            </div>
          ))}
        </div>

        <div className={`${HINT} shrink-0 px-4 py-2 border-t border-slate-200`}>
          {uploading ? "Uploading…" : dragOver ? "Drop the files to attach them" : `${files.length} file${files.length === 1 ? "" : "s"} · drop files anywhere in this panel`}
        </div>
      </div>

        {filePreview.modal}
        <ConfirmModal
          open={!!confirmDelete}
          danger
          title="Delete document?"
          description={confirmDelete?.around ? deleteDocumentQuestion(confirmDelete.document, confirmDelete.around) : confirmDelete ? READING_SHIPMENT : ""}
          confirmLabel="Delete"
          loading={deleteReading}
          onClose={closeDelete}
          onConfirm={() => {
            if (!confirmDelete?.around) return;
            remove.mutate(confirmDelete.document.id);
            closeDelete();
          }}
        />
    </>
  );
}
