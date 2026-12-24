import type { Metadata } from "next";
import { TARIFF_PAGES } from "../_lib/tariffPages";
import { CollectionHauliersView } from "./_components/CollectionHauliersView";

export const metadata: Metadata = { title: TARIFF_PAGES.collections.label };

export default function CollectionsPage() {
  return <CollectionHauliersView />;
}
