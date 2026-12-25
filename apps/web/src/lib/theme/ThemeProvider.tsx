"use client";

import "./antdReact19";
import { ConfigProvider, App } from "antd";
import { StyleProvider } from "@ant-design/cssinjs";
import { lightTheme } from "./themeConfig";
import { appLocale } from "./appLocale";
import type { ReactNode } from "react";

interface ThemeProviderProps {
  children: ReactNode;
}

// No maxCount: antd drops the oldest over it without a word, and errors and warnings wait for a click. lib/toast.ts
// keeps the messages to a few at a time, and antd lays more than three pop-ups on each other by itself.
// They open under the page's header (TopNav, 70 px): one that stays must not lie over the bell and the user menu.
const MESSAGES = { top: 78 };
// Those at the bottom (the bell's) keep clear of a drawer's or a page's own bar with the Save button.
const POPUPS = { top: 78, bottom: 80 };

// antd's styles go into the CSS layer "antd", which globals.css puts under Tailwind's utilities:
// a Tailwind class on an antd component, or a text colour on a link drawn as a button, then wins
// over antd's own (antd otherwise colours every <a> with its link colour, whatever its classes say).
export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  return (
    <StyleProvider layer>
      <ConfigProvider theme={lightTheme} locale={appLocale}>
        <App message={MESSAGES} notification={POPUPS}>
          {children}
        </App>
      </ConfigProvider>
    </StyleProvider>
  );
};

// Keep useTheme export for backwards compatibility
export const useTheme = () => ({ isDark: false, toggle: () => {} });
