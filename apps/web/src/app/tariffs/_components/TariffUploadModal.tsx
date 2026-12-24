"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Radio, Select, Spin, Upload } from "antd";
import { InboxOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { useNow } from "@/hooks/useNow";
import { apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { fileToBase64 } from "@/lib/files";
import { useToast } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { TARIFF_FILE_ACCEPT, tariffFileProblem } from "../_lib/railTariffs";
import type { TariffUploadSlot } from "./TariffSupplierView";

const NEW_TARIFF = "new";

/** A tariff a file can be a new version of, with what it is for in words. */
interface UploadTarget {
  id: string;
  name: string;
  forText: string;
}

/** The file as it is sent. */
interface UploadFile {
  fileName: string;
  fileBase64: string;
  /** Read it although the same file is already there: asked once the server has refused it, naming the version */
  allowSameFile?: boolean;
}

/** How long reading a file is said to take; after it the dialog says that it takes longer. */
const USUAL_READING_MS = 120_000;

// What the dialog says while the server reads: for how long already, and that nobody has to wait here.
const ReadingNote = ({ fileName, text }: { fileName: string; text: string }) => {
  const [since] = useState(() => Date.now());
  const ms = Math.max(0, useNow(1000).getTime() - since);
  const seconds = Math.floor(ms / 1000);
  return (
    <div className="flex items-start gap-3 text-[13px] text-slate-700">
      <Spin size="small" className="mt-0.5" />
      <div className="min-w-0 break-words">
        Reading {fileName}: {text}{" "}
        <span className="tabular-nums text-slate-500">
          ({Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")})
        </span>
        <div className="mt-1 text-slate-500">
          {ms > USUAL_READING_MS && "It takes longer than usual; a large file can take several minutes. "}
          You can close this window: the reading goes on, and you will be told when the draft is ready.
        </div>
      </div>
    </div>
  );
};

interface TariffUploadModalProps extends TariffUploadSlot {
  supplierName: string;
  tariffs: UploadTarget[];
  /** Asks the server to read the file: as a new version of `tariffId`, or as a new tariff when it is null */
  upload: (tariffId: string | null, file: UploadFile) => Promise<{ id: string }>;
  isUploading: boolean;
  /** What a new tariff is for, ticked before its file: the question, its fields and what is still missing */
  newTariff: { question: string; fields: ReactNode; problem: string | null };
  texts: {
    /** "next year's prices" */
    nextVersion: string;
    /** "another price list of this operator" */
    another: string;
    /** "the operator's tariff file" */
    file: string;
    /** Under the drop zone: the files taken */
    hint: string;
    /** While the file is read: "the AI works out the layout, … This can take up to a minute." */
    reading: string;
  };
}

// Upload of a supplier's tariff file: a new version of one of its tariffs or a new tariff, for
// which the user first ticks what it is for. The AI reads the file's layout and the rows are read
// into a draft, which the next page shows for checking; nothing prices with it yet.
export function TariffUploadModal({ open, onClose, onUploaded, supplierName, tariffs, upload, isUploading, newTariff, texts, versionTexts }: TariffUploadModalProps) {
  const toast = useToast();
  const [target, setTarget] = useState<string>(tariffs[0]?.id ?? NEW_TARIFF);
  const [fileName, setFileName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A file the server already has, held until the user says whether to read it all the same.
  const [sameFile, setSameFile] = useState<{ file: File; message: string } | null>(null);
  // Several files dropped at once: only the first one is read, and the dialog says so.
  const [dropped, setDropped] = useState<string[]>([]);
  // Closed, or its page left, while a file was read: the result is told, never opened over what the user does now.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  // A file let go beside the drop zone (or while it takes none) would be opened by the browser in place of the app.
  useEffect(() => {
    if (!open) return;
    const refuse = (e: DragEvent) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, [open]);
  const isNew = target === NEW_TARIFF;
  // A new tariff cannot be saved without what it is for, so the file waits for it.
  const notReady = isNew ? newTariff.problem : null;

  const handleFile = async (file: File, allowSameFile = false) => {
    setFileName(file.name);
    setSameFile(null);
    const fileProblem = tariffFileProblem(file);
    setProblem(fileProblem);
    if (fileProblem) return;
    try {
      const version = await upload(isNew ? null : target, { fileName: file.name, fileBase64: await fileToBase64(file), ...(allowSameFile ? { allowSameFile } : {}) });
      if (left.current) toast.notify({ title: `${file.name} is read`, description: `Its draft is on ${supplierName}'s page in Tariffs, to be checked.`, type: "success" });
      else onUploaded(version.id);
    } catch (e) {
      const message = apiErrorMessage(e);
      if (left.current) toast.error(`Could not upload ${file.name}: ${message}`);
      else if (isAPIError(e) && e.code === ErrCode.AlreadyExists) setSameFile({ file, message });
      else setProblem(message);
    }
  };

  // Another tariff chosen: the question was about the one before.
  const handleTarget = (next: string) => {
    setTarget(next);
    setSameFile(null);
  };

  return (
    // The dialog is opened afresh each time (its owner keys it), so closing has nothing to reset. Not by a
    // click beside it while a file is read: that is easily done by accident.
    <AppModal open={open} onClose={onClose} maskClosable={!isUploading} title="Upload tariff" subtitle={supplierName} footer={null}>
      <div className="flex flex-col gap-4 min-w-0">
        {tariffs.length > 0 && (
          <div className="flex flex-col gap-2 text-[13px]">
            <Radio.Group value={isNew ? NEW_TARIFF : "version"} disabled={isUploading} onChange={(e) => handleTarget(e.target.value === NEW_TARIFF ? NEW_TARIFF : tariffs[0]!.id)}>
              <div className="flex flex-col gap-1.5">
                <Radio value="version">A new version of an existing tariff (e.g. {texts.nextVersion})</Radio>
                <Radio value={NEW_TARIFF}>A new tariff ({texts.another})</Radio>
              </div>
            </Radio.Group>
            {!isNew && (
              <Select
                aria-label="Tariff"
                className="w-full min-w-0"
                value={target}
                disabled={isUploading}
                onChange={handleTarget}
                options={tariffs.map((t) => ({
                  value: t.id,
                  label: (
                    <span className="flex items-baseline gap-2 min-w-0">
                      <span className="truncate">{t.name}</span>
                      <span className="truncate shrink-[4] text-[12px] text-slate-400">{t.forText}</span>
                    </span>
                  ),
                }))}
                // Two tariffs can have one name and be for the same: the newest version tells them apart.
                optionRender={(option) => (
                  <div className="min-w-0">
                    {option.label}
                    <div className="text-[12px] text-slate-500 whitespace-normal">{versionTexts[String(option.value)]}</div>
                  </div>
                )}
              />
            )}
            {!isNew && versionTexts[target] && <div className={HINT}>Newest version: {versionTexts[target]}</div>}
          </div>
        )}

        {isNew && (
          <div className="flex flex-col gap-2">
            <div className="text-[13px] text-slate-700">{newTariff.question}</div>
            {newTariff.fields}
          </div>
        )}

        <Upload.Dragger
          accept={TARIFF_FILE_ACCEPT}
          multiple={false}
          showUploadList={false}
          disabled={isUploading || !!notReady}
          onDrop={(e) => setDropped([...e.dataTransfer.files].map((f) => f.name))}
          beforeUpload={(file) => {
            void handleFile(file);
            return false;
          }}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">Drop {texts.file} here, or click to choose it</p>
          <p className="ant-upload-hint">{notReady ? `${notReady} above first.` : texts.hint}</p>
        </Upload.Dragger>

        {dropped.length > 1 && dropped[0] === fileName && (
          <Alert type="info" showIcon message={`${dropped.length} files were dropped; only ${fileName} is taken. Upload the others one at a time.`} />
        )}
        {isUploading && fileName && <ReadingNote fileName={fileName} text={texts.reading} />}
        {sameFile && (
          <Alert
            type="warning"
            showIcon
            message={sameFile.message}
            description={
              <div className="flex flex-wrap gap-2 mt-1">
                <Button size="small" type="primary" disabled={!!notReady} onClick={() => void handleFile(sameFile.file, true)}>
                  Upload it anyway
                </Button>
                <Button size="small" onClick={() => setSameFile(null)}>
                  Don&apos;t upload
                </Button>
              </div>
            }
          />
        )}
        {problem && <Alert type="error" showIcon message={fileName ? `${fileName}: ${problem}` : problem} />}
      </div>
    </AppModal>
  );
}
