-- The web app's own tables, after Better Auth's: groups, which grant apps, and the pages agents make.
-- Every one starts with web_, so the db service never grants it to an agent. Times are ISO 8601 in UTC.

-- A group: its id is made from its name when it is made and never changes, as agents name groups by it.
CREATE TABLE web_group (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL UNIQUE,
	created_at TEXT NOT NULL
);

-- Who is in each group. The index finds a user's groups, as the primary key finds a group's members.
CREATE TABLE web_group_member (
	group_id TEXT NOT NULL REFERENCES web_group(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES web_user(id) ON DELETE CASCADE,
	PRIMARY KEY (group_id, user_id)
);
CREATE INDEX web_group_member_user ON web_group_member(user_id);

-- The apps each group opens, by their id in app.config.ts. Admins open every app, so they need no group.
CREATE TABLE web_group_app (
	group_id TEXT NOT NULL REFERENCES web_group(id) ON DELETE CASCADE,
	app TEXT NOT NULL,
	PRIMARY KEY (group_id, app)
);

-- A page an agent made through agentx's pages service, shown at /pages/<id>.
CREATE TABLE web_page (
	id TEXT PRIMARY KEY,
	agent TEXT NOT NULL,
	title TEXT NOT NULL,
	template TEXT NOT NULL,
	public INTEGER NOT NULL,
	active INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	-- Last, as it can be large: SQLite reads a row's columns in order, so the others are read without it.
	html TEXT NOT NULL
);

-- The groups whose members see a private page. With none, only admins see it. The index finds a group's pages, as when the
-- group is deleted.
CREATE TABLE web_page_group (
	page_id TEXT NOT NULL REFERENCES web_page(id) ON DELETE CASCADE,
	group_id TEXT NOT NULL REFERENCES web_group(id) ON DELETE CASCADE,
	PRIMARY KEY (page_id, group_id)
);
CREATE INDEX web_page_group_group ON web_page_group(group_id);

-- The webhooks of its agent that a page may call, by name.
CREATE TABLE web_page_webhook (
	page_id TEXT NOT NULL REFERENCES web_page(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	PRIMARY KEY (page_id, name)
);
