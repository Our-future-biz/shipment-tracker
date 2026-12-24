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

// Errors and warnings stay until clicked (lib/toast.ts): at most this many at once, so a run of
// different ones (a scanner reading unknown codes) cannot cover the top of the screen; the oldest goes.
// They open under the page's header (TopNav, 70 px): one that stays must not lie over the bell and the user menu.
const STACKED = { maxCount: 5, top: 78 };

// antd's styles go into the CSS layer "antd", which globals.css puts under Tailwind's utilities:
// a Tailwind class on an antd component, or a text colour on a link drawn as a button, then wins
// over antd's own (antd otherwise colours every <a> with its link colour, whatever its classes say).
export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  return (
    <StyleProvider layer>
      <ConfigProvider theme={lightTheme} locale={appLocale}>
        <App message={STACKED} notification={STACKED}>
          {children}
        </App>
      </ConfigProvider>
    </StyleProvider>
  );
};

// Keep useTheme export for backwards compatibility
export const useTheme = () => ({ isDark: false, toggle: () => {} });
