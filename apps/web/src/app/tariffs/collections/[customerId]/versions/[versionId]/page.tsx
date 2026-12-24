import type { Metadata } from "next";
import { CollectionVersionView } from "../../../_components/CollectionVersionView";

export const metadata: Metadata = { title: "Collection tariff" };

export default async function CollectionTariffVersionPage({ params }: { params: Promise<{ customerId: string; versionId: string }> }) {
  const { customerId, versionId } = await params;
  return <CollectionVersionView customerId={customerId} versionId={versionId} />;
}
