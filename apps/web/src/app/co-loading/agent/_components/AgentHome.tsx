import { AgentQueue } from "./AgentQueue";
import { AgentSailings } from "./AgentSailings";

// The portal's home: the queue of the import services whose boxes the agent fills, then the sailings of all its services.
export function AgentHome({ agent }: { agent?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <AgentQueue agent={agent} />
      <AgentSailings agent={agent} />
    </div>
  );
}
