"use client";

import { useEffect, useState } from "react";

// Floor mode's "Keyboard" setting: off, a scan box keeps the phone's on-screen keyboard hidden
// (inputMode "none"; a Bluetooth / built-in scanner still types), on, it shows for typing a label by
// hand. Kept per phone in its storage; a phone without storage keeps the keyboard hidden.

const KEYBOARD_KEY = "warehouse-floor:keyboard";

/** Whether the on-screen keyboard is on for this phone's scan boxes. */
export function readFloorKeyboard(): boolean {
  try {
    return localStorage.getItem(KEYBOARD_KEY) === "1";
  } catch {
    // No storage: the keyboard stays hidden.
    return false;
  }
}

export function saveFloorKeyboard(on: boolean): void {
  try {
    localStorage.setItem(KEYBOARD_KEY, on ? "1" : "0");
  } catch {
    // Not remembered; fine.
  }
}

/** The look of the Keyboard toggle and the camera button beside a floor scan box. */
export const FLOOR_SIDE_BTN = "h-14 shrink-0 rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100 cursor-pointer";
export const FLOOR_SIDE_BTN_ON = "!border-indigo-500 !bg-indigo-50 !text-indigo-700";

/** The setting, read once the page runs in the browser, and its toggle (remembered on the phone). */
export function useFloorKeyboard(): [boolean, () => void] {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => setKeyboard(readFloorKeyboard()), []);
  const toggle = () => {
    const next = !keyboard;
    setKeyboard(next);
    saveFloorKeyboard(next);
  };
  return [keyboard, toggle];
}
