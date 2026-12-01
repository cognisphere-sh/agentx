# Scheduler service

The scheduler sends an agent an event at the times a cron pattern names. The agent and its developer both write the schedules, in a file of the agent's.

The code is `src/coordinator-runtime/services/scheduler/`. The model's instructions are the `schedules` skill (`src/agent-runtime/pi/pi-package/skills/schedules/SKILL.md`).

## Config

None in `agentx.json`. An agent's schedules are `.pi/knowledge/schedules/schedules.json` in its directory, by name:

```json
{
	"daily-report": { "cron": "0 9 * * 1-5", "content": "Write the daily report.", "threadId": "reports", "catchUp": true },
	"monthly-invoices": { "cron": "0 8 1 * *", "threadId": "workflow.file-invoices", "metadata": { "month": "last" } }
}
```

| Key | Default | Means |
|---|---|---|
| `cron` | required | A [croner](https://github.com/hexagon/croner) pattern: five fields, or six with seconds first, in [the project's time zone](../../agent-runtime/runtime.md#time) |
| `content` | required, unless it runs a workflow | The event's text. A workflow's schedule may leave it out, and give its parameters in `metadata` |
| `threadId` | the agent's router picks | A thread, or `workflow.<name>` |
| `metadata`, `isSilent` | none, `false` | As for [any event](../../agent-runtime/events.md). `source: schedule` is added to the metadata |
| `isActive` | `true` | `false` pauses it |
| `fireOnce` | `false` | It fires at the next match, then not again until its entry changes |
| `catchUp` | `false` | Fires missed while `agentx serve` was down become one late fire. Without it they are skipped |

A schedule's name has letters, digits and dashes.

## How it works

Each second, for each agent:

1. **It reads the list again only when the file changed**, so an edit applies within a second. A broken entry is skipped and the rest still fire; a file that is not valid JSON skips them all.
2. **A new or changed schedule counts from now**: nothing before it was missed.
3. **A fire due up to a minute ago is on time.** An older one was missed, and fires only with `catchUp`.
4. **A fire is an event in the agent's inbox**, sent at the time it was due, with the fact `agentX-Schedule: <name>` and the key `schedule:<name>:<time>`, so a fire put twice is one event.
5. **What was fired is kept** in `schedule-state.json` in the agent's storage, so a restart neither repeats a fire nor forgets one.

A problem is told to the agent's `main` thread, once for each problem: an entry that is skipped, and a fire that could not be put into the inbox.

It fires nothing while `agentx serve` stops and the agents drain. A fire due then is dealt with at the next start, as one due while it was down.

## Limits

- The file is polled, not watched, and fires are looked for each second: a schedule is no more exact than that.
- A schedule for a workflow the agent lacks still fires, and the agent fails each event ([workflows](../../agent-runtime/workflows.md)).
- The list is in the agent's directory, outside its storage, so a sandbox host needs that directory too ([what crosses](../../contract.md#what-crosses)).
