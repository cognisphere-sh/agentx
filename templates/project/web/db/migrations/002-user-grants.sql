-- Apps and pages granted to one user, besides those of their groups. A user is kept by their id, so a new email keeps them.

-- The apps a user opens on their own, by their id in app.config.ts.
CREATE TABLE web_user_app (
	user_id TEXT NOT NULL REFERENCES web_user(id) ON DELETE CASCADE,
	app TEXT NOT NULL,
	PRIMARY KEY (user_id, app)
);

-- The users who see a private page, besides its groups' members. The index finds a user's pages, as when the user is deleted.
CREATE TABLE web_page_user (
	page_id TEXT NOT NULL REFERENCES web_page(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES web_user(id) ON DELETE CASCADE,
	PRIMARY KEY (page_id, user_id)
);
CREATE INDEX web_page_user_user ON web_page_user(user_id);
