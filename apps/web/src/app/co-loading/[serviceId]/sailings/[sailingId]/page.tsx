import type { Metadata } from "next";
import { CoLoadingSailingPage } from "../../../_components/CoLoadingSailingPage";

// Until the sailing is read; the page then names the tab after it (useTabTitle).
export const metadata: Metadata = { title: "Co-Loading" };

export default function CoLoadingSailingRoute() {
  return <CoLoadingSailingPage />;
}
