// The child process in which the router loop calls the agent's router (event-router.ts): it calls the router with the event, and its answer goes back.

import { answerJob } from "../utils/child-call.js";
import type { Event } from "./event-router.js";

answerJob<{ file: string; event: Event }>(async ({ event }, route) => route(event));
