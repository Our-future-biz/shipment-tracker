import type { Metadata } from "next";
import { AgentSailingPage } from "../_components/AgentSailingPage";

export const metadata: Metadata = { title: "Agent portal" };

export default function AgentSailingRoute() {
  return <AgentSailingPage />;
}
