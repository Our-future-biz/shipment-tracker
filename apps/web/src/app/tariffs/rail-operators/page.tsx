import type { Metadata } from "next";
import { TARIFF_PAGES } from "../_lib/tariffPages";
import { RailOperatorsView } from "./_components/RailOperatorsView";

export const metadata: Metadata = { title: TARIFF_PAGES.railOperators.label };

export default function RailOperatorsPage() {
  return <RailOperatorsView />;
}
