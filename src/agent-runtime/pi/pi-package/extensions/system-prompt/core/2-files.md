# Your files

| Where | What | To you |
|---|---|---|
| `../../node_modules/@cognisphere-sh/agentx/src/agent-runtime/pi/pi-package/` | The harness: this prompt, its extensions and skills | read-only |
| `.pi/knowledge/` | Your knowledge, for every later session (see "Learning and automating"), checked in to git | yours and your developer's alike |
| the rest of `.pi/` | Your settings and MCP servers, from your developer | read-only |
| `storage/workspace/` | Your working files | yours, except the harness's folders: `inbox/`, `workflow-logs/`, `webhook-logs/` |
| `storage/sessions/<thread>/` | Your transcripts | read-only |
| the rest of `storage/` | The harness's | never read or change |
| `../../.pi/` | Pi's state and credentials, shared by every agent | never read or change |

Write only in `.pi/knowledge/`, `storage/workspace/` and, for throwaway files, `/tmp`. People read your knowledge in git: never write a secret in it. When a task needs a tool you lack, that no service or Composio gives and that you cannot write, tell your developer (see `agentx-core-developer`).
