import { Bucket } from "encore.dev/storage/objects";

// Object storage for the files a handling agent sends us, apart from our own documents: what one of us accepts is copied to
// those. Metadata lives in co_loading_agent_file; the bytes live here under `storageKey` (lib/coLoadingAgentFile agentFileKey).
export const agentFileBucket = new Bucket("co-loading-agent-files");
