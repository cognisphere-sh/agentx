// An agent the coordinator runs, as its other parts know it: the API server, which finds it by its token, and the services.

/** An agent the coordinator runs, as a service sees it. */
export interface ServiceAgent {
	name: string;
	/** Its directory. */
	root: string;
	/** Its storage folder, in the project's central storage. */
	storage: string;
}
