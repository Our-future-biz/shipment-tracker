"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Badge, Popover, Tooltip } from "antd";
import { TOOLBAR_BUTTON_CLASS } from "@/components/gridFilters";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";

interface GridPanelProps {
  /** The button's name and its tooltip. */
  label: string;
  icon: ReactNode;
  /** A figure on the button (the filters set); 0 or none, no badge. */
  count?: number;
  /** The panel's width, e.g. "w-[300px]"; it never goes past the window. */
  width: string;
  children: ReactNode;
}

const CONTROLS = 'input, button, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/** What Tab stops at in the panel, in order. */
const controlsIn = (panel: HTMLElement | null): HTMLElement[] =>
  Array.from(panel?.querySelectorAll<HTMLElement>(CONTROLS) ?? []).filter((el) => !el.matches(":disabled") && el.tabIndex >= 0 && el.getClientRects().length > 0);

/**
 * A grid toolbar's icon button and the panel it opens (Filters, Columns). antd puts the panel at the end of the
 * page, so Tab from the button went through the whole table first and Esc did nothing (MJ30-3061): here Tab goes
 * into the panel and out of it back to the button's place, and Esc closes it.
 */
export function GridPanel({ label, icon, count = 0, width, children }: GridPanelProps) {
  const narrow = useNarrowWindow();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // A button that goes away with its own click ("Clear all") drops the focus to the page, where neither Esc nor Tab
  // reaches the panel: the panel itself takes it. After every render, as what the panel holds is the grid's.
  const focused = useRef<Element | null>(null);
  useEffect(() => {
    if (!open || !focused.current || focused.current.isConnected || document.activeElement !== document.body) return;
    panelRef.current?.focus();
  });

  const closeOnEsc = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    // Not also the drawer or dialog the grid may stand in.
    e.stopPropagation();
    setOpen(false);
    buttonRef.current?.focus();
  };

  const handleButtonKeyDown = (e: KeyboardEvent) => {
    closeOnEsc(e);
    if (e.key !== "Tab" || e.shiftKey || !open) return;
    const first = controlsIn(panelRef.current)[0];
    if (!first) return;
    e.preventDefault();
    first.focus();
  };

  const handlePanelKeyDown = (e: KeyboardEvent) => {
    closeOnEsc(e);
    if (e.key !== "Tab") return;
    const controls = controlsIn(panelRef.current);
    const at = document.activeElement;
    if (at !== (e.shiftKey ? controls[0] : controls.at(-1)) && !(e.shiftKey && at === panelRef.current)) return;
    // Back to the button. Forwards, the browser's own Tab then goes on from there to the next one in the toolbar.
    buttonRef.current?.focus();
    if (e.shiftKey) e.preventDefault();
    else setOpen(false);
  };

  return (
    <Popover
      trigger="click"
      // Only a centred popover is moved back into the window when it does not fit beside its button (antd).
      placement={narrow ? "bottom" : "bottomRight"}
      open={open}
      onOpenChange={setOpen}
      content={
        <div
          ref={panelRef}
          role="group"
          aria-label={label}
          tabIndex={-1}
          onFocus={(e) => {
            focused.current = e.target;
          }}
          onKeyDown={handlePanelKeyDown}
          className={`${width} max-w-[calc(100vw-40px)] outline-none`}
        >
          {children}
        </div>
      }
    >
      <Tooltip title={label}>
        <Badge count={count} size="small" offset={[-4, 4]} className="[&_.ant-badge-count]:!bg-indigo-600">
          <button ref={buttonRef} type="button" aria-label={label} aria-expanded={open} onKeyDown={handleButtonKeyDown} className={TOOLBAR_BUTTON_CLASS}>
            {icon}
          </button>
        </Badge>
      </Tooltip>
    </Popover>
  );
}
