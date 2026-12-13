---
name: knowledge
description: How to write notes, skills and extensions in .pi/knowledge/. Read it when you are asked to remember something or to work differently, and before you write or change a note, a skill or an extension.
metadata:
  version: 4
---

# Notes, skills and extensions

A note is for what every conversation needs, or what some threads always need, such as a dedicated thread's instructions; a skill is for how to do a kind of task, in whatever thread meets it, or only in the threads whose work it is.

## Notes

A note is `.pi/knowledge/system_prompt/<name>.md`, and it is in every message of every thread, unless it names its threads.

- Keep the notes each thread gets few and short. Delete one when it stops being true. Put a how-to for a kind of task in a skill instead; a dedicated thread's own instructions go in its note.
- One subject per note. Each note is a prompt section of its own, `agentx-knowledge-<name>`, and a change to one sends you only that one again.
- Name it with lowercase letters, digits and hyphens. A number and `-` at the start, as in `1-role.md`, only orders the notes and is not part of the name.
- Notes are read again when you start on a message, not for messages that come while you are still working.

### A note for some threads

A note that only some threads need names them in frontmatter at its start, and is then in those threads only:

```
---
threads: ["chat-*"]
---

Answer in the language of the chat.
```

- `threads` is a thread's name or a pattern, or a list of them, each in quotes. A pattern matches a whole name: `*` stands for any run of characters, also none, and every other character is itself, so use only letters, digits, `.`, `_`, `-` and `*`, as thread names do. So `"chat-*"` is every thread whose name starts with `chat-`.
- Use it for what only those threads need (below). Keep your role and your threading strategy for every thread: give them no `threads`.
- Write a pattern that follows the names your threading strategy gives, so it holds for the threads to come too.
- The frontmatter is not part of the note's text. So start a note with a `---` line only for frontmatter.
- A note that cannot be read, or whose frontmatter or `threads` is wrong, is left out of every thread. The section `agentx-knowledge-unreadable` names it and says why: fix it.

### A thread's instructions: a note or a message

A thread is like a sub-agent: your identity and your notes for every thread, with instructions of its own for its task. A one-off task's instructions go in the event that starts its thread: it does the task and is done. A note for some threads is for what a thread needs in every run, across all its events:

1. **A thread for recurring work**, which a schedule starts again and again: research that goes online, reads marketing forums and grows your knowledge; following the news to shape your messages and come up with campaign ideas; a weekly audit or memory cleanup.
2. **A kind of thread**, which your threading strategy names alike for one kind of event, such as `order-<number>` for each order email. One note with a pattern, `threads: ["order-*"]`, says how all of them handle that event, also the threads still to come.
3. **A thread dedicated to one task**, with its own flow, people and rules, such as `photo-desk`, which collects product photos from warehouse staff, or `hiring`, which screens job applications and books interviews.

Your developer may write these notes along with your threading strategy. Any of your threads may write one when it gives such work a thread. Write it before the thread's first event, so the thread has it from its first run. A request from another agent or a person comes as an event to one of your threads, such as `main`: that thread writes the note, then sends the work on.

A kind of thread, for every order email:

```
---
threads: ["order-*"]
---

# Orders

Each `order-<number>` thread handles one order, from its first email until it is delivered or cancelled. Follow the skill `order-management` for each step.

- A new order: check the stock in the `products` table (the `db` skill), then confirm to the customer by email, or say what is out of stock.
- A change or a cancellation: update the order, and tell the warehouse chat, `warehouseChat` in `agentx-vars`.
- A complaint, or a refund over 500: tell the developer's chat, `developerChat` in `agentx-vars`, and do nothing else.

Delivery takes 2 to 4 days in the city, 7 outside it.
```

A thread for recurring work, which the schedule `marketing-research` starts every Monday:

```
---
threads: ["marketing-research"]
---

# Marketing research

Objective: know what marketers in our field talk about and what works for them, to make our messages and campaigns better.

- Read the week's best posts in the forums listed in storage/workspace/research/forums.md, and the news on our market. Add a good forum you find to the list.
- Keep what lasts in the skill `marketing-playbook`: what works, for whom, with an example.
- Send three campaign ideas, each with why now, to the marketing chat, `marketingChat` in `agentx-vars`.
```

- Name the note after its thread, or its kind of thread, such as `orders.md`.
- It holds the work's objective, and when it is done; the instructions, such as who it is for, what to deliver and what not to do; and the knowledge the work needs, such as people, decisions, links and files.
- A how-to of the thread's own, too long for its note, is a skill for its threads alone (see Skills), which the note names: `order-management`, whose `SKILL.md` has `threads: ["order-*"]`.
- Change it in place when any of that changes. Any thread may, and a thread itself does when it decides or learns something its work needs: unlike its context, a note survives folds and compaction.
- A thread's entry in your thread list stays a short line, so other threads find it. The note is the full brief, which only its threads see.
- When the work ends for good, delete the note, after moving what other threads still need into their notes.

### Threading strategy

`threading-strategy.md` is the note that says how you split your work into threads (see `agentx-core-threads`). Your developer may write it, or you do once you see how your work splits. It says:

- What gets a thread of its own, such as each person, project, task or kind of event, and how such a thread is named, such as `chat-<chat>` or `project-<name>`.
- What stays on `main`.
- Which work goes to which thread: each kind of work that has a thread of its own, such as order emails to `order-<number>` and marketing research to `marketing-research`. A rule in your router sends such events there directly (the `routing` skill).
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

Use the folder's name as `name`: lowercase letters and digits joined by single hyphens. A skill with a bad name, no description, a wrong `threads`, or the name of a harness skill is left out.

A skill that only some threads need, such as one thread's own how-to, names them as a note does (above), with `threads` in its frontmatter, such as `threads: ["order-*"]`. It is then a section in those threads' prompts only.

Each time you change a skill, raise its version by one and add an entry at the top of `CHANGELOG.md` in its folder: a `## <version> · <date>` heading, then what changed and why. Your other threads see the new version in the skill's section and read the changelog to learn what changed. Skills, like notes, are read again when you start on a message.

## Extensions

An extension is `.pi/knowledge/extensions/<name>.ts`: a Pi extension, a TypeScript module that Pi loads when a session starts, with all of Pi's power. Pi's guide is `extensions.md` in its docs, and working ones are in `extensions/` of its examples (see `# Harness`).

One that fails to load stops Pi from starting, so every later session of yours fails until a person removes it. So:

1. Write it in `storage/workspace/` first.
2. Check it against Pi's guide and against an extension that works.
3. Move it into `.pi/knowledge/extensions/` only when you are sure it loads.

It loads from your next session on.
