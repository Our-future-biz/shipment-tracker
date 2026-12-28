"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import { Alert, Button, Spin, Upload } from "antd";
import { Table } from "@/components/Table";
import { useToast } from "@/lib/toast";
import { CloseOutlined, InboxOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { usePublicHolidays } from "@/hooks/usePublicHolidays";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { MAX_AI_PICTURE_MB } from "@/lib/aiPicture";
import { fileToBase64 } from "@/lib/files";
import { CARD, CARD_BAR, CARD_TITLE, HINT, ICON_BTN_GHOST } from "@/styles/ui";
import { MAX_MB, READABLE, batchesOf, holidaysIn, refusalOf, toCheckFirst, type PreviewRow } from "../_lib/upload";
import { plural } from "../_lib/holidays";
import { dateCell, textCell } from "./holidayCells";

interface FileNote {
  id: string;
  name: string;
  read?: interfaces.HolidayReadResult;
  error?: string;
}

interface HolidaysUploadTabProps {
  onSaved: () => void;
}

const newId = (name: string) => `${name}-${Date.now()}-${Math.random()}`;

/** What was read from a file, and what of it was not. */
function ReadNote({ name, read }: { name: string; read: interfaces.HolidayReadResult }) {
  const more = read.leftOutCount - read.leftOut.length;
  return (
    <div className="flex flex-col gap-1">
      <div>
        {name}: {read.rows.length ? `${plural(holidaysIn(read.rows), "holiday")} in ${plural(read.rows.length, "row")}` : "no holiday found, nothing to add"}
        {read.method === "spreadsheet" ? " (read from the spreadsheet columns)" : " (read by AI)"}
      </div>
      {read.warnings.map((w) => (
        <div key={w}>{w}</div>
      ))}
      {read.leftOutCount > 0 && (
        <div>
          {plural(read.leftOutCount, "row")} left out:
          <ul className="m-0 pl-5 max-h-[160px] overflow-y-auto">
            {read.leftOut.map((l, i) => (
              <li key={i}>
                {[l.place, l.holiday].filter(Boolean).join(", ") || "A row"}: {l.reason}
              </li>
            ))}
            {more > 0 && <li>and {more} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// Drop holiday lists in any form (Excel, CSV, PDF, screenshot). A spreadsheet with the
// World Holidays columns is read as-is; anything else is read by the AI. The rows are
// shown for checking first and saved only on "Save".
export function HolidaysUploadTab({ onSaved }: HolidaysUploadTabProps) {
  const toast = useToast();
  const { importHolidays } = usePublicHolidays();
  const [reading, setReading] = useState<{ id: string; name: string }[]>([]);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [notes, setNotes] = useState<FileNote[]>([]);
  const [saving, setSaving] = useState(false);
  // The reads still wanted: one discarded meanwhile must not bring its rows back.
  const wanted = useRef(new Set<string>());
  // Read rows are lost when the page is left, a paid AI read among them: ask first.
  useUnsavedGuard(rows.length > 0 || reading.length > 0, "holidays-upload");

  const addNote = (note: FileNote) => setNotes((n) => [...n, note]);
  const refuse = (name: string, error: string) => addNote({ id: newId(name), name, error });

  const handleFileRead = async (file: File) => {
    const refusal = refusalOf(file);
    if (refusal) return refuse(file.name, refusal);
    // Tracked by id, not name: two files can share a name.
    const id = newId(file.name);
    wanted.current.add(id);
    setReading((r) => [...r, { id, name: file.name }]);
    try {
      const read = await api.holidays.holidayRead({ fileBase64: await fileToBase64(file), fileName: file.name });
      if (!wanted.current.has(id)) return;
      setRows((prev) => [...prev, ...read.rows.map((r, i) => ({ ...r, key: `${id}-${i}`, fileId: id, source: file.name }))]);
      addNote({ id, name: file.name, read });
    } catch (e) {
      if (wanted.current.has(id)) addNote({ id, name: file.name, error: apiErrorMessage(e) });
    } finally {
      wanted.current.delete(id);
      setReading((r) => r.filter((f) => f.id !== id));
    }
  };

  // The upload field drops what it does not take without a word (folders, .xls): said here.
  const handleDrop = (e: DragEvent) => {
    for (const item of Array.from(e.dataTransfer.items)) {
      const entry = item.webkitGetAsEntry?.();
      const file = item.getAsFile();
      if (entry?.isDirectory) refuse(entry.name, "This is a folder. Drop the files in it instead.");
      else if (file && !READABLE.test(file.name)) refuse(file.name, refusalOf(file)!);
    }
  };

  const handleDiscard = () => {
    wanted.current.clear();
    setReading([]);
    setRows([]);
    setNotes([]);
  };

  const handleSave = async () => {
    const batches = batchesOf(rows);
    setSaving(true);
    try {
      const { added, skipped, files, error } = await importHolidays(batches.map((b) => ({ rows: b.rows, source: b.source })));
      // Only what was sent leaves the preview.
      const saved = new Set(batches.slice(0, files).map((b) => b.fileId));
      setRows((prev) => prev.filter((r) => !saved.has(r.fileId)));
      setNotes((n) => n.filter((note) => !saved.has(note.id) && !(error === null && note.read && !note.read.rows.length)));
      const result = `${plural(added, "row")} added${skipped ? `, ${skipped} skipped (already in the list)` : ""}.`;
      if (error === null) {
        toast.success(result);
        onSaved();
        return;
      }
      const before = files ? `${plural(files, "file")} saved (${batches.slice(0, files).map((b) => b.source).join(", ")}): ${result} ` : "";
      toast.error(`${before}What is left here is not saved. Could not save ${batches[files]!.source}: ${apiErrorMessage(error)}`);
    } catch (e) {
      toast.error(`Could not save the holidays: ${apiErrorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const ordered = useMemo(() => toCheckFirst(rows), [rows]);
  const wrong = rows.filter((r) => r.problem).length;

  const columns: ColumnsType<PreviewRow> = [
    {
      title: "To check",
      key: "check",
      width: 240,
      render: (_: unknown, r: PreviewRow) => (
        <div className="flex flex-col gap-0.5 text-[12px] leading-4">
          {r.problem && <span className="text-red-600 font-semibold">{r.problem}</span>}
          {r.notes.map((n) => (
            <span key={n} className="text-amber-700">
              {n}
            </span>
          ))}
        </div>
      ),
    },
    { title: "Country", dataIndex: "country", width: 150, render: textCell },
    { title: "Country code", dataIndex: "countryCode", width: 100, render: textCell },
    { title: "National holiday", dataIndex: "nationalHoliday", width: 200, render: textCell },
    { title: "National start date", dataIndex: "nationalStart", width: 130, render: dateCell },
    { title: "National end date", dataIndex: "nationalEnd", width: 130, render: dateCell },
    { title: "Regional holiday", dataIndex: "regionalHoliday", width: 200, render: textCell },
    { title: "Regional start date", dataIndex: "regionalStart", width: 130, render: dateCell },
    { title: "Regional end date", dataIndex: "regionalEnd", width: 130, render: dateCell },
    { title: "Region(s) / subdivision(s)", dataIndex: "regions", width: 220, render: textCell },
    { title: "File", dataIndex: "source", width: 180, render: (v: string) => <span className={HINT}>{v}</span> },
    {
      title: "",
      key: "remove",
      width: 48,
      fixed: "right",
      render: (_: unknown, r: PreviewRow) => (
        <button
          type="button"
          aria-label="Leave this row out"
          disabled={saving}
          onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
          className={ICON_BTN_GHOST}
        >
          <CloseOutlined />
        </button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className={`${CARD} p-4`}>
        <Upload.Dragger
          accept=".xlsx,.xlsm,.csv,.txt,.pdf,.png,.jpg,.jpeg,.gif,.webp"
          multiple
          showUploadList={false}
          disabled={saving}
          onDrop={handleDrop}
          beforeUpload={(file) => {
            void handleFileRead(file);
            return false;
          }}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">Drop holiday lists here, or click to choose files</p>
          <p className="ant-upload-hint">
            Excel (.xlsx), CSV or text, PDF, screenshots and photos (PNG, JPG; up to {MAX_AI_PICTURE_MB} MB). Up to {MAX_MB} MB each.
            A table with the columns Country, Country code, National holiday, National start date, National end date, Regional holiday,
            Regional start date, Regional end date and Region(s) is read directly; anything else is read by AI. You check the rows before
            they are saved.
          </p>
        </Upload.Dragger>

        {reading.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 mt-4 text-[13px] text-slate-500">
            <Spin size="small" /> Reading {reading.map((f) => f.name).join(", ")}… (the AI can take up to a minute)
            {rows.length === 0 && (
              <Button size="small" onClick={handleDiscard}>
                Discard
              </Button>
            )}
          </div>
        )}
        {notes.length > 0 && (
          <div className="flex flex-col gap-2 mt-4">
            {notes.map((n) => (
              <Alert
                key={n.id}
                showIcon
                closable
                onClose={() => setNotes((all) => all.filter((x) => x.id !== n.id))}
                type={!n.read ? "error" : n.read.warnings.length || n.read.leftOutCount || !n.read.rows.length ? "warning" : "success"}
                message={n.read ? <ReadNote name={n.name} read={n.read} /> : `${n.name}: ${n.error}`}
              />
            ))}
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className={`${CARD} overflow-clip`}>
          <div className={`${CARD_BAR} flex-wrap`}>
            <h3 className={CARD_TITLE}>Check before saving</h3>
            <span className={HINT}>
              {plural(holidaysIn(rows), "holiday")} in {plural(rows.length, "row")} — remove any row that is wrong.
            </span>
            {wrong > 0 && (
              <span className="text-[13px] text-red-600">
                {plural(wrong, "row")} can&apos;t be saved: remove {wrong === 1 ? "it" : "them"}, or correct the file.
              </span>
            )}
            <div className="flex-1" />
            {wrong > 0 && (
              <Button onClick={() => setRows((prev) => prev.filter((r) => !r.problem))} disabled={saving}>
                Remove {plural(wrong, "wrong row")}
              </Button>
            )}
            <Button onClick={handleDiscard} disabled={saving}>
              Discard
            </Button>
            <Button type="primary" onClick={handleSave} loading={saving} disabled={reading.length > 0 || wrong > 0}>
              Save {plural(rows.length, "row")}
            </Button>
          </div>
          <Table<PreviewRow>
            size="small"
            rowKey="key"
            dataSource={ordered}
            columns={columns}
            scroll={{ x: 1940 }}
            pagination={{ defaultPageSize: 50, showSizeChanger: true, className: "!px-4" }}
          />
        </div>
      )}
    </div>
  );
}
