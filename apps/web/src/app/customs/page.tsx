import type { Metadata } from "next";
import { CustomsView } from "./CustomsView";

export const metadata: Metadata = { title: "Customs" };

export default function CustomsPage() {
  return <CustomsView />;
}
