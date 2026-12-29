"use client";

import { useMemo, useState } from "react";
import { Popover, Input, Checkbox, Tooltip, Select, Modal } from "antd";
import { SettingOutlined, CloseOutlined } from "@ant-design/icons";
import { COLUMNS, FIXED_COLUMN_KEYS, isFixedColumn } from "@/lib/columnConfig";
import type { ColumnTemplate } from "@/hooks/useColumnTemplates";
import { useToast } from "@/lib/toast";
import { BTN, BTN_GHOST, BTN_SM, HINT, ICON_BTN } from "@/styles/ui";

// All pickable columns (exclude the dimensions popup, which has no flat value).
const PICKABLE = COLUMNS.filter((c) => c.type !== "popup");
const ALL_KEYS = PICKABLE.map((c) => c.key);

export function ColumnPicker({
  visible,
  leadColumn,
  onChange,
  templates,
  activeTemplateId,
  isDirty,
  onApplyTemplate,
  onDeactivate,
  onSaveTemplate,
  onDeleteTemplate,
  onResetWidths,
  onResetColumns,
}: {
  visible: string[];
  /** A column this list always shows first (a Co-Loading service's Sailing): fixed here, as Internal Reference is. */
  leadColumn?: string;
  onChange: (keys: string[]) => void;
  templates: ColumnTemplate[];
  activeTemplateId: string | null;
  isDirty: boolean;
  onApplyTemplate: (id: string) => void;
  onDeactivate: () => void;
  /** Saves the current columns under a name; an existing template of that name is overwritten. */
  onSaveTemplate: (name: string) => Promise<void>;
  onDeleteTemplate: (id: string) => void;
  /** Set while the user has columns at a width of their own: puts them all back to their own widths. */
  onResetWidths?: () => void;
  /** Puts the list back on its default columns (and off any template); left out, there is no button. */
  onResetColumns?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [open, setOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  // Template waiting for the user to confirm its deletion.
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const visibleSet = useMemo(() => new Set(visible), [visible]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return PICKABLE;
    return PICKABLE.filter((c) => c.title.toLowerCase().includes(q));
  }, [search]);

  const activeTemplate = templates.find((t) => t.id === activeTemplateId) ?? null;

  const alwaysShown = (key: string) => isFixedColumn(key) || key === leadColumn;
  const toggle = (key: string, checked: boolean) => {
    if (alwaysShown(key)) return; // Internal Reference is always shown.
    if (checked) onChange([...visible, key]);
    else onChange(visible.filter((k) => k !== key));
  };

  // Same flow as the filter templates: Save asks for a name. It starts as the active
  // template's name, so confirming it unchanged updates that template.
  const openName = () => {
    setTemplateName(activeTemplate?.name ?? "");
    setNameOpen(true);
  };
  // The dialog stays open when saving fails, so the name is not lost.
  const handleSaveTemplate = async () => {
    const name = templateName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      await onSaveTemplate(name);
      toast.success(`Template "${name}" saved`);
      setNameOpen(false);
    } catch {
      toast.error("Could not save the template");
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <div className="w-[340px]">
      <div className="flex items-center gap-3 pb-2.5 mb-2.5 border-b border-slate-100">
        <span className="text-[13px] font-semibold text-slate-900 shrink-0">Columns</span>
        <Select
          size="small"
          placeholder="Templates"
          aria-label="Column templates"
          className="flex-1 min-w-0"
          allowClear
          value={activeTemplate?.id}
          onChange={(id) => (id ? onApplyTemplate(id) : onDeactivate())}
          options={templates.map((t) => ({ value: t.id, label: t.name }))}
          notFoundContent={<span className={HINT}>No templates yet — pick columns and press Save.</span>}
          optionRender={(option) => (
            <span className="flex items-center justify-between gap-2">
              <span className="truncate">{option.label}</span>
              <button
                type="button"
                aria-label={`Delete template ${String(option.label)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setToDelete({ id: String(option.value), name: String(option.label) });
                }}
                className="shrink-0 flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer"
              >
                <CloseOutlined className="text-[10px]" />
              </button>
            </span>
          )}
        />
        <button
          onClick={openName}
          className={`${BTN} ${BTN_SM}`}
        >
          Save
        </button>
      </div>

      {activeTemplate && isDirty && (
        <p className="mt-0 mb-2 text-[12px] text-amber-600">
          Unsaved changes in <span className="font-medium">{activeTemplate.name}</span> — press Save to keep them.
        </p>
      )}

      <Input
        size="small"
        placeholder="Find a column…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        allowClear
        className="mb-2"
      />

      <div className="max-h-[320px] overflow-y-auto pr-1 flex flex-col gap-1">
        {filtered.length === 0 && <div className={`${HINT} py-2`}>No columns found.</div>}
        {filtered.map((col) => {
          const fixed = alwaysShown(col.key);
          return (
            <label
              key={col.key}
              className={`flex items-center gap-2 text-xs py-0.5 ${fixed ? "text-slate-500 cursor-default" : "text-slate-700 cursor-pointer"}`}
            >
              <Checkbox
                checked={fixed || visibleSet.has(col.key)}
                disabled={fixed}
                onChange={(e) => toggle(col.key, e.target.checked)}
              />
              {col.title}
              {fixed && <span className="text-[10px] text-slate-400">· always shown</span>}
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1 mt-2 pt-2 border-t border-slate-100">
        <button
          onClick={() => onChange(ALL_KEYS)}
          className={`${BTN_GHOST} ${BTN_SM}`}
        >
          Select all
        </button>
        <button
          onClick={() => onChange([...FIXED_COLUMN_KEYS])}
          className={`${BTN_GHOST} ${BTN_SM}`}
        >
          Clear
        </button>
        {/* The way back to the defaults a saved set keeps from showing (mock council S9-2). */}
        {onResetColumns && (
          <button
            onClick={onResetColumns}
            title="Show the default columns, in their order"
            className={`${BTN_GHOST} ${BTN_SM}`}
          >
            Default columns
          </button>
        )}
        {onResetWidths && (
          <button
            onClick={onResetWidths}
            title="Put every column back to its default width"
            className={`${BTN_GHOST} ${BTN_SM}`}
          >
            Reset widths
          </button>
        )}
        <span className={`${HINT} ml-auto`}>{visible.length} shown</span>
      </div>
    </div>
  );

  return (
    <>
      <Popover
        content={content}
        trigger="click"
        placement="bottomRight"
        open={open}
        // The name and delete dialogs live outside the popover; clicking in them must not close the picker.
        onOpenChange={(next) => {
          if (!nameOpen && !toDelete) setOpen(next);
        }}
      >
        <Tooltip title="Columns">
          <button
            aria-label="Columns"
            className={ICON_BTN}
          >
            <SettingOutlined />
          </button>
        </Tooltip>
      </Popover>

      <Modal
        open={nameOpen}
        title="Save column template"
        okText="Save"
        cancelText="Cancel"
        width={380}
        centered
        // Opened from inside the columns popover, so it has to sit above it.
        zIndex={1100}
        destroyOnHidden
        confirmLoading={saving}
        okButtonProps={{ disabled: !templateName.trim() }}
        onOk={handleSaveTemplate}
        onCancel={() => setNameOpen(false)}
      >
        <Input
          autoFocus
          placeholder="Template name"
          maxLength={60}
          value={templateName}
          onChange={(e) => setTemplateName(e.target.value)}
          onPressEnter={handleSaveTemplate}
        />
        {templates.some((t) => t.name.toLowerCase() === templateName.trim().toLowerCase()) && (
          <p className="mt-2 mb-0 text-xs text-amber-600">A template with this name exists — saving will overwrite it.</p>
        )}
      </Modal>
      <Modal
        open={!!toDelete}
        title="Delete template"
        okText="Delete"
        cancelText="Cancel"
        okButtonProps={{ danger: true }}
        width={380}
        centered
        zIndex={1100}
        onOk={() => {
          if (toDelete) onDeleteTemplate(toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      >
        Do you really want to delete the column template <strong>{toDelete?.name}</strong>? This cannot be undone.
      </Modal>
    </>
  );
}
