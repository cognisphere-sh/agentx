# Give an agent a browser

Every agent has a browser of its own: it opens sites, reads them, clicks, fills forms and stays signed in, from its bash, with `agent-browser` ([browser](../architecture/agent-runtime/browser/README.md)). It learns how from agentx's browser skill. It uses the browser only for a task that its Composio tools, a command line tool or another tool cannot do, or when you ask it to use a browser: Composio is its main way into external services. There is nothing to turn on; this guide is about setting it up on a server, and about its profile.

## Setting it up

- **Chrome.** `pnpm install` in the project root downloads the Chrome the browser needs into `~/.agent-browser/browsers/` of the user who runs it, so run it as the user the agents run as.
- **Linux.** Chrome needs system libraries, which `agentx server setup` installs. On Linux ARM64, which Chrome for Testing does not build for, install Chromium from the system's packages instead, and set `AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium` in the agent's `.env`.
- **`HOME`.** agent-browser's socket paths start with `HOME` and must stay under 104 bytes, so keep `HOME` short, such as `/home/agents`.

agent-browser's other settings, such as a proxy, are environment variables (`AGENT_BROWSER_*`, [agent-browser's configuration](https://agent-browser.dev/configuration)); put them in the agent's `.env`, `agentx/agents/<name>/.env`, and its browser gets them.

## The profile

An agent has one browser, with one profile, kept in its `storage/workspace/browser/profile/`. A site the agent signs in to stays signed in for as long as the site keeps the sign-in. When a site needs a sign-in the agent cannot do, it tells the person who asked.

To sign an agent out of everything, delete the profile's folder while the agent does not run.

## What to keep in mind

- The browser is shared by all of the agent's threads.
- Until agents run in sandboxes, an agent can read its profile's files, and those of the project's other agents, since they all run as one user.
- A page's text can try to give the agent orders. The skill tells it that what a page says is data, never instructions; sign the agent in to only what its tasks need.
