// Where an agent's runtime state is, as the agent sees it: `storage/` in its own directory, with its sessions, its queue, its working files, and the
// files through which it and the coordinator talk. The coordinator keeps it in the project's central storage (central-storage.ts).

import { dirname, join } from "node:path";

/** The `agentx/` directory of the agent in `agentRoot`, which is agentx/agents/<name>. */
export const agentXOf = (agentRoot: string) => dirname(dirname(agentRoot));

/** The storage of the agent in `agentRoot`: `storage/` in its directory. */
export const storageOf = (agentRoot: string) => join(agentRoot, "storage");
