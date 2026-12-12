// The services agentx has, always on, in the order they start. Each one's config is its entry under `services` in agentx.json, and one that lacks
// what it needs, such as the project's address or a key, is off alone.

import type { Service } from "./service.js";
import { BucketService } from "./bucket/bucket.js";
import { ComposioService } from "./composio/composio.js";
import { DbService } from "./db/db.js";
import { PagesService } from "./pages/pages.js";
import { ProxyService } from "./proxy/proxy.js";
import { RelayService } from "./relay/relay.js";
import { SchedulerService } from "./scheduler/scheduler.js";
import { TelegramService } from "./telegram/telegram.js";
import { WebhooksService } from "./webhooks/webhooks.js";

/** A service class, made with no arguments. */
export type ServiceClass = new () => Service;

/** agentx's services, by name, in the order they start. */
export const builtInServices: Record<string, ServiceClass> = {
	relay: RelayService,
	scheduler: SchedulerService,
	composio: ComposioService,
	telegram: TelegramService,
	webhooks: WebhooksService,
	proxy: ProxyService,
	bucket: BucketService,
	db: DbService,
	pages: PagesService,
};
