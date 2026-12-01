# Agents

The part of `agentx serve` that runs the project's agents. It is the coordinator's side of [the contract](../contract.md): the only code of the coordinator that starts an agent, and that writes its `agent.json`, its `control.json` and its inbox.

The code is `src/coordinator-runtime/agents/`.

## How each agent is

`GET /agents`, with the API token, lists every agent the coordinator runs:

| Field | Says |
|---|---|
| `agent` | Its name |
| `state` | `starting`, `running`, `restarting`, `stopping` or `stopped` ([the states](../contract.md#an-agent)) |
| `restarts` | How often it was started again since its last run of 10 minutes |
| `lastExit` | How its last process ended, such as `exited with code 1`, `stopped by SIGKILL`, `was hung: …` or `could not start: …` |
| `pid` | Its process, while one runs |

The answer is 503 unless every agent is `running` or `stopped`, so a monitor can alert on it.

No route stops or starts one agent. To stop one, take it out of `agentx.json`, from `agents` and from each service's `agents`, and start `agentx serve` again. A service that still names it does not start, for any agent.

## The parts

| File | Does | Its facts are in |
|---|---|---|
| `agent.ts` | The type of an agent as the API server and the services know it: name, directory, storage | |
| `agent-config.ts` | Writes `agent.json` | [`agent.json`](../contract.md#agentjson) |
| `agent-host.ts` | Starts an agent, kills it, and says when it ended | [below](#the-host) |
| `agent-manager.ts` | Keeps one agent running, tells it what to do, and watches its heartbeat | [an agent](../contract.md#an-agent), [`control.json` and `heartbeat`](../contract.md#controljson-and-heartbeat) |
| `central-storage.ts` | Makes `agentx/storage/<agent>/` and the `storage/` link to it | [storage](../contract.md#storage) |
| `deliver-event.ts` | Writes an event into an agent's inbox | [the inbox](../agent-runtime/events.md#the-inbox) |

## Keeping an agent running

One `AgentManager` per agent. Why it works as it does:

- **It never gives up**, so an agent comes back by itself once its fault has passed.
- **A process that cannot be made counts as ended**, such as when the agent's directory is gone, and is tried again in the same way.
- **A kill ends the agent's process only.** What that process started, such as Pi and a workflow's script, ends by itself once it finds the agent gone.

## The host

`AgentHost` is the one part that depends on where an agent runs: start it in its directory, kill it hard, and say how it ended. Today's host, `processHost`, runs it as a process of this machine, in a process group of its own, so a terminal's Ctrl-C reaches only the coordinator, which decides what it means.

The host gives the process what the machine needs, which only the host knows; `agent.json` gives what agentx decides ([the variables](../contract.md#agentjson)).

## Delivering an event

`deliverEvent` is the one way into an inbox. The coordinator's services call it: through their `deliver`, or directly, as the relay and the scheduler do.

Besides a file its caller names, it reads nothing of the agent's directory. What a thread means is the agent's to say, so an event for `workflow.<name>` is delivered without a look at [the agent's workflows](../agent-runtime/workflows.md).

## Known limits

- **The coordinator still reaches into an agent's directory**, outside this module ([what crosses](../contract.md#what-crosses)). A sandbox must mount the agent's directory, or those places must change.
- **`agent.json` holds this machine's paths**: `PATH`, Pi's directory and the browser's folders. In a sandbox they hold only if the folders are mounted at the same paths.
- **No link is checked on the way to an inbox.** An agent that makes its inbox a link has the coordinator write there. Nothing is lost today, as [an agent can write any inbox anyway](../agent-runtime/events.md#limits). A sandbox host must check the inbox and its `.pending` folder.
- **A coordinator killed hard and started again within 30 s** leaves its old agent processes running beside the new ones: `control.json` does not name the coordinator that wrote it.
- **After the machine sleeps**, an agent may be started again once: each side takes the other's file for stale.
