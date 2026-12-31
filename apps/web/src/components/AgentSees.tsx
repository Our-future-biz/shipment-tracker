import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";
import type { useAgentVisibility } from "@/hooks/useAgentFiles";
import { Pill } from "./Pill";

/** On a document's row: its handling agent sees it. */
export function AgentSeesPill({ name }: { name: string }) {
  return (
    <span title={`${name} sees this document in the agent portal`}>
      <Pill tone="indigo">Agent sees it</Pill>
    </span>
  );
}

/** The row menu's action that shows a document to the shipment's or Master Job's handling agent, or hides it again. */
export const showToAgentItem = (of: ReturnType<typeof useAgentVisibility>, documentId: string) =>
  of.sees(documentId)
    ? { label: "Hide from the agent", icon: <EyeInvisibleOutlined />, onClick: () => of.set(documentId, false) }
    : { label: "Show to the agent", icon: <EyeOutlined />, onClick: () => of.set(documentId, true) };
