import type { Metadata } from "next";
import { BoxPlanPage } from "../../_components/BoxPlanPage";

export const metadata: Metadata = { title: "Loading plan of the box" };

export default function BoxPlanRoute() {
  return <BoxPlanPage />;
}
