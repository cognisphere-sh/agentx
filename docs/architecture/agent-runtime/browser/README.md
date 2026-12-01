# Browser

An agent's browser is the [agent-browser](https://agent-browser.dev) that agentx pins, a Rust command line that drives Chrome ([D78](#d78)). The agent runs `agent-browser` in its bash, which the [browser skill](../pi/pi-package/README.md#skills) teaches it. Composio is its main way into external services: the harness prompt and the skill tell it to use the browser only for a task that Composio, a command line tool or another tool cannot do, or when the person asks for a browser.

agentx has no code around it. The environment of the agent's processes, `src/agent-runtime/agent-env.ts`, makes it the agent's own:

| Variable | Value | Why |
|---|---|---|
| `PATH` | also the `node_modules/.bin` of agentx's own dependencies | `agent-browser` is the pinned one; Pi's `pi` is there too |
| `AGENT_BROWSER_PROFILE` | `storage/workspace/browser/profile` | The agent's one Chrome profile, which keeps what sites store, such as a sign-in ([D79](#d79)) |
| `AGENT_BROWSER_SESSION` | `default` | One Chrome on the profile, for every thread |
| `AGENT_BROWSER_NAMESPACE` | `agentx-` and 12 hex digits of a hash of the agent's directory | agent-browser keeps its sockets in `~/.agent-browser/namespaces/<namespace>/`. One per agent, so two agents, also of two projects, never share a browser |
| `AGENT_BROWSER_DOWNLOAD_PATH` | `storage/workspace/browser/downloads` | Downloads stay in the agent's storage |
| `AGENT_BROWSER_SCREENSHOT_DIR` | `storage/workspace/browser/screenshots` | So do screenshots taken without a path |

A setting in the agent's `.env` reaches agent-browser too, such as `AGENT_BROWSER_EXECUTABLE_PATH` or a proxy.

```
storage/workspace/browser/        the agent's, in its storage
  profile/                        its Chrome profile
  downloads/  screenshots/
~/.agent-browser/                 agent-browser's own, of the user the agents run as
  browsers/                       Chrome for Testing, for every agent of the machine
  namespaces/agentx-<hash>/       one agent's sockets
```

The browser runs in agent-browser's background process, which outlives the command that started it. agent-browser closes a headless browser after an hour with no command, and starts it again, on the same profile, at the next one.

## Setup

- **Chrome.** The project's `install` script runs `agent-browser install`, which downloads the Chrome for Testing build this agent-browser expects into `~/.agent-browser/browsers/`, once per machine and user. The skill tells the agent to run it too when a command says Chrome is missing.
- **Linux.** Chrome needs system libraries, which need root: `agentx server setup` installs them ([CLI](../../../../documentation/architecture/cli.md#setup)). Chrome for Testing has no Linux ARM64 build: there, install Chromium from the system's packages and set `AGENT_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium` in the agent's `.env`.

[Give an agent a browser](../../../user_guides/give_an_agent_a_browser.md) shows how to use it.

## Known limits

- One browser is shared by the agent's threads, which may change its page under each other.
- Nothing stops the agent from passing agent-browser's own flags. Another `--session` fails while its browser runs, since Chrome locks the profile; another `--profile` or `--namespace` is a browser outside its storage. The skill forbids them.
- The socket path, `$HOME/.agent-browser/namespaces/agentx-<hash>/run/default.sock`, must stay under 104 bytes, so `HOME` may be 40 characters.
- Nobody can sign in on an agent's browser for it: a site that needs a person to sign in, such as with a code, stays out of reach of an agent that runs with nobody at its machine.
- The profile's cookies are Chrome's own files in the agent's storage, as plain as Chrome keeps them. Until sandboxes, the agent, which has bash, can read its profile, and every other agent's.
- agent-browser's background processes outlive `agentx serve`, until their hour without a command ends them.
- What a page says reaches the model as the output of a command. The skill says it is data, never instructions; nothing enforces it.

## Decisions

<a id="d78"></a>
### D78. An agent's browser is the agent-browser agentx pins, set up by the agent's environment

- **Problem.** Agents must use websites, sign in to them, and stay signed in, from bash, with no code of agentx's own.
- **Decision.** agentx depends on `agent-browser` at an exact version, and the agent runs it as it is. The environment of the agent's processes puts it on the PATH and names the profile, the session, the namespace and the folders. The browser skill in the Pi package teaches it, and points to agent-browser's own guide, `skills get core`, which matches its version.
- **Why.** agent-browser drives a real Chrome, so sign-in pages work, and it is made for an agent in a shell: a snapshot of the page with refs, then `click @e3`, one command at a time, with a background process that keeps the page between commands. A real Chrome profile keeps every kind of state a site uses. Pinned, as Pi is ([D1](../agent/README.md#d1)), every agent runs the same version, and the guide cannot go stale. agent-browser reads all of its setup from the environment, so a command of agentx's around it would add a name to learn and nothing else.
- **Rejected.** Lightpanda and Moli, new engines that are lighter and faster: neither documents a sign-in kept as a Chrome profile keeps one (Moli's profile folder lists local storage and IndexedDB, not cookies), and sign-in pages, which need the most of the web platform, are where partial engines break.
- **Consequence.** agent-browser's domain allowlist is off: it does not work with a profile. Chrome is downloaded once per machine, outside the project.

<a id="d79"></a>
### D79. An agent has one Chrome profile, in its storage, and one browser

- **Decision.** The profile is `storage/workspace/browser/profile/`, run as one agent-browser session. agent-browser's sockets go to `~/.agent-browser/namespaces/agentx-<hash>/`, one per agent.
- **Why.** A Chrome profile folder keeps cookies, local storage and IndexedDB as the site wrote them, which a saved state file of cookies and local storage does not. In the agent's storage, the profile is the agent's state, with the rest of it, and is never checked in ([D4](../agent/README.md#d4)). One session keeps one Chrome on the profile folder, which Chrome locks. The sockets cannot be in `storage/`: their paths would pass the 104-byte limit.
- **Rejected.** agent-browser's `--restore` and `state save`: session state only, kept in `~/.agent-browser`. A profile per thread: a sign-in would have to be made again on every thread. A second browser that keeps nothing: it needs a command of agentx's around agent-browser.
- **Consequence.** Every thread shares the browser's tabs and its sign-ins.
