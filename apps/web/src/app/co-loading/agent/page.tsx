import type { Metadata } from "next";
import { AgentPortal } from "./_components/AgentPortal";

export const metadata: Metadata = { title: "Agent portal" };

export default function AgentPortalPage() {
  return <AgentPortal />;
}
