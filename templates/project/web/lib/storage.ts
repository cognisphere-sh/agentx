// The web app's storage folder, which holds what is not in the database: the auth secret, the coordinator's address and the files.
import { join } from "node:path";

/** The web app's storage folder, agentx/storage/web/, which agentx's backups take. The web app runs in web/. */
export const storageDir = join(/* turbopackIgnore: true */ process.cwd(), "..", "agentx", "storage", "web");
