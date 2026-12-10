-- The password a public page asks for, two random words the pages service makes, such as kabeto-mirasu. Kept as it is, as the page's id is:
-- both are what the agent gives a person, and the agent may give it again. A page without a row asks for none.
CREATE TABLE web_page_password (
	page_id TEXT PRIMARY KEY REFERENCES web_page(id) ON DELETE CASCADE,
	password TEXT NOT NULL
);
