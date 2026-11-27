# Agent runtime

The code that runs one agent, in `src/agent-runtime/`. The agent's process, which the coordinator starts, uses it to run the agent, with no person: route its events, run its Pi threads and its workflows. The [coordinator](../coordinator-runtime/README.md), which runs every agent, is in `src/coordinator-runtime/`. Neither imports the CLI.

```
src/agent-runtime/
  agent-env.ts           the environment of the agent's processes
  storage.ts             where the agent's state is, and the storage link
  coordinator-call.ts    callService: the agent's calls to the coordinator's services, with its own token
  project-config.ts      agentx/agentx.json: the project's agents, and its public address, which AGENTX_PUBLIC_URL overrides for a run (coordinator D109)
  sqlite.ts              opens a SQLite file that several processes share: the queue, the memory index
  time-zone.ts           the agent's time zone, and times as the agent reads them
  supervisor/            the agent's process
    agent-process.ts     the process the coordinator starts for an agent: runs it until it is stopped
    agent-supervisor.ts  class AgentSupervisor: the parent of three loops
    runner-settings.ts   the limits of the agent's process
    stop-signals.ts      the first stop signal lets work finish, the second stops it
  events/
    queue.ts             class Queue: the agent's queue file
    mailbox.ts           the inbox
    event-router.ts      class EventRouter: takes the inbox into the queue
  workflows/
    workflow-runner.ts   class WorkflowRunner: runs workflow events
    workflows.ts         the agent's workflows.json
  functions/
    function-call.ts     calls a router or workflow in a child process
    function-host.ts     that child process
    contracts.ts         their types, exported by the package
  pi/
    pi-launch.ts         how Pi is started
    pi-runner.ts         class PiRunner: a Pi process per thread with events
    pi-package/          what Pi loads into every agent
  browser/
    agent-browser.ts     runBrowser: agent-browser on one of the agent's profiles
    browser-command.ts   agentx-browser, the agent's browser command
```

| Module | Covers |
|---|---|
| [agent](agent/README.md) | The agent directory: its definition, knowledge and storage |
| [supervisor](supervisor/README.md) | The agent's process: three loops, settings, heartbeat, stopping |
| [events](events/README.md) | The queue, the inbox, sending, and the router loop |
| [workflows](workflows/README.md) | Workflows, their runs and failure reports |
| [functions](functions/README.md) | Calling routers and workflows, and their contracts |
| [pi](pi/README.md) | Starting Pi, and the Pi runner |
| [pi/pi-package](pi/pi-package/README.md) | The Pi package and its system prompt extension |
| [pi/pi-package/event-queue](pi/pi-package/event-queue/README.md) | The extension that hands a thread's events to Pi |
| [pi/pi-package/composio](pi/pi-package/composio/README.md) | Access to external services through Composio |
| [pi/pi-reference](pi/pi-reference/README.md) | The Pi behavior all of this relies on |
| [browser](browser/README.md) | The agent's browser: `agentx-browser` and its profiles |

## Calling the coordinator's services

An agent's processes reach the coordinator's services through their agent routes ([coordinator D114](../coordinator-runtime/README.md#d114)), with `coordinator-call.ts`:

- **The connection.** At each start the coordinator writes its address and a token of the agent's own to `storage/coordinator.json`. `callCoordinator(agentRoot, method, path, body)` reads it on every call, sends the token as `Authorization: Bearer`, and gives the call 120 s. Its last argument, `caller`, names the thread the call comes from, sent in the `agentx-thread` header, and the workflow, in `agentx-workflow`: the services extension and the Composio extension name their session's thread, and the workflow host and the workflow runner name the workflow's babysitter thread and the workflow. A call without it names neither. A route gets them as `request.thread` and `request.workflow`, so the relay names the sending thread, the api and webhooks services tell the thread that asked for a secret when a person submits it, and the Composio service runs a tool in that thread's session. `connectionOf(agentRoot)` gives the address and the token to the Composio extension, for the MCP server it registers.
- **`callService(agentRoot, service, route, body)`** POSTs to `/services/<service>/<route>` and resolves to the route's JSON answer. It throws the route's own error when the route refuses, and says that `agentx serve` is not running when the file is missing or nothing answers.
- **Who calls.** A workflow's `ctx.service` ([functions](functions/README.md)); the model's `service` tool, for every service and for the events it sends ([services extension](pi/pi-package/services/README.md)); the Composio extension, for its thread's session; and the workflow runner, for its [failure reports](workflows/README.md#failure-reports). Nothing of the agent's runs the `agentx` command.

The services add their own credentials, so the agent's processes hold none for what they call this way.

## Open questions

- What a sandbox is (process, container or VM), and how `storage/` maps into it.
- How the app sends events and gets answers.
