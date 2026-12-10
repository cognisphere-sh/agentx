---
name: knowledge
description: How to write notes, skills and extensions in .pi/knowledge/. Read it when you are asked to remember something or to work differently, and before you write or change a note, a skill or an extension.
metadata:
  version: 3
---

# Notes, skills and extensions

A note is for what every conversation needs; a skill is for what only some task or situation needs.

## Notes

A note is `.pi/knowledge/system_prompt/<name>.md`, and it is in every message of every thread.

- Keep notes few and short. Delete one when it stops being true. Put a how-to in a skill instead.
- One subject per note. Each note is a prompt section of its own, `agentx-knowledge-<name>`, and a change to one sends you only that one again.
- Name it with lowercase letters, digits and hyphens. A number and `-` at the start, as in `1-role.md`, only orders the notes and is not part of the name.
- Notes are read again when you start on a message, not for messages that come while you are still working.

### Threading strategy

`threading-strategy.md` is the note that says how you split your work into threads (see `agentx-core-threads`). Your developer may write it, or you do once you see how your work splits. It says:

- What gets a thread of its own, such as each person, project, task or kind of event, and how such a thread is named, such as `chat-<chat>` or `project-<name>`.
- What stays on `main`.
- When to change the strategy, such as when your role changes or a thread does more than one kind of work.

Change it in place. Then change what still follows the old strategy: your router's rules (the `routing` skill), and the threads your webhooks, schedules, triggers and workflows name.

## Skills

A skill is a folder, `.pi/knowledge/skills/<name>/`, with a `SKILL.md` and any file the task needs, such as its data. You see only its name, version and description until you read it, so the description must say when to read it.

`SKILL.md` starts with this frontmatter, then says how to do the task:

```
---
name: weekly-sales-summary
description: How to write the weekly sales summary. Use it when asked for the week's sales.
metadata:
  version: 1
---
```

Use the folder's name as `name`: lowercase letters and digits joined by single hyphens. A skill with a bad name, no description, or the name of a harness skill is left out.

Each time you change a skill, raise its version by one and add an entry at the top of `CHANGELOG.md` in its folder: a `## <version> · <date>` heading, then what changed and why. Your other threads see the new version in the skill's section and read the changelog to learn what changed. Skills, like notes, are read again when you start on a message.

## Extensions

An extension is `.pi/knowledge/extensions/<name>.ts`: a Pi extension, a TypeScript module that Pi loads when a session starts, with all of Pi's power. Pi's guide is `extensions.md` in its docs, and working ones are in `extensions/` of its examples (see `# Harness`).

One that fails to load stops Pi from starting, so every later session of yours fails until a person removes it. So:

1. Write it in `storage/workspace/` first.
2. Check it against Pi's guide and against an extension that works.
3. Move it into `.pi/knowledge/extensions/` only when you are sure it loads.

It loads from your next session on.
