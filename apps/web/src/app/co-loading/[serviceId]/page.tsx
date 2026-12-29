import type { Metadata } from "next";
import { CoLoadingServicePage } from "../_components/CoLoadingServicePage";

// Until the service is read; the page then names the tab after it (useTabTitle).
export const metadata: Metadata = { title: "Co-Loading" };

export default function CoLoadingServiceRoute() {
  return <CoLoadingServicePage />;
}
