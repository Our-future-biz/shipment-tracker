"use client";

import { Input } from "antd";
import { AI_PICTURE_TOO_LARGE, tooLargeForAi } from "@/lib/aiPicture";
import { formatFileSize } from "@/lib/files";
import { BTN_GHOST, BTN_SM, HINT, LABEL_TEXT, LINK } from "@/styles/ui";

const MAX_TEXT = 6000;
/** The server reads no shorter message (extractText: MinLen<10>). */
const MIN_TEXT = 10;
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";

/** Whether there is enough to read: a file, or a whole message. */
export const canReadNotice = (text: string, file: File | null): boolean => !!file || text.trim().length >= MIN_TEXT;

interface NoticeSourceProps {
  text: string;
  file: File | null;
  onText: (text: string) => void;
  onFile: (file: File | null) => void;
  onError: (words: string) => void;
}

/** A carrier's notice to read: its text pasted, or its file. */
export function NoticeSource({ text, file, onText, onFile, onError }: NoticeSourceProps) {
  return (
    <>
      <p className={`${HINT} m-0`}>An arrival notice, a delay or schedule change, a terminal&apos;s or airline&apos;s message. Nothing is kept until you have looked it over.</p>
      <div>
        <label htmlFor="notice-text" className={LABEL_TEXT}>Paste the message</label>
        <Input.TextArea id="notice-text" className="mt-1" rows={7} maxLength={MAX_TEXT} disabled={!!file} value={text} onChange={(e) => onText(e.target.value)} />
        {!file && text.trim() && text.trim().length < MIN_TEXT && <p className={`${HINT} m-0 mt-1`}>Paste the whole message: at least {MIN_TEXT} characters.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${BTN_GHOST} ${BTN_SM} cursor-pointer focus-within:ring-2 focus-within:ring-indigo-500 focus-within:ring-offset-1`}>
          {file ? "Choose another file" : "Or upload a file"}
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              const chosen = e.target.files?.[0] ?? null;
              // A picture larger than the AI reads is said here, not uploaded and read for nothing.
              if (chosen && tooLargeForAi(chosen)) onError(AI_PICTURE_TOO_LARGE);
              else onFile(chosen);
              e.target.value = "";
            }}
          />
        </label>
        {file && (
          <span className={HINT}>
            {file.name} · {formatFileSize(file.size)} ·{" "}
            <button type="button" onClick={() => onFile(null)} className={`${LINK} cursor-pointer bg-transparent border-none p-0 text-[12px]`}>
              Remove
            </button>
          </span>
        )}
      </div>
    </>
  );
}
