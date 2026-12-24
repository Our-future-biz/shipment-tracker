import { createContext } from "react";

/** The screen's name in the app's "unsaved changes" guard while the "How the file was read" form has some. */
export const TARIFF_LAYOUT_SCREEN = "tariff-layout";

/** How the "How the file was read" card tells the version's page that it holds unsaved changes: approving would leave them out. */
export const LayoutUnsavedContext = createContext<(unsaved: boolean) => void>(() => {});
